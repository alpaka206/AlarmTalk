import type { Client } from '@libsql/client/web';
import type { Env } from '../types';
import { R2VoiceStorage } from './r2-storage';
import { sendVoiceShareChangedPush } from './fcm';
import { computeTtsCacheKey, generatedTtsObjectKey, STOCK_TTS_CACHE_SCOPE } from './audio-cache';
import { createSynthesisAttempts, normalizeSynthesisLanguage } from './voice-provider';
import { appliedPitchSemitones, voicePitchFromRow, type VoicePitch } from './voice-pitch';
import { CLIP_TAIL_SILENCE_MS, TTS_MODEL_ID } from './tts-model';
import {
  parseSpeechStyle,
  withVoiceEnergy,
  generatePrerenderClipText,
  alarmTextRejectionReasonOf,
  type SpeechStyle,
  type AlarmTextRejectionReason,
} from './vertex-translate';
import { withWriteTransaction, type DbExecutor } from './transactions';
import {
  awaitsReconsentOnly,
  loadLatestConsents,
  missingConsentType,
  missingConsentTypesFrom,
  SENSITIVE_REQUIRED_CONSENTS,
} from './consent';
import { enqueueExternalDeletion } from './audio-retention';
import { renderStamp, serverRenderSettings } from './render-fingerprint';
import { measureSynthesis, speechCharacters } from './tts-usage';
import { holdDevBudget, releaseDevBudget } from './tts-budget';
import {
  STOCK_CONTENT_BASELINE_SET_IDS,
  STOCK_CONTENT_SETS,
  stockContentSet,
  stockContentSetForCategory,
  type StockContentSet,
} from '@alarmtalk/shared';

/** 시스템 스톡 보이스의 소유자(로그인 불가, 발급 전용). migrations.ts #43 과 동일. */
export const SYSTEM_VOICE_LIBRARY_USER_ID = '70000000-0000-4000-9000-000000000001';

/** 스톡 클립 언어. 세 언어 모두 STOCK_CLIP_PRESETS 에 확정 리터럴로 들어 있다(번역 없음). */
export const STOCK_CLIP_LANGUAGES = ['ko', 'en', 'ja'] as const;

/** 목소리 미리듣기(샘플 인사말) 카테고리 — 알람 클립과 구분해 앱에서 따로 쓴다. */
export const STOCK_GREETING_CATEGORY = 'greeting';

/** 스톡 프리셋 한 카테고리 — 언어별 확정 리터럴(자리 = variant). */
export interface StockClipPreset {
  readonly category: string;
  readonly texts: Readonly<Record<(typeof STOCK_CLIP_LANGUAGES)[number], readonly string[]>>;
}

/** 문구 원본(`stock-content.json`)의 한 묶음을 스톡 프리셋으로. 묶음이 없으면 시작할 때 멈춘다(원본과 코드가 갈라졌다). */
function presetFromContentSet(setId: string): StockClipPreset {
  const set = stockContentSet(setId);
  if (!set) throw new Error(`stock-content.json 에 묶음 ${setId} 가 없다`);
  return {
    category: set.category,
    texts: {
      ko: set.items.map((item) => item.texts.ko),
      en: set.items.map((item) => item.texts.en),
      ja: set.items.map((item) => item.texts.ja),
    },
  };
}

/**
 * 스톡 클립 프리셋 — 2026-07-19 확정 대사(voice-preview/대사.md)의 3개 언어 '리터럴'
 * 텍스트다(예보 전달어법 `~대요`). 합성 시 번역(Vertex) 없이 이 문구가 그대로 ElevenLabs 로
 * 가므로, 다시 구워도 항상 같은 문구가 나온다(`systemStockTexts`).
 *
 * ⚠ **대괄호 태그를 넣지 말 것**(2026-09-30, eleven_v4_turbo). 예전에는 문장마다 `[warmly]` 같은
 *   태그를 달았다 — v3 는 태그가 있어야 연기했다. v4 Turbo 는 문장으로 결을 잡고 태그는 올리는 쪽으로만
 *   크게 먹어(스펙 §10) 60문장 전부에서 뺐다. 뺀 결과는 그때 화면에 보이던 문구(태그를 벗긴
 *   `messages.text`)와 **한 글자도 같다** — 앱에 보이는 글자는 그대로이고 소리만 새로 굽는다.
 *   회귀 테스트: `test/stock-clips.test.ts`.
 *
 * 문구를 바꾸면 무효화 마이그레이션(이름 끝에 문구 지문 — `STOCK_FINGERPRINT_IN_NAME`)을 함께 넣고,
 * 시청본을 다시 구워(`npm run preview:stock`) 게시한다(`npm run publish:stock` — 같은 message_id 에 소리만
 * 갈아 끼운다). 절차는 `docs/ops/tts-model-rerender.md`.
 *
 * 카테고리를 늘리려면 여기에 추가하면 findMissingStockTargets 가 자동으로
 * (보이스 × 언어 × variant) 매트릭스를 채운다.
 */
export const STOCK_CLIP_PRESETS: readonly StockClipPreset[] = [
  // 무료 플랜 알람 "버킷". 카테고리당 여러 variants(문구)를 시스템 보이스마다 3개 언어로
  // 미리 합성해 둔다. 앱은 한 버킷의 변형들을 전부 로컬 캐시한 뒤 완전 오프라인으로 재생한다.
  //  - 무료 버킷 = 날씨(weather) 9문구(조건 매칭) + 약(medication) 2문구(순차 회전).
  //    (보이스당 (9+2)×3언어 = 33클립)
  //  - greeting 은 알람이 아니라 목소리 미리듣기용 1문구(3언어) — 음색 비교를 위해
  //    4보이스 공통 문구를 쓴다.
  //  - 버킷을 늘리려면 카테고리를 추가하고 재시드하면 된다(FREE_BUCKET_CATEGORIES 가 자동 반영).
  // 날씨 9문구 — variant 순서가 CLONE_WEATHER_CONDITIONS(0..7)와 반드시 일치해야 하고,
  // 마지막(8)은 '날씨 미확인' 폴백이다(클라 매칭 규약: 마지막 인덱스 = 폴백).
  // 무료도 저장한 도시 기준으로 전날 조건을 확인해(무료 API) 그날 클립을 매칭 재생한다.
  {
    category: 'weather',
    texts: {
      ko: [
        '오늘은 괜히 어디론가 나가고 싶어질 만큼 날씨가 좋대요. 이런 날 계속 누워 있기엔 좀 아깝잖아요. 슬슬 일어나서... 산책이라도 하러 가볼까요?',
        '오늘은 비가 올 수 있대요. 비 오는 날엔 빗소리 들으면서 조금만 더 누워 있고 싶어지죠... 그래도 이제 슬슬 일어나 볼까요? 나갈 때는 우산 꼭 챙겨요.',
        '오늘은 눈이 올 수 있대요. 눈 내리는 건 가만히 바라보는 것만으로도 참 예쁜 것 같아요. 일단 이불부터 걷고, 창밖을 한 번 볼까요? 나갈 때는 따뜻하게 입고, 길이 미끄러울 수 있으니까 천천히 가요.',
        '오늘은 미세먼지가 심하대요. 겉으로는 괜찮아 보여도 공기가 답답할 수 있어요. 이런 날은 조금 귀찮더라도 마스크 꼭 챙겨요. 공기는 좀 답답하더라도 아침은 힘차게 시작해 볼까요?',
        '오늘은 하늘이 흐리대요. 이런 날은 아침이 와도 괜히 더 누워 있고 싶어지죠. 그래도 계속 누워 있으면 더 일어나기 싫어질 테니까... 일단 커튼부터 열고, 하루를 시작해 볼까요?',
        '오늘 아침은 안개가 짙대요. 앞이 잘 안 보이면 평소보다 가는 데 시간이 조금 더 걸릴 수도 있어요. 조금 여유 있게 준비하려면, 이제 일어나야겠죠? 나갈 때는 앞을 잘 살피고, 서두르지 말고 천천히 가요.',
        '오늘은 정말 덥대요. 이런 날은 에어컨 바람만 쐬면서 하루 종일 쉬고 싶어지죠. 그래도 더 더워지기 전에 슬슬 일어나 볼까요? 물 자주 마시고, 한낮에는 너무 무리하지 말아요.',
        '오늘은 많이 춥대요. 이런 날은 이불 밖으로 나오기가 정말 싫어지죠. 그래도 따뜻한 물로 세수하면 잠이 조금 깰 거예요... 이제 용기 내서 일어나 볼까요? 나갈 때는 옷 따뜻하게 챙겨 입는 것도 잊지 말고요.',
        '오늘은 날씨 정보를 불러오지 못했어요. 나가기 전에 창밖을 한 번 보고, 날씨도 꼭 확인해 주세요. 날씨는 못 알려 드렸지만... 이제 슬슬 일어나서 오늘을 시작해 볼까요?',
      ],
      en: [
        "The weather's so nice today, it makes you want to head out somewhere. It'd be a shame to stay in bed on a day like this, wouldn't it? How about getting up... and going for a walk?",
        "There's a chance of rain today. Rainy days make you want to stay in bed a little longer and listen to the rain... Still, how about getting up now? And don't forget your umbrella when you head out.",
        "There's a chance of snow today. There's something so beautiful about just watching it fall. Let's pull back the covers and take a look outside. Dress warmly when you go out, and take it slow. The roads may be slippery.",
        "The air quality is pretty poor today. It may look fine outside, but the air could still feel heavy. Even if it's a hassle, make sure to grab a mask before you go out. The air may not be great, but let's start the morning on a bright note.",
        "It's going to be cloudy today. Mornings like this make it even harder to get out of bed, don't they? But the longer you stay there, the harder it gets... Let's start by opening the curtains and getting the day going.",
        "It's pretty foggy this morning. If visibility is low, it could take a little longer than usual to get where you're going. If you want a little extra time, it might be time to get up. When you head out, keep an eye on what's ahead and take it slow.",
        "It's going to be really hot today. On days like this, you just want to sit in front of the air conditioner all day, don't you? Still, how about getting up before it gets even hotter? Drink plenty of water, and don't push yourself too hard in the middle of the day.",
        "It's going to be very cold today. On days like this, getting out from under the covers feels almost impossible, doesn't it? But washing your face with warm water should help wake you up a little... so, shall we be brave and get up? And don't forget to dress warmly when you go out.",
        "I couldn't load today's weather information. Take a look outside and be sure to check the forecast before you head out. I couldn't tell you the weather... but how about getting up and starting your day?",
      ],
      ja: [
        '今日はどこかへ出かけたくなるくらい、いいお天気だそうですよ。 こんな日にずっと布団の中にいるのは、ちょっともったいないですよね。 そろそろ起きて... お散歩にでも行ってみませんか?',
        '今日は雨が降るかもしれません。雨の日って、雨音を聞きながらもう少しだけ横になっていたくなりますよね... でも、そろそろ起きてみませんか? 出かけるときは、傘を忘れずに。',
        '今日は雪が降るかもしれません。雪って、ただ眺めているだけでもきれいですよね。 まずは布団から出て、窓の外を見てみませんか? 出かけるときは暖かくして、道が滑りやすいかもしれないので、ゆっくり歩いてくださいね。',
        '今日は空気中の微粒子が多いそうです。見た目は平気でも、空気が重く感じるかもしれません。 こういう日は少し面倒でも、マスクを忘れずに。 空気はすっきりしなくても、朝は元気に始めてみましょうか?',
        '今日は曇り空だそうです。こういう朝は、いつもより布団から出たくなくなりますよね。 でも、寝たままでいるとますます起きづらくなるので... まずはカーテンを開けて、一日を始めてみませんか?',
        '今朝は霧がかなり濃いそうです。前が見えにくいと、いつもより移動に時間がかかるかもしれません。 少し余裕を持って支度するためにも、そろそろ起きましょうか? 出かけるときは前をよく見て、急がずゆっくり行ってくださいね。',
        '今日はかなり暑くなるそうです。こんな日は、一日中エアコンの風に当たっていたくなりますよね。 もっと暑くなる前に、そろそろ起きてみませんか? こまめに水分をとって、日中は無理しすぎないでくださいね。',
        '今日はかなり冷え込むそうです。こんな日は、布団から出るのが本当にいやになりますよね。 でも、温かいお湯で顔を洗えば、少し目が覚めるはずです... ちょっとだけ勇気を出して、起きてみませんか? 出かけるときは、暖かい服装も忘れずに。',
        '今日は天気情報を取得できませんでした。 出かける前に窓の外を見て、天気も確認してくださいね。 お天気はお伝えできませんでしたが... そろそろ起きて、一日を始めてみませんか?',
      ],
    },
  },
  {
    category: 'medication',
    texts: {
      ko: [
        '약 먹을 시간이에요. 이런 건 잠깐 미뤄 두면 금방 잊어버리기 쉽잖아요. 알람 끄기 전에 지금 바로 챙겨 먹어요.',
        '혹시 약 먹는 거 잊고 있진 않았어요? 바쁘다 보면 깜빡하게 되잖아요. 하던 건 잠깐만 내려놓고, 지금 약부터 챙겨 먹어요.',
      ],
      en: [
        "It's time to take your medicine. If you put it off, it's easy to forget. Before you turn off the alarm, go ahead and take it now.",
        "Did you forget it was time to take your medicine? When you're busy, it can easily slip your mind. Put down what you're doing for just a moment, and take your medicine first.",
      ],
      ja: [
        'お薬の時間ですよ。あとでと思っていると、つい忘れてしまいますよね。 アラームを止める前に、今のうちに飲んでおきましょう。',
        'お薬の時間、忘れていませんか? 忙しいと、ついうっかりしてしまいますよね。 今していることを少しだけ止めて、先にお薬を飲みましょう。',
      ],
    },
  },
  // 운세 5문구 — variant 순서가 CLONE_FORTUNE_THEMES(luck/caution/wealth/health/relationship)
  // 와 반드시 일치해야 한다. 클라가 사주+날짜로 **온디바이스** 인덱스를 고르므로 서버가
  // 개인정보를 읽지 않고, 문구도 누구에게나 맞는 말이어야 한다(오락용임을 문장이 밝힌다).
  {
    category: 'fortune',
    texts: {
      ko: [
        '오늘은 운이 좀 따라주는 날이래요. 생각보다 일이 술술 풀릴지도 모르겠네요. 미뤄 둔 일이 있다면, 오늘은 가볍게 한 번 해봐도 좋겠어요.',
        '오늘은 서두르지만 않으면 괜찮게 흘러갈 거래요. 마음이 급하면 평소엔 안 하던 실수도 나오잖아요. 오늘은 한 박자만 늦춰서, 하나씩 확인하면서 해봐요.',
        '오늘은 재물운이 조금 따라준대요. 뜻밖에 돈을 아낄 일이 생기거나, 생각지도 못한 곳에서 작은 이득을 볼지도 모르겠네요. 이왕이면... 로또 같은 큰 행운까지 따라오면 정말 좋겠는데요?',
        '오늘은 몸 상태를 조금 더 잘 살피는 게 좋대요. 괜찮다고 넘긴 피로가 나중에 한꺼번에 몰려올 수도 있거든요. 평소보다 조금 천천히 움직이고, 지치면 잠깐 쉬어 가요.',
        '오늘은 사람들과 기분 좋은 일이 생길 수 있대요. 가볍게 건넨 한마디가 생각보다 좋은 분위기를 만들지도 모르겠네요. 문득 떠오르는 사람이 있다면, 먼저 안부를 전해 봐요.',
      ],
      en: [
        "Luck might be on your side today. Things could go more smoothly than you expect. If there's something you've been putting off, today might be a good day to give it a try.",
        "Today should go pretty smoothly as long as you don't rush. When you're in a hurry, it's easy to make mistakes you normally wouldn't. Take things one beat slower today, and check them one at a time.",
        "You might have a little luck with money today. You could find an unexpected way to save, or get a small benefit from somewhere you didn't expect. And while we're at it... wouldn't it be nice if a lottery-sized bit of luck came along too?",
        "It may be a good day to pay a little more attention to how you're feeling. Fatigue you brush off can sometimes catch up with you all at once. Take things a little slower than usual, and give yourself a break when you need one.",
        'You may have a nice moment with someone today. Something you say in passing could brighten the mood more than you expect. If someone comes to mind, try sending them a quick hello.',
      ],
      ja: [
        '今日は少し運が味方してくれる日だそうですよ。思ったより、物事がすんなり進むかもしれません。 先延ばしにしていたことがあるなら、今日は気軽にやってみてもよさそうですね。',
        '今日は、焦らなければうまく進みそうです。気持ちが急ぐと、普段ならしないようなミスも出てしまいますよね。 今日はひと呼吸おいて、一つずつ確認しながら進めてみましょう。',
        '今日は少し金運に恵まれるそうですよ。思いがけず出費を抑えられたり、予想外のところでちょっと得をしたりするかもしれません。 どうせなら... 宝くじが当たるくらいの大きな幸運まで来てくれたら、うれしいんですけどね。',
        '今日は、いつもより少し体調に気を配ったほうがよさそうです。大丈夫だと思っていた疲れが、あとから一気に出ることもありますからね。 いつもより少しゆっくり動いて、疲れたらひと休みしてくださいね。',
        '今日は、人との間にちょっと嬉しいことがあるかもしれません。何気なくかけた一言が、思った以上にいい雰囲気を作ってくれそうです。 ふと思い浮かぶ人がいたら、こちらから軽く連絡してみてくださいね。',
      ],
    },
  },
  // 응원 — **문구는 `@alarmtalk/shared` 의 `stock-content.json` 이 원본이다**(스펙 §5-4).
  // ⚠ **id 는 `cheer` 이고 예전 이름은 `love` 였다**(2026-09-02). 대사가 응원·자기돌봄으로
  //   확정되면서 개념 자체를 바꿨다 — 연애 문구가 아니다. 옛 값 `'love'` 는 이미 저장된
  //   행·구버전 앱이 보내오므로 **읽을 때 접어 준다**(`normalizeStockCategory`,
  //   `randomPromptContextForBucket`, iOS `RandomPromptContext.normalized`).
  // ⚠ `cheer` 카테고리는 **옛 응원 3개(`cheer_v1`)로 고정**이다 — 새 응원은 뒤에 이어 붙이지 않고 따로
  //   `cheer_v2` 카테고리로 둔다(이유는 스펙 §5-4 「새 응원을 이어 붙이지 않은 이유」).
  presetFromContentSet('cheer_v1'),
  // 새 응원 14개(테마 `cheer`)와 기본 목소리의 기상 인사 3개(테마 `wake`). **공개 표식이 있어야**
  // 매니페스트·`expected_variants` 에 나온다(`releasedStockContentSets`).
  presetFromContentSet('cheer_v2'),
  presetFromContentSet('wake_v1'),
  // 사주 일진 운세 20개(테마 `fortune`, 스펙 §5-1). 옛 운세(`fortune` 5개)는 옛 앱이 쓰므로 그대로 두고 따로 둔다 —
  // 새 앱만 이 묶음을 묶는다. 이것도 공개 표식이 있어야 매니페스트에 나온다.
  presetFromContentSet('fortune_v2'),
  // 새 날씨 9개·새 약 2개(2026-11-30 오너). 옛 날씨·약(위 리터럴)은 옛 앱이 쓰므로 그대로 두고 따로 둔다 — 새 앱만 묶는다
  // (안드로이드 `stockCategoryForBucket`, iOS `SajuFortuneClips.stockCategory`). 기본 목소리 전용이라 클론 보충이 없다.
  presetFromContentSet('weather_v2'),
  presetFromContentSet('medication_v2'),
  {
    // 목소리 창에서 "이 목소리는 이런 느낌" 을 들려주는 인사 샘플(미리듣기). 같은 문장을
    // 4개 목소리로 들려줘야 음색 비교가 되므로 보이스별 개별 멘트 없이 공통 문구 하나다.
    category: STOCK_GREETING_CATEGORY,
    // 2026-11-30 오너 검수로 다시 썼다(목소리 소개 — 알람 시간마다 이 목소리로 인사한다). 앱 번들 인사말(`res/raw/voice_greeting_*`)은
    // 이 문장을 구운 시청본의 사본이다 — 새 앱만 새 인사말을 싣는다(옛 앱은 자기 번들을 그대로 쓴다).
    texts: {
      ko: [
        '안녕하세요, 반가워요! 앞으로 알람 시간마다 제 목소리로 인사할게요. 아침엔 잠도 깨워 주고, 응원도 해 줄 거예요. 들을 때마다 반가웠으면 좋겠어요!',
      ],
      en: [
        "Hi, it's nice to meet you! From now on, I'll be greeting you whenever your alarm goes off. I'll help you wake up in the morning and cheer you on, too. I hope you're happy to hear my voice each time!",
      ],
      ja: [
        'こんにちは、よろしくお願いします！これからは、アラームの時間になるたびに私の声でごあいさつしますね。朝は起きるお手伝いをして、応援もしていきます。聞くたびに、ちょっとうれしい気持ちになってもらえたらと思います！',
      ],
    },
  },
];


/**
 * **이름이 바뀐 카테고리의 옛 이름 → 새 이름.**
 *
 * ⚠ **옛 이름을 지우지 말 것.** 스토어에 올라간 앱과 사용자 기기의 로컬 DB 는 우리가
 * 고칠 수 없다 — 구버전 앱은 계속 옛 값을 보내오고, 이미 저장된 알람 행도 그 값을 들고
 * 있다. 받아 주지 않으면 그 앱의 알람 저장·수정·전송이 **전부 400** 이 된다.
 *
 * 2026-09-03: 대사가 응원·자기돌봄으로 확정되면서 `love` → `cheer` 로 개념을 바꿨다.
 */
const RENAMED_STOCK_CATEGORIES: Readonly<Record<string, string>> = {
  love: 'cheer',
};

/** 클론 본보기 대사를 새 묶음에서 가져오는 카테고리(기본 세트 카테고리 → 새 묶음 카테고리, 자리 축이 같다). */
const UPDATED_REFERENCE_CATEGORIES: Readonly<Record<string, string>> = {
  weather: 'weather_v2',
  medication: 'medication_v2',
};

/**
 * 클론 시드(`CLONE_CLIP_SEEDS`)와 **같은 의도**를 사람이 직접 쓴 기본 목소리 대사. 두 목록은 카테고리와
 * 순서가 맞물려 있다(날씨 9·운세 5·응원 3, 약은 앞의 2개). 문구 생성이 리듬·쉼·공감→권유 흐름을
 * 본보기로 삼는다. 짝이 없으면(인사·약 3번째 등) null.
 *
 * ⚠ 인사(greeting)는 짝이 아니다 — 기본 목소리의 인사는 '목소리 소개' 이고 클론 인사 시드는 '아침 인사' 다.
 */
export function stockReferenceLine(category: string, index: number, language: string): string | null {
  const key = normalizeStockCategory(category);
  if (key === STOCK_GREETING_CATEGORY) return null;
  // 날씨·약은 새로 쓴 기본 목소리 대사(새 묶음 — 같은 자리 축)를 본보기로 삼는다(2026-11-30 오너 검수). 운세·응원은 클론 기본
  // 세트의 자리가 옛 대사와 맞물려 있어 그대로 둔다.
  const reference = UPDATED_REFERENCE_CATEGORIES[key];
  const preset =
    (reference ? STOCK_CLIP_PRESETS.find((p) => p.category === reference) : undefined) ??
    STOCK_CLIP_PRESETS.find((p) => p.category === key);
  const texts = preset?.texts[language as (typeof STOCK_CLIP_LANGUAGES)[number]] as readonly string[] | undefined;
  return texts?.[index] ?? null;
}

/**
 * **이 클립 끝에 무음을 붙이는가**(밀리초, 0 이면 붙이지 않는다 — `CLIP_TAIL_SILENCE_MS`).
 *
 * 붙이는 것은 **이번에 새로 굽는 것**뿐이다 — 이미 게시된 소리에 붙이면 캐시 키·렌더 지문이 갈려 옛 앱이 문 클립까지 다시
 * 올라간다:
 *  - 기본 목소리: 공개 전 묶음(`stock-content.json` 의 `baseline` 이 아닌 묶음 — 새 응원·기상 인사·사주 운세·새 날씨·새 약)과
 *    인사말(목소리 소개 — 문구를 새로 써서 다시 굽는다). 옛 날씨·약·운세·옛 응원은 0 이다.
 *  - 클론(`clone`): 사전렌더·보충 전부. 이미 구운 클론 클립은 다시 굽지 않으므로(자리가 있으면 건너뛴다) 새로 굽는 것만이다.
 *
 * 서버(`generateStockClip`)와 게시 스크립트(`scripts/publish-stock-clips.ts`)가 **같은 함수**로 정해야 키가 맞는다.
 */
export function clipTailSilenceMs(category: string, options: { clone: boolean }): number {
  if (options.clone) return CLIP_TAIL_SILENCE_MS;
  const key = normalizeStockCategory(category);
  if (key === STOCK_GREETING_CATEGORY) return CLIP_TAIL_SILENCE_MS;
  return stockContentSetForCategory(key)?.baseline === false ? CLIP_TAIL_SILENCE_MS : 0;
}

/** 옛 카테고리 이름을 현재 이름으로 접는다. 모르는 값은 그대로 돌려준다(검증은 호출부 몫). */
export function normalizeStockCategory(category: string): string {
  return RENAMED_STOCK_CATEGORIES[category] ?? category;
}

/**
 * 무료 플랜이 알람 버킷으로 고를 수 있는 카테고리(greeting 제외). 스톡 프리셋이 단일
 * 출처이므로, STOCK_CLIP_PRESETS 에 카테고리를 추가하면 자동으로 버킷 후보가 된다.
 *
 * ⚠ **버킷은 테마다 — 저장 카테고리가 아니다**(2026-10-26, 스펙 §5-4). `cheer_v2` 는 테마 `cheer` 의 묶음이라
 *   버킷이 될 수 없다(앱은 `bucket_id = 'cheer'` 로 저장하고 매니페스트의 `theme` 으로 모은다). 테마가 따로인
 *   카테고리를 버킷으로 받으면 같은 테마가 두 이름을 갖는다.
 */
export const FREE_BUCKET_CATEGORIES: readonly string[] = STOCK_CLIP_PRESETS.map(
  (preset) => preset.category,
).filter(
  (category) =>
    category !== STOCK_GREETING_CATEGORY &&
    (stockContentSetForCategory(category)?.theme ?? category) === category,
);

/**
 * 유료 클론 목소리에 사전렌더할 알람 버킷 카테고리(greeting 미리듣기는 별도로 항상 포함).
 * 날씨/운세는 '조건·테마'를 variant 인덱스로 담는다(category 는 하나, variant 순서가 조건/테마).
 * 재생 시 클라가 (날씨=지역 신호 / 운세=사주+날짜)로 로컬에서 조건·테마 인덱스를 골라 매칭한다.
 */
const PAID_BUCKET_CATEGORIES: readonly string[] = [
  'weather',
  'fortune',
  // 옛 이름은 `love` — 2026-09-02 에 개념을 응원으로 바꿨다. 읽는 쪽이 옛 값을 접는다.
  'cheer',
  'medication',
];

/** 유료 클론이 사전렌더 대상으로 삼는 카테고리(알람 버킷 + greeting 미리듣기 겸 기상 인사). */
export const CLONE_PRERENDER_CATEGORIES: readonly string[] = [
  ...PAID_BUCKET_CATEGORIES,
  STOCK_GREETING_CATEGORY,
];

/**
 * 날씨 variant 인덱스 ↔ 조건. 클라가 라이브 날씨 신호를 이 순서의 인덱스로 매핑해 해당 클립을
 * 고른다. 순서를 바꾸면 기존 사전렌더 인덱스와 어긋나므로 append-only 로 관리한다.
 */
export const CLONE_WEATHER_CONDITIONS = [
  'nice',
  'rain',
  'snow',
  'dust',
  'cloud',
  'fog',
  'heat',
  'cold',
] as const;

/** 운세 variant 인덱스 ↔ 테마(오락용, 개인정보 미포함). 클라가 사주+날짜로 인덱스를 고른다. */
export const CLONE_FORTUNE_THEMES = [
  'luck',
  'caution',
  'wealth',
  'health',
  'relationship',
] as const;

/**
 * 유료 클론 사전렌더의 '의미 seed'. 각 문자열은 최종 문구가 아니라 생성 지시(outcome)이며,
 * generatePrerenderClipText 가 그 목소리의 관계/호칭/말투에 맞춰 실제 문구로 만든다. 소량 유지.
 * greeting=기상 인사(미리듣기 겸용). weather=CLONE_WEATHER_CONDITIONS 순서(0..7) + 미해결 안내 1(마지막),
 * fortune=CLONE_FORTUNE_THEMES 순서(기기 결정적이라 미해결 없음).
 */
function cloneSeedsOf(setId: string): readonly string[] {
  const set = stockContentSet(setId);
  if (!set) throw new Error(`stock-content.json 에 묶음 ${setId} 가 없다`);
  return set.items.map((item) => {
    if (!item.clone_seed) throw new Error(`${item.id} 에 clone_seed 가 없다`);
    return item.clone_seed;
  });
}

export const CLONE_CLIP_SEEDS: {
  category: string;
  seeds: readonly string[];
}[] = [
  {
    category: STOCK_GREETING_CATEGORY,
    seeds: [
      '다정하게 아침 인사를 하며 잘 잤는지 안부를 묻고, 오늘 하루도 기분 좋게 시작하자고 따뜻하게 깨워 준다.',
    ],
  },
  {
    category: 'weather',
    // seeds[0..7] = CLONE_WEATHER_CONDITIONS 순서(nice/rain/snow/dust/cloud/fog/heat/cold).
    // seeds[8] = '날씨 미해결' 안내(반드시 마지막). 준비창에서 인터넷이 안 돼 날씨를 못 받아온 경우,
    // 클라가 무음/오재생(맑음) 대신 이 클립으로 폴백해 정직하게 안내한다(클라 bucketVariantIndex 의
    // size-1 규약 = 마지막 클립). resolvePrerenderWeatherIndex 는 0..7 만 반환하므로 8 은 오직 폴백용.
    seeds: [
      // 2026-11-30 오너 검수 방향으로 다시 썼다 — 예보를 전하고 구체적으로 챙겨 주는 당부(본보기 대사는 `weather_v2`).
      '예보에서 들은 대로 오늘은 날씨가 맑을 거라고 전하고, 시간이 나면 잠깐 산책해 보라고 권한 뒤, 나갈 때 하늘도 한번 올려다보고 기분 좋게 하루를 시작하자고 한다.',
      '예보에서 들은 대로 오늘은 비가 올 거라고 전하고, 나갈 때 우산을 꼭 챙기고 바닥이 미끄러울 수 있으니 발밑을 잘 보며 조심해서 다녀오라고 당부한다.',
      '예보에서 들은 대로 오늘은 눈이 올 거라고 전하고, 나갈 때 따뜻하게 입고 길이 미끄러울 수 있으니 조심해서 걸으며 급하더라도 너무 서두르지 말라고 당부한다.',
      '예보에서 들은 대로 오늘은 미세먼지가 심할 거라고 전하고, 나갈 때 마스크를 꼭 쓰고 돌아오면 손도 잘 씻으라고 당부한 뒤, 공기가 얼른 깨끗해지면 좋겠다고 한다.',
      '예보에서 들은 대로 오늘은 하늘이 좀 흐릴 거라고 전하고, 날이 흐리면 괜히 기분도 가라앉을 때가 있다고 공감한 뒤, 그래도 오늘 하루 기분 좋은 일이 많았으면 좋겠다고 한다.',
      '예보에서 들은 대로 오늘 아침에는 안개가 많이 낄 거라고 전하고, 익숙한 길도 앞이 잘 보이지 않으면 위험할 수 있으니 평소보다 천천히 조심해서 가라고 당부한다.',
      '예보에서 들은 대로 오늘은 날이 많이 더울 거라고 전하고, 밖에 있을 때는 물을 자주 마시고 너무 더우면 잠깐씩 쉬어 가라고 당부한다.',
      '예보에서 들은 대로 오늘은 많이 추울 거라고 전하고, 나갈 때 따뜻한 외투를 꼭 입고 감기에 걸리지 않게 조심하라고 당부한다.',
      '오늘 날씨를 알려 주려 했지만 날씨 정보를 불러오지 못했다고 분명히 알리고, 나가기 전에 날씨를 한번 확인하라고 당부한다.',
    ],
  },
  {
    category: 'fortune',
    seeds: [
      '오늘은 운이 따라주는 날이라고 가볍게 재미로 전하며, 일이 생각보다 술술 풀릴 수도 있으니 미뤄 둔 일을 오늘 해봐도 좋겠다고 권한다.',
      // ⚠ '흘러갈 거라고 전하고' 였을 때 모델이 시드를 따라 단정했다('다 괜찮을 거야', 'today will go smoothly' —
      //   2026-10-01 3.8 평가 ko 6/6·en 3/3). 운세는 가능성으로만 말한다(KOREAN_NATIVE_RULES). 프롬프트만 고쳐서는
      //   움직이지 않아 시드를 고쳤다 — 이미 구운 클립은 그대로이고 새 목소리·다시 굽는 회차부터 쓰인다.
      '오늘은 서두르지만 않으면 괜찮게 흘러갈 수도 있다고 재미로 가볍게 전하고, 마음이 급하면 평소 안 하던 실수가 나온다며, 한 박자 늦춰 하나씩 확인하면서 하자고 다독인다.',
      '오늘은 재물운이 조금 따른다고 재미로 전하며, 뜻밖에 아끼거나 작은 이득을 볼지도 모른다고 하고, 이왕이면 더 큰 행운까지 왔으면 좋겠다고 가볍게 덧붙인다.',
      '오늘은 몸 상태를 더 살피면 좋은 날이라고 전하고, 괜찮다고 넘긴 피로가 한꺼번에 몰려올 수 있다고 일러 준 뒤, 천천히 움직이고 지치면 쉬라고 다정하게 당부한다.',
      '오늘은 사람들과 기분 좋은 일이 있을 수 있다고 전하며, 가볍게 건넨 한마디가 좋은 분위기를 만든다고 하고, 떠오르는 사람이 있으면 먼저 안부를 전해 보라고 권한다.',
    ],
  },
  {
    // 응원(옛 이름 `love`). 시드도 응원·자기돌봄으로 맞췄다 — 라벨이 '응원' 인데
    // 시드만 "사랑하는 마음을 담아" 로 두면 클론이 라벨과 다른 말을 한다.
    // 시드 원본은 `stock-content.json` 의 `cheer_v1`(옛 응원과 같은 의도)이다.
    category: 'cheer',
    seeds: cloneSeedsOf('cheer_v1'),
  },
  {
    category: 'medication',
    seeds: [
      // 2026-11-30 오너 "까먹었는지 물어보는 게 아니라 챙겨 먹으라는 것" — 셋 다 지금 챙겨 먹으라고 한다(묻지 않는다).
      '약 먹을 시간이라고 알리고, 하던 일을 잠깐 멈추고 잊기 전에 지금 바로 약을 챙겨 먹으라고 당부한다.',
      '이제 약 먹을 시간이라고 알리고, 잠깐 시간을 내서 지금 약부터 챙겨 먹으라고 부드럽게 권한다.',
      '약 먹을 시간이라고 알리고, 지금 물과 함께 약을 챙겨 먹으라고 당부한 뒤, 오늘도 건강하게 지내길 바란다고 따뜻하게 응원한다.',
    ],
  },
];

/**
 * 등록(클론) 목소리의 **보충** 묶음 — 기본 세트(`CLONE_CLIP_SEEDS`)와 달리 모든 클론에 굽지 않는다(스펙 §5-4
 * 「클론은 고른 것만 보충한다」). 사용자가 그 클론으로 그 테마 알람을 저장할 때 큐에 요청한다
 * (`requestCloneContentSupplement`). 저장 카테고리가 기본 세트와 따로라(`cheer_v2`) 옛 앱의 완전성 판정
 * (`0..N-1` 이 정확히 있는가)을 건드리지 않는다.
 *
 * 원본은 `stock-content.json` — 클론 시드가 있고 `baseline` 이 아닌 묶음이 전부 여기 온다.
 */
export interface CloneContentSupplement {
  readonly setId: string;
  readonly theme: string;
  readonly category: string;
  readonly seeds: readonly string[];
}

export const CLONE_CONTENT_SUPPLEMENTS: readonly CloneContentSupplement[] = STOCK_CONTENT_SETS.filter(
  (set) => !set.baseline && set.items.every((item) => !!item.clone_seed),
).map((set) => ({
  setId: set.id,
  theme: set.theme,
  category: set.category,
  seeds: set.items.map((item) => item.clone_seed!),
}));

/** 보충 묶음이 있는 테마 — `POST /voice/:id/content-supplement` 가 받는 값(응원·운세). */
export const CLONE_SUPPLEMENT_THEMES: ReadonlySet<string> = new Set(CLONE_CONTENT_SUPPLEMENTS.map((s) => s.theme));

/** 보충 묶음의 저장 카테고리 — 기본 세트 개수(`prerender-status`·`advance`)에서 뺀다. */
export const CLONE_SUPPLEMENT_CATEGORIES: readonly string[] = CLONE_CONTENT_SUPPLEMENTS.map((s) => s.category);

/**
 * 기본 세트 개수에서 보충 카테고리를 빼는 SQL 조각. 개발자 고정 조각이다(카테고리는 코드 상수 — 사용자 값이 아니다).
 * ⚠ 보충 클립까지 세면 `generated` 가 `total` 을 넘고, 두 앱의 등록 진행률이 100% 를 넘거나 다 됐다고 먼저 읽는다.
 */
export function excludeSupplementCategoriesSql(alias = 'm'): string {
  if (CLONE_SUPPLEMENT_CATEGORIES.length === 0) return '';
  const list = CLONE_SUPPLEMENT_CATEGORIES.map((category) => `'${category.replace(/'/g, "''")}'`).join(', ');
  return `AND ${alias}.category NOT IN (${list})`;
}

/**
 * **이 환경에 공개된 묶음**(`stock_content_releases`, 마이그레이션 #143) + 공개 표식 없이 살아 있는 묶음(`baseline`).
 *
 * 매니페스트(`GET /tts/stock-clips`)는 한 요청에서 이걸 **한 번** 읽어 클립 목록·`expected_variants`·표지를 같이 정한다
 * (스펙 §5-4 「공개 순서」). 사전렌더 대상 계산도 이걸 본다 — 공개 전 묶음은 굽지 않는다.
 *
 * ⚠ **표가 없으면(배포 창, #143 전) 공개된 것이 없는 것으로 답한다.** 그 창에는 표식을 적는 경로(게시 스크립트)도
 *   아직 돌 수 없으므로 '아무것도 공개 안 됨' 이 사실이다 — 결과는 #143 전과 글자 그대로 같다. 다른 오류는 던진다.
 */
export async function releasedStockContentSets(db: Pick<DbExecutor, 'execute'>): Promise<ReadonlySet<string>> {
  const released = new Set(STOCK_CONTENT_BASELINE_SET_IDS);
  try {
    const res = await db.execute({ sql: 'SELECT content_set FROM stock_content_releases', args: [] });
    for (const row of res.rows) released.add(String(row.content_set));
  } catch (error) {
    if (!/no such table/i.test(String(error))) throw error;
  }
  return released;
}

/** 이 카테고리가 지금 살아 있는가 — 묶음이 없는 카테고리(날씨·약·운세·greeting)는 언제나 그렇다. */
export function stockCategoryReleased(category: string, released: ReadonlySet<string>): boolean {
  const set: StockContentSet | undefined = stockContentSetForCategory(category);
  return !set || released.has(set.id);
}

interface SystemVoiceRow {
  id: string;
  name: string;
  elevenlabsVoiceId: string;
}

export interface StockClipTarget {
  voiceProfileId: string;
  voiceName: string;
  elevenlabsVoiceId: string;
  /**
   * 이 클립을 소유할 유저. 시스템 보이스는 SYSTEM_VOICE_LIBRARY_USER_ID, 유료 클론은
   * 실소유자 PK. messages/generated_audio_assets.user_id 와 R2 object key owner 로 쓰인다.
   */
  ownerUserId: string;
  category: string;
  baseText: string;
  language: string;
  /** 같은 (보이스·카테고리·언어) 안에서 문구를 구분/정렬하는 0-based 인덱스. */
  variantIndex: number;
  /**
   * true 면 baseText 를 '의미 seed' 로 보고 그 목소리의 관계/호칭/말투에 맞춰 문구를 생성한다
   * (유료 클론). false(시스템)면 baseText 를 리터럴 그대로 합성한다.
   */
  toneAdapt: boolean;
  /** 톤 적응 생성용 관계/호칭(클론만). generatePrerenderClipText 로 전달된다. */
  relationshipLabel?: string | null;
  listenerTitle?: string | null;
  /** 등록 미리듣기에서 확정된 preview_text(클론만) — 톤/어투 스타일 레퍼런스. */
  styleReference?: string | null;
  /** 등록 녹음 전사에서 분석한 화자 말투(사투리 등, 클론만). */
  speechStyle?: SpeechStyle | null;
  /** 그 목소리의 등록 높이(클론만, `PrerenderVoice.pitch`). */
  pitch?: VoicePitch | null;
  claimToken?: string;
  /**
   * **목소리 교체 회차인가.** true 면 같은 (voice·category·language·variant) preset 이
   * 이미 있을 때 no-op 로 물러나지 않고 그 행의 오디오·문구를 **덮어쓴다**.
   *
   * ⚠ 이게 없으면 교체가 성립하지 않는다. 기본 경로는 조건부 INSERT 라 기존 preset 이
   * 있으면 아무것도 안 하고 방금 합성한 R2 오브젝트까지 지운다 — cron 이 겹쳐 돌 때
   * 중복 행을 막으려고 그렇게 만든 것이고, 교체에는 정반대로 작용한다.
   *
   * ⚠ **message_id 는 바꾸지 않는다.** 알람이 그 값을 가리키고 있어서다 — 그대로 둬야
   * 알람이 아무것도 눈치채지 못하고 소리만 새 목소리가 된다.
   */
  refreshExisting?: boolean;
}

/** 사전렌더 대상 보이스(시스템 or 유료 클론). ownerUserId·categories 로 소유자/버킷을 구분. */
export interface PrerenderVoice {
  id: string;
  name: string;
  elevenlabsVoiceId: string;
  ownerUserId: string;
  /** 이 보이스에 렌더할 카테고리 집합. 시스템=전체, 클론=CLONE_PRERENDER_CATEGORIES. */
  categories: readonly string[];
  /**
   * 지정 시 이 보이스의 모든 카테고리를 이 언어 1개로만 렌더(클론=확정 시점 앱 언어).
   * 미지정 시 각 preset 의 languages 를 그대로 쓴다(시스템=ko/en/ja).
   */
  languageOverride?: string;
  /** true 면 CLONE_CLIP_SEEDS(톤 적응)로, 아니면 STOCK_CLIP_PRESETS(리터럴)로 대상 계산. */
  isClone?: boolean;
  /** 클론 톤 적응 생성용 관계/호칭. */
  relationshipLabel?: string | null;
  listenerTitle?: string | null;
  /** 등록 미리듣기에서 확정된 preview_text(클론만) — 톤/어투 스타일 레퍼런스. */
  styleReference?: string | null;
  /** 등록 녹음 전사에서 분석한 화자 말투(사투리 등, 클론만). */
  speechStyle?: SpeechStyle | null;
  /** 등록 미리듣기에서 고른 목소리 높이(클론만) — 모든 클립에 굽는다(스펙 §4-3). */
  pitch?: VoicePitch | null;
  claimToken?: string;
  /**
   * 이 클론에 요청된 **보충 묶음**(`voice_prerender_queue.content_sets`, 스펙 §5-4). 공개된 것만 굽는다.
   * 한 번 요청되면 남는다 — 다시 굽는 회차(교체)가 보충 클립까지 새 목소리로 굽게 하려는 것이다.
   */
  contentSets?: readonly string[];
}

/** 큐의 `content_sets`(JSON 배열) → 아는 보충 묶음 ID 만. 깨졌거나 비었으면 빈 배열. */
export function parseContentSets(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const known = new Set(CLONE_CONTENT_SUPPLEMENTS.map((s) => s.setId));
    return [...new Set(parsed.filter((v): v is string => typeof v === 'string' && known.has(v)))];
  } catch {
    return [];
  }
}

export interface GeneratedStockClip {
  message_id: string;
  voice_profile_id: string;
  voice_name: string;
  category: string;
  language: string;
  variant: number;
  text: string;
}

/** 합성 준비된(ready) 시스템 보이스 목록. */
async function listSystemVoices(db: Client): Promise<SystemVoiceRow[]> {
  const res = await db.execute({
    sql: `SELECT id, name, elevenlabs_voice_id
          FROM voice_profiles
          WHERE COALESCE(is_system, 0) = 1
            AND deleted_at IS NULL
            AND status = 'ready'
            AND elevenlabs_voice_id IS NOT NULL
          ORDER BY id ASC`,
    args: [],
  });
  return res.rows
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      elevenlabsVoiceId: String(row.elevenlabs_voice_id ?? ''),
    }))
    .filter((row) => row.elevenlabsVoiceId.length > 0);
}

/** 시스템 보이스를 사전렌더 대상(전 카테고리·preset 언어 그대로)으로 변환. */
function systemPrerenderVoices(voices: SystemVoiceRow[]): PrerenderVoice[] {
  const allCategories = STOCK_CLIP_PRESETS.map((preset) => preset.category);
  return voices.map((voice) => ({
    id: voice.id,
    name: voice.name,
    elevenlabsVoiceId: voice.elevenlabsVoiceId,
    ownerUserId: SYSTEM_VOICE_LIBRARY_USER_ID,
    categories: allCategories,
  }));
}

/**
 * 큐가 지목한 id 들 중 사전렌더 준비된(ready) 유료 클론 목소리 목록. 실소유자(user_id)를
 * ownerUserId 로 싣고 CLONE_PRERENDER_CATEGORIES(+앱 언어 1개)로 스코프한다. voiceIds 가
 * 비면 빈 배열(전유저 스캔 방지).
 */
export async function listReadyCloneVoices(
  db: Client,
  requests: readonly {
    voiceProfileId: string;
    ownerUserId: string;
    language: string;
    claimToken: string;
  }[],
): Promise<PrerenderVoice[]> {
  if (requests.length === 0) return [];
  const byId = new Map(requests.map((r) => [r.voiceProfileId, r]));
  const ids = [...byId.keys()];
  const ph = ids.map(() => '?').join(',');
  const res = await db.execute({
    // ⚠ voice_energy 는 마이그레이션 #122 의 새 컬럼이다. 배포 직후 마이그레이션 전 창에는 이 조회가
    //   실패해 그 회차가 건너뛰어지고 cron 이 다음 주기에 다시 잡는다(fail-closed — 결 없이 만든
    //   클립을 영구 저장하지 않는다). 그러려면 호출자가 **잡은 임대를 풀고** 던져야 한다(drain·advance).
    // ⚠ pitch_semitones·pitch_model_id 도 마이그레이션 #128 의 새 컬럼이라 같은 규칙으로 fail-closed 다(새 컬럼을 참조하는
    //   경로). 그 창에는 높이를 가진 목소리가 아직 있을 수 없어 잃는 것은 그동안의 사전렌더 진행뿐이다 — 크론·전진이
    //   다음 차례에 다시 잡는다. 이 목록에서 높이를 빼 '견디게' 만들지 말 것: 마이그레이션 뒤 높이를 굽지 않은 클립이
    //   영구히 게시된다(클립은 한 번 게시되면 다시 굽지 않는다).
    // ⚠ `content_sets` 도 마이그레이션 #143 의 새 컬럼이라 같은 규칙으로 fail-closed 다 — 그 창에는 보충을 요청하는
    //   경로도 아직 없다. 빼서 '견디게' 만들면 보충을 요청한 클론의 교체 회차가 보충 클립을 옛 목소리로 남긴다.
    sql: `SELECT id, name, elevenlabs_voice_id, relationship_label, listener_title, preview_text, speech_style, voice_energy,
                 pitch_semitones, pitch_model_id,
                 (SELECT q.content_sets FROM voice_prerender_queue q WHERE q.voice_profile_id = voice_profiles.id)
                   AS content_sets
          FROM voice_profiles
          WHERE COALESCE(is_system, 0) = 0
            AND deleted_at IS NULL
            AND COALESCE(is_draft, 0) = 0
            AND status = 'ready'
            AND elevenlabs_voice_id IS NOT NULL
            AND id IN (${ph})`,
    args: ids,
  });
  const out: PrerenderVoice[] = [];
  for (const row of res.rows) {
    const id = String(row.id);
    const req = byId.get(id);
    const elevenlabsVoiceId = String(row.elevenlabs_voice_id ?? '');
    if (!req || elevenlabsVoiceId.length === 0) continue;
    const relationshipLabel = ((row.relationship_label as string | null) ?? '').trim() || null;
    const listenerTitle = ((row.listener_title as string | null) ?? '').trim() || null;
    const styleReference = ((row.preview_text as string | null) ?? '').trim() || null;
    const speechStyle = withVoiceEnergy(parseSpeechStyle(row.speech_style), row.voice_energy);
    const contentSets = parseContentSets(row.content_sets);
    out.push({
      id,
      name: String(row.name),
      elevenlabsVoiceId,
      ownerUserId: req.ownerUserId,
      categories: [
        ...CLONE_PRERENDER_CATEGORIES,
        ...CLONE_CONTENT_SUPPLEMENTS.filter((s) => contentSets.includes(s.setId)).map((s) => s.category),
      ],
      contentSets,
      languageOverride: normalizeSynthesisLanguage(req.language),
      isClone: true,
      relationshipLabel,
      listenerTitle,
      styleReference,
      speechStyle,
      pitch: voicePitchFromRow(row as Record<string, unknown>),
      claimToken: req.claimToken,
    });
  }
  return out;
}

/**
 * 아직 생성되지 않은 (보이스 × 카테고리 × 언어) 조합. voices 를 주면 그 목록으로,
 * 안 주면 시스템 보이스 전체로 계산한다. 대상 보이스 id 로 기존 클립 조회를 스코프해
 * 전유저 is_preset 스캔(CPU/메모리 폭증)을 피한다.
 */
export async function findMissingStockTargets(
  db: Client,
  voices?: PrerenderVoice[],
  /**
   * **목소리 교체 회차**. true 면 "이미 있는 것" 을 건너뛰지 않고 **전부** 대상으로 삼고,
   * 각 target 에 `refreshExisting` 을 실어 보낸다.
   *
   * ⚠ 이게 없으면 교체가 조용히 아무 일도 안 한다 — 교체 대상은 클립이 이미 다 있어서
   * '빠진 것' 이 0이고, cron 이 곧바로 `markPrerenderDone` 으로 끝내 버린다.
   */
  refreshExisting = false,
): Promise<StockClipTarget[]> {
  const prerenderVoices = voices ?? systemPrerenderVoices(await listSystemVoices(db));
  if (prerenderVoices.length === 0) return [];
  // ⚠ **공개 전 묶음은 굽지 않는다**(스펙 §5-4). 기본 목소리 스톡은 시청본을 들어 보고 게시 스크립트로 올리고,
  //   클론 보충은 공개 뒤에만 요청된다 — 그래도 여기서 한 번 더 막아 수동 도구(`seed-stock-clips`)가 들어 보지도
  //   않은 문구를 굽지 않게 한다.
  const released = await releasedStockContentSets(db);

  const voiceIds = prerenderVoices.map((voice) => voice.id);
  const ph = voiceIds.map(() => '?').join(',');
  const existing = await db.execute({
    sql: `SELECT m.voice_profile_id, m.category, m.language, m.variant,
                 ga.provider_voice_id AS published_provider_voice_id,
                 -- 다시 굽는 회차는 그 요청 뒤에 게시된 것만 최신이다(아래 refreshExisting 필터).
                 -- 둘 다 밀리초까지 남기고 **엄격한 >** 로 본다: 같은 순간이면 다시 굽는 쪽으로 기운다
                 -- (한 번 더 굽는 것은 괜찮고, 옛 결이 섞이는 것은 안 된다).
                 CASE WHEN q.requested_at IS NULL
                        OR julianday(ga.created_at) > julianday(q.requested_at) THEN 1 ELSE 0 END
                   AS published_after_refresh
          FROM messages m
          -- 대장은 해시(보이스+문구)마다 한 행이라, 두 프리셋이 우연히 같은 문장이면 한 행을 **나눠 쓴다** —
          -- 먼저 기록한 메시지에만 묶여 있다. 그래서 '이 메시지가 지금 틀고 있는 렌더' 는 같은 보이스의
          -- 같은 음원으로 찾는다(Codex #802). message_id 갈래는 보이스 id 가 비어 있을 수 있는 옛 행용이다.
          LEFT JOIN generated_audio_assets ga
            ON (ga.message_id = m.id OR ga.voice_profile_id = m.voice_profile_id)
           AND ga.audio_url = m.audio_url
          LEFT JOIN voice_prerender_queue q ON q.voice_profile_id = m.voice_profile_id
          WHERE COALESCE(m.is_preset, 0) = 1 AND m.audio_url IS NOT NULL
            -- 은퇴한 행은 '있다' 로 세지 않는다 → 새 대사가 **새 id 로** 다시 구워진다.
            -- ⚠ **여기에는 배포 창 가드를 붙이지 말 것**(2026-09-08 감사). 이건 목록이
            --   아니라 **무엇을 구울지 고르는 조회**다. messagesRetiredColumnReady 식으로
            --   관용하면 은퇴한 행이 '있다' 로 세어져 targets 가 0 이 되고, 호출자가 그대로
            --   markPrerenderDone 을 찍는다(아래 drainPrerenderQueue,
            --   routes/voice-profile.ts 의 advance) — 그 목소리는 **영영 다시 구워지지
            --   않고** 옛 클립을 문 채 운다. 재시도 가능한 500 을 영구 손실과 바꾸는 짓이다.
            --   컬럼이 없으면 통째로 실패하는 게 맞다: cron 이 다음 틱에 다시 온다.
            AND m.retired_at IS NULL
            AND m.voice_profile_id IN (${ph})`,
    args: voiceIds,
  });
  const voiceById = new Map(prerenderVoices.map((voice) => [voice.id, voice]));
  const seen = new Set(
    existing.rows
      .filter((row) => {
        if (!refreshExisting) return true;
        const voice = voiceById.get(String(row.voice_profile_id));
        // 교체 배치는 여러 cron/advance 호출에 걸친다. 지금 프로필의 새 provider 로 이미
        // 게시된 행만 완료로 세야 앞쪽 클립을 매번 다시 만드는 무한 루프가 생기지 않는다.
        // ⚠ **보이스 대조만으로는 부족하다**(Codex #802). 말투 분석이 늦게 도착해 **같은 보이스로**
        // 다시 굽는 회차는 옛 클립도 보이스가 같다 — 그 요청(`requested_at`) 뒤에 게시된 것만 센다.
        return (
          voice?.elevenlabsVoiceId === String(row.published_provider_voice_id ?? '') &&
          Number(row.published_after_refresh ?? 1) === 1
        );
      })
      .map(
      (row) =>
        `${row.voice_profile_id}|${row.category}|${row.language}|${Number(row.variant ?? 0)}`,
      ),
  );

  const targets: StockClipTarget[] = [];
  for (const voice of prerenderVoices) {
    // 클론=CLONE_CLIP_SEEDS(의미 seed → 관계/호칭 톤 적응 생성, 언어는 확정 시점 앱 언어 1개),
    // 시스템=STOCK_CLIP_PRESETS(언어별 확정 리터럴 — 번역 없이 그대로 합성).
    const sources = voice.isClone
      ? [
          ...CLONE_CLIP_SEEDS.map((s) => ({
            category: s.category,
            perLanguage: [{ language: voice.languageOverride ?? 'ko', entries: s.seeds }],
          })),
          // 보충 — 요청된 묶음 중 공개된 것만(스펙 §5-4 「클론은 고른 것만 보충한다」).
          ...CLONE_CONTENT_SUPPLEMENTS.filter(
            (s) => (voice.contentSets ?? []).includes(s.setId) && released.has(s.setId),
          ).map((s) => ({
            category: s.category,
            perLanguage: [{ language: voice.languageOverride ?? 'ko', entries: s.seeds }],
          })),
        ]
      : STOCK_CLIP_PRESETS.filter((p) => stockCategoryReleased(p.category, released)).map((p) => {
          const texts = p.texts as Record<string, readonly string[]>;
          const languages = voice.languageOverride ? [voice.languageOverride] : Object.keys(texts);
          return {
            category: p.category,
            // languageOverride 언어의 리터럴이 없으면 빈 배열 → 해당 조합은 생성하지 않는다.
            perLanguage: languages.map((language) => ({
              language,
              entries: texts[language] ?? [],
            })),
          };
        });
    for (const source of sources) {
      if (!voice.categories.includes(source.category)) continue;
      for (const { language, entries } of source.perLanguage) {
        const lang = normalizeSynthesisLanguage(language);
        entries.forEach((entry, variantIndex) => {
          if (seen.has(`${voice.id}|${source.category}|${lang}|${variantIndex}`)) return;
          targets.push({
            voiceProfileId: voice.id,
            voiceName: voice.name,
            elevenlabsVoiceId: voice.elevenlabsVoiceId,
            ownerUserId: voice.ownerUserId,
            category: source.category,
            baseText: entry,
            language: lang,
            variantIndex,
            toneAdapt: Boolean(voice.isClone),
            relationshipLabel: voice.relationshipLabel ?? null,
            listenerTitle: voice.listenerTitle ?? null,
            styleReference: voice.styleReference ?? null,
            speechStyle: voice.speechStyle ?? null,
            pitch: voice.pitch ?? null,
            refreshExisting,
            claimToken: voice.claimToken,
          });
        });
      }
    }
  }
  return sortTargetsByFirstUse(targets);
}

/**
 * **먼저 쓸 것부터 만든다** — 21개가 다 있어야 알람을 만들 수 있는 게 아니다.
 *
 * 사전렌더는 5분 주기 cron 배치라 풀셋이 채워지기까지 십수 분이 걸린다. 그동안 사용자가
 * 실제로 부딪히는 것은 **처음 고르는 문구 하나**뿐인데, 예전에는 시드 선언 순서(날씨 9개
 * 먼저)로 만들어서 인사말 하나 들으려고 날씨 아홉 개를 기다렸다.
 *
 * 순서 근거:
 *  - `greeting` — 목소리 미리듣기이자 '기본 인사말' 알람이다. 1개뿐이고 제일 먼저 눌린다.
 *  - `medication` — 무료/기본 경로의 첫 버킷(`FreeBucketOrder` 첫 값 '약')과 같은 순서.
 *  - `weather` — 그다음으로 많이 쓰는 생성형 문구.
 *  - `love`/`fortune` — 나머지는 조용히 채운다.
 *
 * 같은 카테고리 안에서는 선언 순서(variant)를 지킨다 — 날씨 variant 는 조건 인덱스라
 * 순서가 계약이고, 정렬은 **안정 정렬**이어야 그 계약이 유지된다.
 */
const FIRST_USE_CATEGORY_ORDER: readonly string[] = [
  STOCK_GREETING_CATEGORY,
  // 기본 목소리의 기상 인사(스펙 §5-4) — 공개 뒤 기본 목소리의 '처음 폴백' 테마다.
  'wake',
  'medication',
  'weather',
  'cheer',
  'fortune',
  // 클론 보충(스펙 §5-4) — 기본 세트 뒤에 조용히 채운다.
  ...CLONE_SUPPLEMENT_CATEGORIES,
];

function sortTargetsByFirstUse(targets: StockClipTarget[]): StockClipTarget[] {
  const rank = (category: string): number => {
    const index = FIRST_USE_CATEGORY_ORDER.indexOf(category);
    // 목록에 없는 카테고리(나중에 추가된 것)는 맨 뒤로 — 순서를 모르면 미루는 쪽이 안전하다.
    return index < 0 ? FIRST_USE_CATEGORY_ORDER.length : index;
  };
  // Array.prototype.sort 는 안정 정렬이 보장된다(ES2019+). 같은 카테고리의 variant 순서가
  // 그대로 남아야 날씨 조건 인덱스 계약이 깨지지 않는다.
  return [...targets].sort((a, b) => rank(a.category) - rank(b.category));
}

/**
 * 사전렌더 큐에 유료 클론 목소리를 적재. voice_profile_id PK 라 이미 있으면 무시(멱등) —
 * 재확정/훅 중복 트리거가 있어도 큐가 1행으로 유지되고, 이미 done 인 목소리를 다시 pending
 * 으로 되돌려 재합성 낭비를 만들지 않는다(문구변경 재렌더는 follow-up).
 */
export async function enqueuePrerender(
  db: DbExecutor,
  voiceProfileId: string,
  ownerUserId: string,
  language: string,
): Promise<void> {
  await db.execute({
    sql: `INSERT INTO voice_prerender_queue (voice_profile_id, owner_user_id, language)
          VALUES (?, ?, ?)
          ON CONFLICT(voice_profile_id) DO NOTHING`,
    args: [voiceProfileId, ownerUserId, normalizeSynthesisLanguage(language)],
  });
}

export type CloneSupplementRequestResult =
  | 'queued'
  | 'requested'
  | 'already_complete'
  | 'not_released'
  | 'no_supplement'
  | 'no_queue';

/**
 * **클론 보충을 요청한다**(스펙 §5-4 「클론은 고른 것만 보충한다」). 사용자가 그 클론으로 그 테마 알람을 저장한 뒤
 * 앱이 알린다(`POST /voice/:id/content-supplement` — `routes/voice-profile.ts`). 기존 프로필 전체를 한꺼번에 다시 굽지 않는 것이
 * 이 함수의 존재 이유다.
 *
 * - 그 테마의 보충 묶음이 공개됐을 때만 한다(`not_released`).
 * - 그 언어로 이미 다 있으면 아무것도 하지 않는다(`already_complete`).
 * - 끝난 큐(`done`)는 **보충 회차**(`supplement = 1`)로 다시 연다(`queued`). 진행 중·실패한 큐는 묶음만 적는다
 *   (`requested`) — 진행 중이면 그 회차가 함께 굽고, 실패면 사용자가 다시 시도할 때 함께 굽는다.
 * - 직접 입력 장부는 건드리지 않는다 — 사전렌더는 횟수를 차감하지 않는다.
 *
 * ⚠ 큐의 새 컬럼(#143)을 쓰는 경로다. 배포 창에는 던진다 — 라우트가 500 으로 답하고, 앱은 알람 저장을 이미 끝냈으므로 이
 *   실패를 기다리지 않는다. 다음 응원 저장이 다시 요청한다(잃는 것은 보충이 한 번 늦는 것뿐이다).
 */
export async function requestCloneContentSupplement(
  db: Pick<DbExecutor, 'execute'>,
  params: { voiceProfileId: string; ownerUserId: string; theme: string },
): Promise<CloneSupplementRequestResult> {
  const supplements = CLONE_CONTENT_SUPPLEMENTS.filter((s) => s.theme === params.theme);
  if (supplements.length === 0) return 'no_supplement';
  const released = await releasedStockContentSets(db);
  const live = supplements.filter((s) => released.has(s.setId));
  if (live.length === 0) return 'not_released';

  const queueRes = await db.execute({
    sql: `SELECT status, language, content_sets FROM voice_prerender_queue
          WHERE voice_profile_id = ? AND owner_user_id = ?`,
    args: [params.voiceProfileId, params.ownerUserId],
  });
  const queue = queueRes.rows[0];
  if (!queue) return 'no_queue';
  const status = String(queue.status ?? '');
  const language = normalizeSynthesisLanguage(String(queue.language ?? 'ko'));
  const requested = parseContentSets(queue.content_sets);

  // 그 언어로 이미 다 있는 묶음은 빼고 본다.
  const incomplete: CloneContentSupplement[] = [];
  for (const supplement of live) {
    const countRes = await db.execute({
      sql: `SELECT COUNT(DISTINCT variant) AS count FROM messages
            WHERE voice_profile_id = ? AND category = ? AND language = ?
              AND COALESCE(is_preset, 0) = 1 AND retired_at IS NULL AND audio_url IS NOT NULL
              AND variant >= 0 AND variant < ?`,
      args: [params.voiceProfileId, supplement.category, language, supplement.seeds.length],
    });
    if (Number(countRes.rows[0]?.count ?? 0) < supplement.seeds.length) incomplete.push(supplement);
  }
  if (incomplete.length === 0) return 'already_complete';

  const merged = JSON.stringify([...new Set([...requested, ...incomplete.map((s) => s.setId)])]);
  if (status === 'done') {
    // 비교 후 교체 — 읽은 뒤 다른 회차가 큐를 바꿨으면(교체·재시도) 이 요청은 묶음만 적는 갈래로 다시 온다.
    const reopened = await db.execute({
      sql: `UPDATE voice_prerender_queue
            SET content_sets = ?, status = 'pending', supplement = 1, refresh_existing = 0, attempts = 0,
                claimed_at = NULL, claim_token = NULL,
                requested_at = strftime('%Y-%m-%d %H:%M:%f', 'now'), updated_at = datetime('now')
            WHERE voice_profile_id = ? AND owner_user_id = ? AND status = 'done'`,
      args: [merged, params.voiceProfileId, params.ownerUserId],
    });
    if ((reopened.rowsAffected ?? 0) > 0) return 'queued';
  }
  await db.execute({
    sql: `UPDATE voice_prerender_queue SET content_sets = ?, updated_at = datetime('now')
          WHERE voice_profile_id = ? AND owner_user_id = ?`,
    args: [merged, params.voiceProfileId, params.ownerUserId],
  });
  return 'requested';
}

/**
 * 말투 분석(`speech_style_status = 'pending'`)을 기다려 주는 최대 시간 — SQLite `datetime` 수정자.
 *
 * ⚠ **분석보다 먼저 구우면 그 클립은 영영 말투·결 없이 남는다**(Codex #802). 결을 '자동' 으로 두면
 * 결은 등록 녹음 전사 분석(`speech_style.energy`)에서만 오고, 분석은 등록 응답 뒤 `waitUntil` 로 돈다.
 * 승격이 그보다 빠르면 사전렌더가 빈 말투로 21개를 만들어 게시하고, 뒤늦은 분석은 그걸 되돌리지
 * 못한다(같은 provider 보이스라 `refresh_existing` 도 '이미 있다' 로 센다). 그래서 **분석이 도는 동안은
 * 굽지 않고 기다린다** — cron claim(`claimPendingPrerenderVoices`)과 소유자 주도 전진
 * (`POST /voice/:id/prerender/advance`) 두 곳 모두.
 *
 * 상한을 두는 이유: `waitUntil` 이 잘리면 상태가 'pending' 인 채 영영 남는다. 그 목소리를 영영
 * 굽지 않는 것보다 말투 없이 굽는 게 낫다. 기준 시각은 프로필의 `updated_at`(분석 시작·승격 때 갱신)이다.
 */
export const SPEECH_STYLE_ANALYSIS_WAIT_SQL = '-10 minutes';

/**
 * 등록 첫 미리듣기가 말투 분석을 기다리는 간격(ms). 첫 조회는 곧바로 한다. 합계 ≈ 10초, DB 조회 최대 6번 —
 * `POST /tts/generate` 의 서브리퀘스트 예산(Vertex·합성·R2·DB)을 넘기지 않는 선이다.
 */
export const SPEECH_STYLE_PREVIEW_WAIT_DELAYS_MS: readonly number[] = [0, 1000, 1500, 2000, 2500, 3000];

/**
 * 말투 분석이 끝날 때까지 잠깐 기다린다 — **등록 첫 미리듣기**용(Codex #802).
 *
 * 등록 화면은 클론을 만든 즉시 미리듣기를 부르고, 분석은 그 응답 뒤 `waitUntil` 로 돈다. 기다리지 않으면
 * 첫 미리듣기가 말투·자동 결 없이 생성·영속되고(`preview_text`), 사용자는 그걸 듣고 확정한다 — 알람
 * 클립(분석을 기다려 굽는다)과 다른 결을 승인하는 셈이다. 그 문구는 클립의 스타일 레퍼런스도 된다.
 *
 * 돌려주는 것: 끝났으면 `{ settled: true, speechStyle }`(분석 원문 — 실패했거나 대상이 아니면 그 행의 값),
 * 상한까지 안 끝났으면 `{ settled: false }`. 호출자는 그때 **생성하지 않고** 고정 예문으로 떨어진다 —
 * 영속하지 않으므로 다음 미리듣기가 분석 뒤에 다시 만들고, 이대로 확정해도 재생은 같은 고정 예문이다.
 */
export async function waitForSpeechStyleAnalysis(
  db: Pick<Client, 'execute'>,
  voiceProfileId: string,
  delaysMs: readonly number[] = SPEECH_STYLE_PREVIEW_WAIT_DELAYS_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<{ settled: true; speechStyle: unknown } | { settled: false }> {
  for (const delay of delaysMs) {
    if (delay > 0) await sleep(delay);
    const res = await db.execute({
      sql: `SELECT speech_style,
                   CASE WHEN speech_style_status = 'pending'
                         AND datetime(updated_at) > datetime('now', ?) THEN 1 ELSE 0 END AS analysis_pending
            FROM voice_profiles WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
      args: [SPEECH_STYLE_ANALYSIS_WAIT_SQL, voiceProfileId],
    });
    const row = res.rows[0];
    if (!row) return { settled: true, speechStyle: null };
    if (Number(row.analysis_pending ?? 0) !== 1) return { settled: true, speechStyle: row.speech_style ?? null };
  }
  return { settled: false };
}

/**
 * cron 이 드레인할 pending 큐 항목을 15분 임대로 원자적 claim. limit 은 1..50 로 클램프.
 *
 * ⚠ **새 등록(`refresh_existing = 0`)을 먼저 잡는다**(2026-09-30). 다시 굽는 회차(교체·말투 재렌더·모델 전환
 *   #124)는 이미 울릴 클립이 있다 — 옛 소리로 울릴 뿐이다. 새 등록은 클립이 0개라 굽기 전에는 그 목소리로
 *   알람을 못 만든다. 요청 순서로만 줄 세우면 #124 가 한꺼번에 넣은 클론 전부(시간당 ≈5.7개) 뒤에 새 등록이
 *   몇 시간씩 선다. 같은 갈래 안에서는 예전대로 요청 순서다.
 */
export async function claimPendingPrerenderVoices(
  db: Client,
  limit: number,
): Promise<PrerenderClaim[]> {
  const claimToken = crypto.randomUUID();
  const res = await db.execute({
    sql: `UPDATE voice_prerender_queue
          SET claimed_at = datetime('now'), claim_token = ?, updated_at = datetime('now')
          WHERE voice_profile_id IN (
            SELECT voice_profile_id
            FROM voice_prerender_queue
            WHERE status = 'pending'
              AND (claimed_at IS NULL OR claimed_at <= datetime('now', '-15 minutes'))
              -- 말투 분석이 도는 중인 목소리는 건너뛴다(SPEECH_STYLE_ANALYSIS_WAIT_SQL 주석).
              AND NOT EXISTS (
                SELECT 1 FROM voice_profiles spv
                WHERE spv.id = voice_prerender_queue.voice_profile_id
                  AND spv.speech_style_status = 'pending'
                  AND datetime(spv.updated_at) > datetime('now', ?)
              )
            -- 보충 회차(supplement = 1, 스펙 §5-4)는 맨 뒤다 — 이미 울릴 클립이 다 있고 더할 뿐이라, 새 등록과
            -- 다시 굽는 회차가 남긴 몫만 쓴다.
            ORDER BY supplement ASC, refresh_existing ASC, requested_at ASC
            LIMIT ?
          )
            AND status = 'pending'
            AND (claimed_at IS NULL OR claimed_at <= datetime('now', '-15 minutes'))
          RETURNING voice_profile_id, owner_user_id, language, claim_token, refresh_existing, supplement,
                    julianday(requested_at) AS requested_order`,
    args: [claimToken, SPEECH_STYLE_ANALYSIS_WAIT_SQL, Math.max(1, Math.min(Math.trunc(limit), 50))],
  });
  // ⚠ RETURNING 의 순서는 정해져 있지 않다(위 ORDER BY 는 **무엇을** 잡을지만 정한다). 배치는 이 순서로 몫을 쓰므로
  //   잡은 기준(새 등록 먼저, 같은 갈래는 요청 순서)으로 다시 세운다 — 안 그러면 id 가 작은 다시 굽는 회차가 한 틱의
  //   몫을 다 쓰고 새 등록은 진전 없이 반납된다.
  const order = (row: (typeof res.rows)[number]) => {
    const requested = Number(row.requested_order);
    return [
      Number(row.supplement ?? 0),
      Number(row.refresh_existing ?? 0),
      Number.isFinite(requested) ? requested : Number.MAX_VALUE,
    ] as const;
  };
  return [...res.rows]
    .sort((a, b) => {
      const [supplementA, refreshA, requestedA] = order(a);
      const [supplementB, refreshB, requestedB] = order(b);
      return supplementA - supplementB || refreshA - refreshB || requestedA - requestedB;
    })
    .map((row) => ({
      voiceProfileId: String(row.voice_profile_id),
      ownerUserId: String(row.owner_user_id),
      language: String(row.language),
      claimToken: String(row.claim_token),
      refreshExisting: Number(row.refresh_existing ?? 0) === 1,
      supplement: Number(row.supplement ?? 0) === 1,
    }));
}

export type PrerenderClaim = {
  readonly voiceProfileId: string;
  readonly ownerUserId: string;
  readonly language: string;
  readonly claimToken: string;
  /** 목소리 교체 회차 — 기존 preset 을 건너뛰지 않고 덮어쓴다. */
  readonly refreshExisting: boolean;
  /** 보충 회차(스펙 §5-4) — 기본 세트는 이미 다 있다. 끝나면 기기를 깨워 새 클립을 받게 한다. */
  readonly supplement?: boolean;
};

export async function releasePrerenderClaim(
  db: Client,
  voiceProfileId: string,
  claimToken: string,
): Promise<void> {
  await db.execute({
    sql: `UPDATE voice_prerender_queue
          SET claimed_at = NULL, claim_token = NULL, updated_at = datetime('now')
          WHERE voice_profile_id = ? AND status = 'pending' AND claim_token = ?`,
    args: [voiceProfileId, claimToken],
  });
}

/**
 * 사전렌더 큐의 **재동의 대기** 표식 — `status = 'pending'` 그대로 두고 `claimed_at` 에 이 먼 미래 값을 둔다(`claim_token` 은 NULL).
 * 클레임 조건(`claimed_at IS NULL OR claimed_at <= now - 15분`)에 걸리지 않으므로 **LIMIT 전에 빠져** 한도(`maxVoices`)를 차지하지
 * 않고, 진행 조회에는 그대로 `pending`('준비 중')으로 보인다. 큐의 `status` 는 CHECK(pending·done·failed)라 새 값을 쓰지 않는다.
 *
 * ⚠ 왜 이렇게까지 하나(코덱스 CLI #1015): 최소 버전을 올린 회차(8판 — 국외 이전 8)에는 동의했던 사람도 다시 동의할 때까지 빠짐으로
 *   읽힌다. 실패로 세면 5회 뒤 `failed` 로 내려앉고, 클레임만 돌려놓거나 잠시 쉬게 하면 정렬(`supplement, refresh_existing,
 *   requested_at`)상 큐 앞의 대기 항목들이 매 틱 한도를 차지해 뒤의 다른 사람의 생성·교체가 밀린다. `requested_at` 은 '이 요청 뒤에
 *   만든 클립인가' 판정에 쓰여 건드리지 않는다. 교체·말투 재렌더처럼 큐를 다시 `pending` 으로 여는 경로는 `claimed_at` 을 NULL 로
 *   지우므로 그때 다시 판정된다. 재동의(`POST /user/consents`)는 [resumePrerenderAfterReconsent] 로 표식을 지운다.
 */
export const PRERENDER_AWAITING_CONSENT_CLAIMED_AT = '9999-12-31 00:00:00';

/**
 * 재동의 대기로 뺀다. ⚠ **동의 재확인과 표식 저장을 한 쓰기 트랜잭션에서**(코덱스 CLI #1015) — 크론이 옛 동의를 읽은 직후 사람이
 * 재동의하면, 그 요청의 [resumePrerenderAfterReconsent] 는 아직 클레임 중인 이 행을 못 보고 지나간다. 쓰기 트랜잭션은 차례로
 * 돌므로, 재동의가 먼저 커밋됐으면 여기서 보여 표식 없이 클레임만 돌려놓고, 나중이면 그 요청이 이 표식을 본다. 둘을 나눠
 * 두면 사이의 일시 실패가 표식을 영구히 남긴다(크론은 건너뛰고 앱은 다시 묻지 않는다).
 */
export async function deferPrerenderForReconsent(
  db: Client,
  voiceProfileId: string,
  claimToken: string,
  ownerUserId: string,
): Promise<void> {
  await withWriteTransaction(db, async (tx) => {
    const latest = await loadLatestConsents(tx, ownerUserId);
    const stillAwaiting = missingConsentTypesFrom(latest, SENSITIVE_REQUIRED_CONSENTS).length > 0;
    await tx.execute({
      sql: `UPDATE voice_prerender_queue
            SET claimed_at = ?, claim_token = NULL, updated_at = datetime('now')
            WHERE voice_profile_id = ? AND status = 'pending' AND claim_token = ?`,
      args: [stillAwaiting ? PRERENDER_AWAITING_CONSENT_CLAIMED_AT : null, voiceProfileId, claimToken],
    });
  });
}

/** 재동의 대기 표식을 지운다 — 그 사람의 사전렌더가 다음 틱에 다시 잡힌다. */
export async function resumePrerenderAfterReconsent(db: DbExecutor, ownerUserId: string): Promise<void> {
  await db.execute({
    sql: `UPDATE voice_prerender_queue
          SET claimed_at = NULL, updated_at = datetime('now')
          WHERE owner_user_id = ? AND status = 'pending' AND claim_token IS NULL AND claimed_at = ?`,
    args: [ownerUserId, PRERENDER_AWAITING_CONSENT_CLAIMED_AT],
  });
}

/** 해당 목소리의 사전렌더 완료 표시(missing 이 0이 됐을 때). */
export async function markPrerenderDone(
  db: Client,
  voiceProfileId: string,
  claimToken: string,
): Promise<void> {
  await db.execute({
    // 보충 표시(#143)도 함께 내린다 — 다음 회차가 보충이 아니면(교체·재시도) 그 회차는 보통 우선순위로 선다.
    sql: `UPDATE voice_prerender_queue
          SET status = 'done', supplement = 0, claimed_at = NULL, claim_token = NULL, updated_at = datetime('now')
          WHERE voice_profile_id = ? AND status = 'pending' AND claim_token = ?`,
    args: [voiceProfileId, claimToken],
  });
}

/** 제자리 교체 완료 뒤 목소리 주인의 기기들이 매니페스트를 다시 받게 깨운다. */
export async function notifyVoicePrerenderComplete(
  db: Client,
  env: Env,
  ownerUserId: string,
): Promise<void> {
  await sendVoiceShareChangedPush(db, env, [ownerUserId]);
}

/**
 * 사전렌더 실패 1회 기록. attempts 상한(5) 초과 시 failed 로 내려 무한 재시도를 막는다.
 *
 * ⚠ **보충 회차는 `failed` 로 내리지 않는다**(스펙 §5-4). 기본 세트는 이미 다 있는데 `failed` 로 두면 두 앱이 그 목소리를
 *   '만들다 실패' 로 보고 다시 시도를 띄운다. 상한에 닿으면 `done` 으로 접고 보충 표시를 내린다 — 다음 응원 저장이
 *   다시 요청한다(`requestCloneContentSupplement`). SQLite 의 SET 은 모두 갱신 전 값을 읽는다.
 */
export async function markPrerenderFailed(
  db: Client,
  voiceProfileId: string,
  claimToken: string,
): Promise<void> {
  await db.execute({
    sql: `UPDATE voice_prerender_queue
          SET attempts = CASE WHEN attempts + 1 >= 5 AND supplement = 1 THEN 0 ELSE attempts + 1 END,
              status = CASE
                WHEN attempts + 1 >= 5 THEN CASE WHEN supplement = 1 THEN 'done' ELSE 'failed' END
                ELSE 'pending'
              END,
              supplement = CASE WHEN attempts + 1 >= 5 THEN 0 ELSE supplement END,
              claimed_at = NULL,
              claim_token = NULL,
              updated_at = datetime('now')
          WHERE voice_profile_id = ? AND status = 'pending' AND claim_token = ?`,
    args: [voiceProfileId, claimToken],
  });
}

/**
 * 실패한 사전렌더 클립이 **무엇이었는가**. 구조화 로그·Sentry 태그로 그대로 나간다.
 *
 * ⚠ **낭독 문구·seed 원문은 넣지 말 것** — 개인 목소리 콘텐츠다. 되짚을 수 있는 식별자만
 * 싣는다(이 넷이면 `CLONE_CLIP_SEEDS` 에서 어떤 대사였는지 코드로 찾아갈 수 있다).
 */
export interface PrerenderClipFailure {
  voiceProfileId: string;
  category: string;
  /** 같은 (보이스·카테고리·언어) 안의 0-based 문구 인덱스. */
  variant: number;
  language: string;
  /**
   * 내용 위반이면 그 사유 식별자, 전송·인가 실패 등 그 밖이면 null.
   *
   * ⚠ 둘은 **대응이 정반대다** — 전자는 프롬프트·가드를, 후자는 상류·쿼터·자격증명을 본다.
   */
  reason: AlarmTextRejectionReason | null;
}

/**
 * 사전렌더 큐를 한 번 드레인한다 — **cron 틱과 등록 직후가 같은 코드를 쓴다.**
 *
 * 예전에는 이 루프가 `index.ts` 의 cron 안에만 있었고, 등록은 큐에 넣고 **다음 틱(최대
 * 5분)을 그냥 기다렸다.** 21개를 틱당 6개씩 채우니 사용자는 십수 분을 기다렸는데, 그중
 * 첫 5분은 아무것도 하지 않는 순수 대기였다. 이제 등록 응답이 `waitUntil` 로 첫 배치를
 * 바로 돌린다(`runPrerenderBatch(..., { voiceProfileId })`).
 *
 * 한 클립이 실패해도 그 목소리의 나머지를 버리지 않는다. 진전이 있으면 pending 을 유지해
 * 다음 틱이 이어받고, **진전 0 + 에러**일 때만 attempts 를 올린다(영구 실패 클립의 무한
 * 재시도 방지). 서브리퀘스트 예산이 소진되면 즉시 멈춘다 — 남은 시도는 전부 같은 오류다.
 */
export async function runPrerenderBatch(
  db: Client,
  env: Env,
  options: {
    /** 이번 배치에서 만들 클립 수 상한. */
    maxClips: number;
    /** 동시에 손댈 목소리 수 상한. */
    maxVoices?: number;
    /**
     * 클립 1개 실패를 관측자에게 알린다(cron 은 Sentry 로 보낸다).
     *
     * ⚠ **두 번째 인자를 버리지 말 것.** 에러만 받으면 로그에 "무엇이 실패했는지" 가 없어
     * 어느 목소리의 어느 클립인지 추적이 불가능하다 — 실제로 그래서 사고 1건의 대상을
     * 끝내 특정하지 못했다(ALARMTALK-BACKEND-9).
     */
    onClipError?: (error: unknown, failure: PrerenderClipFailure) => void;
  },
): Promise<{ claimed: number; rendered: number }> {
  const maxClips = Math.max(1, Math.trunc(options.maxClips));
  const claimed = await claimPendingPrerenderVoices(db, Math.max(1, Math.trunc(options.maxVoices ?? 5)));
  if (claimed.length === 0) return { claimed: 0, rendered: 0 };

  let cloneVoices: PrerenderVoice[];
  try {
    cloneVoices = await listReadyCloneVoices(db, claimed);
  } catch (lookupError) {
    // 배포 창(#122 전)에는 이 조회가 던진다 — fail-closed 는 맞지만 **잡은 임대는 풀고** 던진다.
    // 안 풀면 스키마가 준비된 뒤에도 15분(cron 세 틱) 동안 이 행들을 아무도 못 잡는다(Codex #802).
    for (const request of claimed) {
      await releasePrerenderClaim(db, request.voiceProfileId, request.claimToken).catch(() => undefined);
    }
    throw lookupError;
  }
  // 큐엔 있으나 ready 클론이 아닌 항목(삭제/실패/draft 등)은 실패 처리해 무한 pending 을 막는다.
  const readyIds = new Set(cloneVoices.map((v) => v.id));
  for (const req of claimed) {
    if (!readyIds.has(req.voiceProfileId)) {
      await markPrerenderFailed(db, req.voiceProfileId, req.claimToken);
    }
  }

  let rendered = 0;
  /** 이번 틱에 쓴 몫 — 클립 수와 같되, 높이를 굽는 클립은 둘로 센다(아래 `clipCost`). */
  let budgetUsed = 0;
  let subrequestExhausted = false;
  /** dev 월 예산이 모자라 이 틱을 멈췄다(`PrerenderBudgetDeferredError`) — 남은 목소리의 임대는 만료가 회수한다. */
  let budgetDeferred = false;
  // ⚠ **잡은 순서로** 돈다(`claimPendingPrerenderVoices` — 새 등록 먼저). `cloneVoices` 는 조회 순서(id 순)라 그대로
  //   돌면 다시 굽는 회차가 새 등록보다 먼저 몫을 쓴다.
  const voiceById = new Map(cloneVoices.map((voice) => [voice.id, voice]));
  for (const claim of claimed) {
    if (subrequestExhausted || budgetDeferred) break;
    const voice = voiceById.get(claim.voiceProfileId);
    if (!voice) continue;
    const ownerConsents = await loadLatestConsents(db, claim.ownerUserId);
    const missingSensitive = missingConsentTypesFrom(ownerConsents, SENSITIVE_REQUIRED_CONSENTS);
    if (missingSensitive.length > 0) {
      // ⚠ **재동의 대기는 실패가 아니다**(코덱스 CLI #1015). 최소 버전을 올린 회차(8판 — 국외 이전 8)에는 동의했던 사람도 앱을
      //   열어 다시 동의할 때까지 빠짐으로 읽힌다. 실패로 세면 5회 뒤 `failed` 로 내려앉고, 재동의해도 크론은 `pending` 만 잡아
      //   생성이 멈춘다. 그래서 횟수를 쓰지 않고 재동의 대기로 뺀다(크론 조회에서 빠져 다른 사람의 몫을 막지 않는다) —
      //   재동의하면 표식이 지워져 다음 틱에 굽는다. 거절·미동의는 예전대로 실패.
      if (awaitsReconsentOnly(ownerConsents, missingSensitive)) {
        await deferPrerenderForReconsent(db, voice.id, claim.claimToken, claim.ownerUserId);
      } else {
        await markPrerenderFailed(db, voice.id, claim.claimToken);
      }
      continue;
    }
    if (budgetUsed >= maxClips) {
      await releasePrerenderClaim(db, voice.id, claim.claimToken);
      continue;
    }
    // ⚠ 교체 회차면 **전부** 다시 렌더한다. 그냥 두면 '빠진 것' 이 0이라
    // 곧바로 done 으로 끝나고 목소리가 바뀌지 않는다.
    const targets = await findMissingStockTargets(db, [voice], claim.refreshExisting);
    if (targets.length === 0) {
      await markPrerenderDone(db, voice.id, claim.claimToken);
      if (claim.refreshExisting || claim.supplement) {
        await notifyVoicePrerenderComplete(db, env, claim.ownerUserId);
      }
      continue;
    }
    let voiceRendered = 0;
    let voiceError = false;
    let superseded = false;
    // 높이를 굽는 목소리는 클립 하나가 **둘로 센다** — 높이 바꾸기(PSOLA)가 합성보다 무겁다. 한 틱이 크론의 CPU
    // 한도(30초)를 다른 일과 나눠 쓰므로, 높이를 굽는 클립은 한 틱에 maxClips 의 절반까지만 만든다(나머지는 다음 틱).
    // 실제로 높이를 굽는가로 센다 — 등록 때와 모델이 다르면 굽지 않는다(`appliedPitchSemitones`).
    // 음량 올리기와 MP3 만들기는 모든 클립이 거치지만 가벼워서(이 맥 Node 에서 오디오 1초당 ≈4 ms — PSOLA 는 14~22 ms)
    // 높이 없는 클립은 1 그대로다(스펙 §4-3 「굽는 길」).
    const clipCost = appliedPitchSemitones(voice.pitch, TTS_MODEL_ID) !== 0 ? 2 : 1;
    for (const target of targets) {
      if (budgetUsed >= maxClips) break;
      budgetUsed += clipCost;
      rendered += 1;
      try {
        await generateStockClip(db, env, target);
        voiceRendered += 1;
      } catch (genErr) {
        if (genErr instanceof PrerenderSupersededError) {
          // 더 새 교체가 이미 이겼다 — 이 목소리의 남은 대상도 전부 옛 목소리로 만들 것이라
          // 통째로 버린다. **실패가 아니므로** attempts 를 올리지 않고 관측자에게도 안 보낸다.
          superseded = true;
          break;
        }
        if (genErr instanceof PrerenderBudgetDeferredError) {
          // dev 월 예산이 모자라다 — 실패가 아니라 미룬 것이다. 임대만 반납하고(아래 superseded 갈래와 같이) 이 틱을 끝낸다.
          // 다음 목소리도 같은 장부를 보므로 더 돌지 않는다.
          superseded = true;
          budgetDeferred = true;
          break;
        }
        options.onClipError?.(genErr, {
          voiceProfileId: target.voiceProfileId,
          category: target.category,
          variant: target.variantIndex,
          language: target.language,
          reason: alarmTextRejectionReasonOf(genErr),
        });
        voiceError = true;
        // 이 틱의 서브리퀘스트 한도가 소진되면 남은 시도는 전부 같은 오류다 — 즉시 중단해
        // 오류 반복을 줄인다. 뒤따르는 상태 갱신(DB 호출)도 실패할 수 있지만, 그 경우
        // 15분 임대 만료가 회수해 다음 틱에 재시도된다.
        if (String(genErr).includes('Too many subrequests')) {
          subrequestExhausted = true;
          break;
        }
      }
    }
    if (superseded) {
      // 내 토큰이면 임대만 반납하고, 이미 남의 것이면 no-op 다(둘 다 claim_token 가드).
      // **done 으로 끝내지 않는다** — 새 주인의 회차가 아직 남아 있다.
      await releasePrerenderClaim(db, voice.id, claim.claimToken);
      continue;
    }
    // 재조회 없이 판정: 이번 배치에 이 보이스의 남은 대상을 전부(에러 없이) 만들었으면 완료.
    if (voiceRendered === targets.length && !voiceError) {
      await markPrerenderDone(db, voice.id, claim.claimToken);
      if (claim.refreshExisting || claim.supplement) {
        await notifyVoicePrerenderComplete(db, env, claim.ownerUserId);
      }
    } else if (voiceError && voiceRendered === 0) {
      await markPrerenderFailed(db, voice.id, claim.claimToken);
    } else {
      await releasePrerenderClaim(db, voice.id, claim.claimToken);
    }
  }
  return { claimed: claimed.length, rendered };
}

/** 스톡 클립 삭제 필터. 비우면 전체(reset), 채우면 특정 보이스(+카테고리)만. */
export interface DeleteStockClipsFilter {
  /** elevenlabs_voice_id 로 특정 시스템 보이스만 한정. */
  elevenlabsVoiceId?: string;
  /** category 로 한정 (예: 'greeting'). elevenlabsVoiceId 와 함께 쓰면 보이스의 해당 클립만. */
  category?: string;
}

/**
 * 스톡 클립 삭제 (문구를 바꿔 재생성할 때 사용). 필터가 없으면 전체(reset),
 * 있으면 특정 보이스(+카테고리)만 지운다. messages·generated_audio_assets·
 * message_library 행과 R2 오브젝트를 정리하고, 혹시 이 클립을 참조하던 알람은
 * sound-only 로 떼어낸다. dev 반복용.
 */
export async function deleteStockClips(
  db: Client,
  env: Env,
  filter: DeleteStockClipsFilter = {},
): Promise<number> {
  const conditions = [
    'COALESCE(m.is_preset, 0) = 1',
    // 은퇴 행은 **일부러 남겨 둔 것**이다(옛 알람의 인가·오디오). 재시드 도구가 지우면
    // 그 알람들이 재설치 때 소리를 잃는다.
    'm.retired_at IS NULL',
    `m.voice_profile_id IN (
       SELECT id FROM voice_profiles
       WHERE COALESCE(is_system, 0) = 1
       ${filter.elevenlabsVoiceId ? 'AND elevenlabs_voice_id = ?' : ''}
     )`,
  ];
  const selectArgs: string[] = [];
  if (filter.elevenlabsVoiceId) selectArgs.push(filter.elevenlabsVoiceId);
  if (filter.category) {
    conditions.push('m.category = ?');
    selectArgs.push(filter.category);
  }

  const rows = await db.execute({
    sql: `SELECT m.id AS message_id, ga.audio_object_key AS audio_object_key
          FROM messages m
          LEFT JOIN generated_audio_assets ga ON ga.message_id = m.id
          WHERE ${conditions.join(' AND ')}`,
    args: selectArgs,
  });
  const ids = Array.from(new Set(rows.rows.map((r) => String(r.message_id))));
  if (ids.length === 0) return 0;

  if (env.VOICE_BUCKET) {
    const storage = new R2VoiceStorage(env.VOICE_BUCKET);
    for (const r of rows.rows) {
      const key = r.audio_object_key;
      if (typeof key === 'string' && key) {
        try {
          await storage.delete(key);
        } catch {
          // R2 삭제 실패해도 DB 정리는 계속
        }
      }
    }
  }

  const ph = ids.map(() => '?').join(',');
  // 서버에는 알람 행이 없다(#147) — 이 클립을 물던 기기의 알람은 매니페스트에서 빠진 것을 보고 다시 묶는다.
  await db.execute({ sql: `DELETE FROM message_library WHERE message_id IN (${ph})`, args: ids });
  await db.execute({
    sql: `DELETE FROM generated_audio_assets WHERE message_id IN (${ph})`,
    args: ids,
  });
  await db.execute({ sql: `DELETE FROM messages WHERE id IN (${ph})`, args: ids });
  return ids.length;
}

/** 전체 스톡 클립 삭제 (reset). deleteStockClips 의 무필터 호출. */
export async function deleteAllStockClips(db: Client, env: Env): Promise<number> {
  return deleteStockClips(db, env);
}

/**
 * 시스템 스톡 문구 세 벌 — 합성 글자·화면 문구·태그 목록(`messages.delivery_tags_json`).
 *
 * 서버(`generateStockClip`)와 스톡 스크립트(`scripts/publish-stock-clips.ts`·`scripts/prerender-stock-preview.ts`)가
 * **같은 함수**를 써야 한다 — 미리 게시한 문구·캐시 키와 서버가 계산하는 것이 한 글자라도 다르면 게시한 클립을
 * '없다' 로 센다. 프리셋에는 태그가 없으므로(2026-09-30) 셋 다 trim 한 리터럴이다.
 */
export function systemStockTexts(baseText: string): {
  synthesisText: string;
  displayText: string;
  deliveryTagsJson: string;
} {
  const text = baseText.trim();
  return { synthesisText: text, displayText: text, deliveryTagsJson: '[]' };
}

/**
 * **내 렌더는 낡았다 — 게시하지 않고 버렸다.**
 *
 * 실패(`markPrerenderFailed`)와 **구분한다**. 실패는 attempts 를 올려 5회에서 `failed` 로
 * 내려앉지만, 이건 "그 사이 더 새 교체가 큐를 가져갔다" 는 뜻이라 이 회차만 버리면 된다.
 * 큐는 새 주인의 것이므로 done/failed 로 끝내지 말고 **아무것도 하지 않고 물러난다.**
 */
/**
 * **dev 월 합성 예산이 이 클립의 글자를 못 받는다 — 굽지 않고 남겼다**(`docs/spec/tts-render-and-budget.md` §3).
 *
 * 실패가 아니다 — attempts 를 올리지 않고 큐에 그대로 둔다(예산을 올리거나 다음 달에 이어 굽는다). 같은 회차의 남은 클립도
 * 같은 장부를 보므로 거기서 멈춘다. 예산은 **실제로 보낼 글자**로 본다 — 회차 앞에서 '한 글자라도 남았나' 만 보면 열 클립이
 * 통째로 들어가 상한을 크게 넘겼다(코덱스 #954). 운영이거나 예산을 정하지 않았으면 DB 를 부르지 않고 통과한다.
 */
export class PrerenderBudgetDeferredError extends Error {
  constructor(message = 'Voice prerender deferred: the dev synthesis budget cannot cover this clip.') {
    super(message);
    this.name = 'PrerenderBudgetDeferredError';
  }
}

export class PrerenderSupersededError extends Error {
  constructor(message = 'Voice prerender render was superseded by a newer replacement.') {
    super(message);
    this.name = 'PrerenderSupersededError';
  }
}

export interface LegacyBucketHint {
  messageId: string;
  category: string;
  language: string;
}

/**
 * **버킷 없이 클립 하나만 물린 옛 알람**이 어떤 테마였는지.
 *
 * `bucket_id` 를 행에 적기 전에 만들어진 알람은 클라 재바인더 두 갈래 **어디에도** 안
 * 걸린다 — 하나는 `bucketId` 를, 다른 하나는 `voiceRandomPrompt` 를 요구하는데 그 행은
 * 둘 다 없다. 그래서 목소리를 갈아도 그 알람만 **이름은 새 이름인데 소리는 옛 목소리**로
 * 영원히 운다.
 *
 * 무엇으로 갈아탈지는 **서버가 이미 안다** — 그 알람이 문 message 의 `category` 다.
 * 앱에 다시 물을 필요가 없어서 매니페스트에 실어 보낸다.
 *
 * **기본 목소리의 무료 테마 프리셋을 준다 — 지금 것(①)과 은퇴한 것(②)**(2026-10-29 — 서버 알람 사본을 지웠다, #147).
 *   예전 ①은 그 사용자의 서버 알람이 문 클립이었다. 사본이 없으니 누가 무엇을 무는지 모른다 — 그래서 ①이 고를 수 있던 전부를
 *   준다. ⚠ **① 을 빼지 말 것 — 옛 앱(1.2.16)은 힌트를 이 칸에서만 읽는다**(코덱스 #977). 1.3 앱은 매니페스트의 클립 목록에서
 *   스스로 만들어 합치므로(안드로이드 `legacyBucketHintsOf`, iOS `VoiceStudioViewModel.legacyBucketHints(from:)`) ①은 1.3 강제
 *   업데이트(`lib/app-version.ts` 의 `minSupported`) 뒤에 지운다. 서버에서만 올 수 있는 것은 목록에서 빠진 ②뿐이다.
 *   시스템 스톡은 전역 카탈로그(소유자가 `SYSTEM_VOICE_LIBRARY_USER_ID`)라 남의 개인정보가 아니다. ①은 목록 크기를 넘지
 *   않고, ②는 상한을 둔다.
 * ⚠ **`greeting` 은 버킷이 아니다** — 목소리 미리듣기용 자기소개라 알람 테마가 될 수 없다
 *   (`FREE_BUCKET_CATEGORIES` 로 거른다). 힌트로 주면 앱이 그 값을 `bucketId` 에 적고 그 알람이 소개 문구로 운다.
 *   앱이 목록에서 만드는 힌트도 같은 이유로 무료 테마만 담는다(`FreeBucketOrder` / `FreeBucket.order`).
 */
/**
 * `messages.retired_at`(#110)이 이미 있는가. **읽기 경로의 배포 창 방어에만 쓴다.**
 *
 * 한 번 있다고 확인되면 다시 묻지 않는다(컬럼은 사라지지 않는다). 없을 때만 매번 확인해
 * 마이그레이션이 끝나는 즉시 자연히 켜진다 — `renderedForCurrentVoiceSelect` 와 같은 규약.
 *
 * ⚠ **쓰기 경로에는 쓰지 말 것.** 게시 트랜잭션에서 이 조건을 빼면 그 한 번의 요청이
 * 영구히 잘못된 행을 남긴다 — 거기서는 컬럼이 없으면 통째로 롤백되는 것이 맞다.
 */
let retiredColumnReady = false;
export async function messagesRetiredColumnReady(db: DbExecutor): Promise<boolean> {
  if (retiredColumnReady) return true;
  const columns = await db.execute({ sql: "PRAGMA table_info('messages')", args: [] });
  retiredColumnReady = columns.rows.some((row) => String(row.name) === 'retired_at');
  return retiredColumnReady;
}

/**
 * 은퇴한 프리셋을 거르는 SQL 조각. **컬럼이 없으면 조건을 빼고 전부 준다.**
 *
 * 쓰는 곳이 둘이라(매니페스트 `GET /tts/stock-clips`, 진행 조회
 * `GET /voice/:id/prerender-status`) 조각도 여기 한 곳에 둔다 — 철자가 갈라지면 한쪽만
 * 가드가 걸린 상태가 생긴다. 개발자가 고정한 조각이라 사용자 값이 SQL 에 들어가지 않는다.
 *
 * ⚠ **읽기 경로에만 쓴다.** 게시 트랜잭션과 '무엇을 구울지 고르는 조회'
 * (`findMissingStockTargets`)에서 이 조건을 빼면 은퇴한 행이 '있다' 로 세어져 그 회차가
 * 조용히 끝난다 — 그쪽은 fail-closed 가 맞다(그 조회 위 주석 참조).
 */
export async function retiredIsNullClause(db: DbExecutor, alias = 'm'): Promise<string> {
  return (await messagesRetiredColumnReady(db)) ? `AND ${alias}.retired_at IS NULL` : '';
}

/**
 * `voice_prerender_queue.refresh_existing`(#101)이 이미 있는가. 규약은 위
 * `messagesRetiredColumnReady` 와 같다 — **읽기 경로의 배포 창 방어에만 쓴다.**
 *
 * prod 는 아직 #93 이라 #101 과 #110 이 **같은 배포에** 올라간다. 컬럼이 없으면 교체
 * 회차 자체가 존재할 수 없으므로(그 값을 1 로 적는 경로가 아직 마이그레이션 전이다)
 * '교체 회차면 좁힌다' 는 조건을 빼도 결과가 같다.
 */
let prerenderRefreshColumnReadyFlag = false;
export async function prerenderRefreshColumnReady(db: DbExecutor): Promise<boolean> {
  if (prerenderRefreshColumnReadyFlag) return true;
  const columns = await db.execute({
    sql: "PRAGMA table_info('voice_prerender_queue')",
    args: [],
  });
  prerenderRefreshColumnReadyFlag = columns.rows.some(
    (row) => String(row.name) === 'refresh_existing',
  );
  return prerenderRefreshColumnReadyFlag;
}

/**
 * `voice_prerender_queue.supplement`(#143)이 이미 있는가. 규약은 위 `prerenderRefreshColumnReady` 와 같다 —
 * **읽기 경로의 배포 창 방어에만 쓴다**(`GET /voice/:id/prerender-status`). 컬럼이 없으면 보충 회차 자체가 존재할 수
 * 없으므로(그 값을 1 로 적는 경로가 아직 마이그레이션 전이다) '보충이면 done 으로 답한다' 를 빼도 결과가 같다.
 */
let prerenderSupplementColumnReadyFlag = false;
export async function prerenderSupplementColumnReady(db: DbExecutor): Promise<boolean> {
  if (prerenderSupplementColumnReadyFlag) return true;
  const columns = await db.execute({ sql: "PRAGMA table_info('voice_prerender_queue')", args: [] });
  prerenderSupplementColumnReadyFlag = columns.rows.some((row) => String(row.name) === 'supplement');
  return prerenderSupplementColumnReadyFlag;
}

export async function findLegacyBucketHints(db: Client): Promise<LegacyBucketHint[]> {
  const categories = [...FREE_BUCKET_CATEGORIES];
  const placeholders = categories.map(() => '?').join(', ');
  // 은퇴 프리셋 갈래의 상한. 교체 회차 하나가 (버킷 4종 × 목소리 4 × 언어 3) ≈ 228개다.
  // 회차가 쌓여도 응답이 무한정 커지지 않게 최근 것부터 자른다 — 옛 회차의 클립을 아직
  // 물고 있는 기기는 그 사이 강제 업데이트로 이미 갈아탔다.
  const RETIRED_HINT_LIMIT = 400;
  // ⚠ **배포 창에는 `retired_at` 이 없다**(#110, CLAUDE.md 「배포가 마이그레이션보다 먼저」).
  //   그냥 참조하면 매니페스트 응답이 통째로 500 이 된다 — 읽기 경로라 그럴 이유가 없다.
  //   컬럼이 없으면 줄 힌트가 없다(은퇴한 행도 없다).
  //   ⚠ 프로브와 아래 조회는 **각각 왕복**이라, 그 사이에 마이그레이션이 끝나면 이미
  //   은퇴한 클립이 한 번 더 목록에 실릴 수 있다. 받아들이는 이유는 그 응답이 같은 창에서
  //   조금 전에 보낸 것과 **글자 그대로 같기** 때문이다(#110 은 행을 표시만 하고 새로 만들지
  //   않는다). 재바인더가 다음 회차의 `liveKeys` 로 갈아탄다 — 그게 원래 설계다.
  //   이 동등성을 **쓰기 경로나 과다 목록에 안전하지 않은 소비자에 기대지 말 것.**
  const systemPresets = `SELECT m.id AS message_id, m.category AS category, m.language AS language
            FROM messages m
            JOIN voice_profiles vp ON vp.id = m.voice_profile_id
           WHERE COALESCE(m.is_preset, 0) = 1
             AND COALESCE(vp.is_system, 0) = 1
             AND m.category IN (${placeholders})`;
  // ① 지금 쓰는 것(옛 앱용 — 위 머리말). 컬럼이 없으면(배포 창) 전부가 지금 것이다.
  const active = await db.execute({
    sql: `${systemPresets} ${await retiredIsNullClause(db)} ORDER BY m.category, m.language, m.id`,
    args: categories,
  });
  // ② 은퇴한 것 — 최근 것부터 상한까지. 컬럼이 없으면(배포 창) 은퇴한 행도 없다.
  const retired = (await messagesRetiredColumnReady(db))
    ? (
        await db.execute({
          sql: `${systemPresets} AND m.retired_at IS NOT NULL ORDER BY m.retired_at DESC LIMIT ?`,
          args: [...categories, RETIRED_HINT_LIMIT],
        })
      ).rows
    : [];
  return [...active.rows, ...retired].map((row) => ({
    messageId: String(row.message_id),
    category: String(row.category),
    language: String(row.language ?? 'ko'),
  }));
}

/**
 * 스톡 클립 1개 생성: (클론만) Vertex 로 문구 생성 → ElevenLabs 합성 → R2 저장 →
 * messages(is_preset=1) + generated_audio_assets insert. 멱등 보장은 호출자
 * (findMissingStockTargets) 가 담당한다.
 */
export async function generateStockClip(
  db: Client,
  env: Env,
  target: StockClipTarget,
): Promise<GeneratedStockClip> {
  if (!env.VOICE_BUCKET) {
    throw new Error('VOICE_BUCKET (R2) is not configured.');
  }
  const assertCloneAuthorization = async () => {
    if (!target.toneAdapt) return;
    if (!target.claimToken) throw new Error('Voice prerender claim token is missing.');
    const authorized = await db.execute({
      sql: `SELECT vp.id FROM voice_profiles vp
            JOIN voice_prerender_queue q ON q.voice_profile_id = vp.id
            WHERE vp.id = ? AND vp.deleted_at IS NULL AND vp.status = 'ready'
              AND COALESCE(vp.is_draft, 0) = 0 AND q.owner_user_id = ?
              AND q.status = 'pending' AND q.claim_token = ?`,
      args: [target.voiceProfileId, target.ownerUserId, target.claimToken],
    });
    if (authorized.rows.length === 0) throw new Error('Voice prerender authorization expired.');
    if (await missingConsentType(db, target.ownerUserId, SENSITIVE_REQUIRED_CONSENTS)) {
      throw new Error('Voice prerender consent was withdrawn.');
    }
  };
  await assertCloneAuthorization();
  const language = normalizeSynthesisLanguage(target.language);

  let synthesisText: string;
  let displayText: string;
  let deliveryTagsJson: string;
  if (target.toneAdapt) {
    // 유료 클론: baseText 를 '의미 seed' 로 보고 그 목소리의 관계/호칭/말투에 맞춰 문구 생성.
    // 실패 시 throw → 호출자(cron)가 재시도(나쁜 폴백 문구를 저장하지 않는다).
    const generated = await generatePrerenderClipText(env, {
      seed: target.baseText,
      relationshipLabel: target.relationshipLabel,
      listenerTitle: target.listenerTitle,
      targetLanguage: language,
      styleReference: target.styleReference,
      speechStyle: target.speechStyle ?? null,
      humanReference: stockReferenceLine(target.category, target.variantIndex, language),
    });
    // 태그 없는 문구다(`generatePrerenderClipText` 가 모델이 낸 태그까지 벗긴다) — 합성 글자와 화면 문구가 같다.
    synthesisText = generated.text;
    displayText = generated.text;
    deliveryTagsJson = '[]';
  } else {
    // 시스템 스톡: baseText 가 이미 확정된 언어별 리터럴이다 → 다시 구워도 항상 STOCK_CLIP_PRESETS 문구
    // 그대로 합성된다. 게시 스크립트와 같은 함수로 만든다(`systemStockTexts`).
    ({ synthesisText, displayText, deliveryTagsJson } = systemStockTexts(target.baseText));
  }

  // ⚠ **제공자에게 보내는 바로 그 글자로 캐시 키를 만든다**(2026-09-03 리뷰) — 저장하는 `synthesis_text` 와
  //   같은 글자다. v3 시절에는 여기서 문장 끝에 ` ...`(여운 꼬리)를 붙이고 mp3 뒤에 무음을 덧댔는데, v3 가
  //   말끝을 뚝 끊었기 때문이다. v4 Turbo 는 꼬리 없이도 말끝을 스스로 놓아 둘 다 뺐다(2026-09-30 A/B —
  //   `docs/spec/voice-and-message.md` §10). 되살리면 이 글자와 시청본 지문·게시 스크립트의 키가 갈라진다.
  const attempts = createSynthesisAttempts({
    env,
    profile: { elevenlabs_voice_id: target.elevenlabsVoiceId },
    text: synthesisText,
    language,
    // 클론의 등록 높이를 굽는다(시스템 스톡은 값이 없다). 음량은 모든 클립에 같은 만큼 올린다(스펙 §10). 굽기가
    // 실패하면 던진다 — 받은 소리로 게시하면 '완료' 로 남아 다시 굽지 않는다(`bakeVoiceMp3`).
    pitch: target.pitch ?? null,
    // 새로 굽는 클립 끝의 무음(`clipTailSilenceMs` — 게시 스크립트와 같은 판정).
    tailSilenceMs: clipTailSilenceMs(target.category, { clone: target.toneAdapt }),
  });
  if (attempts.length === 0) {
    throw new Error('No synthesis provider available (ELEVENLABS_API_KEY missing?)');
  }
  const attempt = attempts[0]!;

  const cacheKey = await computeTtsCacheKey({
    provider: attempt.provider,
    providerVoiceId: attempt.providerVoiceId,
    voiceProfileId: target.voiceProfileId,
    modelId: attempt.modelId,
    language,
    languageCode: language,
    text: synthesisText,
    outputFormat: attempt.outputFormat,
    // 스톡은 **스톡 범위**다 — 사용자가 같은 목소리로 같은 문장을 만들어도(직접 입력·초안 미리듣기) 키가 겹치지
    // 않는다(Codex #840). 겹치면 원장 해시(전역 UNIQUE)를 먼저 쥔 쪽의 행이 이 클립 행이 되고, 그 행이 프리셋이
    // 아니라 보관 정리가 30일 뒤 오브젝트를 지우며 프리셋의 `audio_url` 까지 비운다. 게시 스크립트도 같은 값.
    scope: STOCK_TTS_CACHE_SCOPE,
    pitchSemitones: attempt.pitchSemitones,
    // 올린 음량도 키에 든다(스펙 §10). ⚠ 게시 스크립트도 같은 셈으로 올린 바이트에 같은 값을 넣는다 — 다르면 키가 갈린다.
    loudnessBoostDb: attempt.loudnessBoostDb,
    // 끝 무음도 같다(0 이면 빠진다).
    tailSilenceMs: attempt.tailSilenceMs,
  });

  // dev 월 예산은 **이 클립이 보낼 글자**로 본다 — 모자라면 굽지 않고 남긴다(`PrerenderBudgetDeferredError`). 회차 앞의
  // 확인만으로는 한 회차가 통째로 들어가고, 요청이 부르는 사전렌더(`routes/voice-profile.ts`)는 그 확인을 거치지 않았다.
  //   몫은 **먼저 잡는다** — 겹치는 회차·요청이 같은 남은 몫을 함께 쓰지 않게(`holdDevBudget`). 합성이 끝나면 놓는다.
  const budget = await holdDevBudget(db, env, speechCharacters(synthesisText));
  if (!budget.ok) throw new PrerenderBudgetDeferredError();

  // 합성 한 번을 장부에 적는다(성공·실패·글자·지연 — `lib/tts-usage.ts`). 원장에는 이 렌더의 지문을 함께 적는다.
  const generated = await measureSynthesis(db, { kind: 'stock_prerender', text: synthesisText }, () =>
    attempt.synthesize(),
  ).finally(() => releaseDevBudget(db, budget.holdId));
  const stamp = await renderStamp(serverRenderSettings({ ...attempt, language }));
  const bytes = generated.bytes;
  await assertCloneAuthorization();

  const storage = new R2VoiceStorage(env.VOICE_BUCKET);
  const audioObjectKey = generatedTtsObjectKey(
    target.ownerUserId,
    cacheKey,
    generated.outputFormat,
  );
  // ⚠ **삭제 예약은 여기서 취소하지 않는다 — 게시 트랜잭션 안에서 한다**(리뷰 14차).
  //   13차에 이 자리에서 `DELETE FROM pending_external_deletions` 를 했는데, 그 예약이
  //   **내 것이 아닐 수 있다**: 계정 삭제·동의 철회가 같은 키를 넣어 둔 것일 수 있다.
  //   그걸 지운 뒤 아래 업로드가 던지거나 워커가 죽으면 **되살리는 곳이 없어** 파기하기로
  //   약속한 음원이 영구히 남는다(프리셋은 TTL 스윕도 면제라 회수 경로가 통째로 사라진다).
  //
  //   그 사이 드레인이 방금 올린 것을 지우지 않는 이유는 따로 있다 — 드레인은
  //   **오브젝트의 업로드 시각**으로 30분 유예를 걸고(`bucket.head`), 아래 `storeAtKey` 가
  //   그 시각을 지금으로 갱신한다. 게시는 몇 초 안에 끝나므로 유예 안에서 끝난다.
  //   그리고 게시가 성공한 그 트랜잭션에서 예약을 지운다(`claimKeyFromDeletionQueue`).
  await storage.storeAtKey(audioObjectKey, {
    bytes,
    userId: target.ownerUserId,
    mimeType: generated.mimeType,
    originalName: `stock_${cacheKey}.${generated.outputFormat}`,
  });
  const audioUrl = `r2://${audioObjectKey}`;
  const discardStagedAudio = async () => {
    // ⚠ **여기서 판단하지 않는다 — 큐에 넣기만 한다**(2026-09-03 리뷰 12차).
    //   예전에는 "아무도 안 쓰면" 을 여기서 확인했는데, 그 확인이 `generated_audio_assets`
    //   까지 보는 바람에 **제자리 교체가 남긴 옛 원장 행**이 '쓰고 있다' 로 읽혀 다시 올린
    //   옛 음원이 영영 안 지워졌다(프리셋은 TTL 스윕도 면제라 회수 경로가 없다).
    //   판단은 실제로 지우는 자리 한 곳(`drainExternalDeletions`)에서만 한다 —
    //   거기서 **오브젝트 업로드 시각**과 `messages.audio_url` 을 본다.
    await enqueueExternalDeletion(db, 'r2_object', audioObjectKey);
  };

  const messageId = crypto.randomUUID();
  // 조건부 INSERT: 같은 (voice·category·language·variant) preset 이 이미 있으면 no-op. cron 이 겹쳐
  // 두 호출이 같은 target 을 동시에 렌더해도(findMissingStockTargets 는 순차 멱등만 보장) 중복 행이
  // 생기지 않는다. SQLite 단일 writer 라 INSERT…SELECT WHERE NOT EXISTS 가 원자적으로 직렬화된다.
  /**
   * **게시에 성공한 그 트랜잭션에서만** 이 키의 삭제 예약을 지운다.
   *
   * 결정론적 키라 낡은 회차가 남긴 예약이 방금 게시한 오브젝트를 가리킬 수 있다.
   * 게시와 원자적으로 묶으므로, 게시가 실패하면 예약은 그대로 남아 정상적으로 회수된다.
   */
  const claimKeyFromDeletionQueue = (tx: DbExecutor) =>
    tx.execute({
      sql: `DELETE FROM pending_external_deletions WHERE kind = 'r2_object' AND ref = ?`,
      args: [audioObjectKey],
    });

  const publish = () =>
    withWriteTransaction(db, async (tx) => {
      if (
        target.toneAdapt &&
        (await missingConsentType(tx, target.ownerUserId, SENSITIVE_REQUIRED_CONSENTS))
      ) {
        throw new Error('Voice prerender consent was withdrawn.');
      }
    const insertedMessage = await tx.execute({
      sql: `INSERT INTO messages
          (id, user_id, voice_profile_id, text, synthesis_text, delivery_tags_json,
           category, language, variant, is_preset, audio_url)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?
          WHERE NOT EXISTS (
            SELECT 1 FROM messages
            WHERE voice_profile_id = ? AND category = ? AND language = ? AND variant = ?
              AND COALESCE(is_preset, 0) = 1
              -- 은퇴 행은 '이미 있다' 로 세지 않는다. 빠뜨리면 교체가 **조용히 아무 일도
              -- 안 한다** — INSERT 가 0행이 되고 아래 갈래가 옛 행을 게시본으로 돌려준다.
              AND retired_at IS NULL
          )
            AND (? = 0 OR EXISTS (
              SELECT 1 FROM voice_profiles vp
              JOIN voice_prerender_queue q ON q.voice_profile_id = vp.id
              WHERE vp.id = ? AND vp.deleted_at IS NULL AND vp.status = 'ready'
                AND COALESCE(vp.is_draft, 0) = 0
                AND vp.elevenlabs_voice_id = ?
                AND q.owner_user_id = ?
                AND q.status = 'pending' AND q.claim_token = ?
            ))
            -- ⚠ **시스템 스톡도 게시 직전에 provider 를 다시 확인한다**(2026-09-03 리뷰 9차).
            --   위 클론 갈래와 같은 이유인데, 시스템 쪽에는 없었다. 목소리 교체 회차에는
            --   #110(은퇴)과 #111(provider 교체)이 **따로 실행**되고 그 사이에도 cron 은
            --   계속 돈다 — 그 틈에 시작한 합성은 **옛 목소리**로 구워지고, 게시되고 나면
            --   findMissingStockTargets 가 '있다' 로 세어 **그 variant 만 영영 옛
            --   목소리로 남는다.** 합성에 쓴 id 와 지금 프로필의 id 가 다르면 게시하지
            --   않는다(그 회차는 superseded 로 접히고 다음 틱이 새 목소리로 다시 굽는다).
            AND (? = 1 OR EXISTS (
              SELECT 1 FROM voice_profiles vp
              WHERE vp.id = ? AND vp.deleted_at IS NULL
                AND vp.elevenlabs_voice_id = ?
            ))`,
      args: [
        messageId,
        target.ownerUserId,
        target.voiceProfileId,
        displayText,
        synthesisText,
        deliveryTagsJson,
        target.category,
        language,
        target.variantIndex,
        audioUrl,
        target.voiceProfileId,
        target.category,
        language,
        target.variantIndex,
        target.toneAdapt ? 1 : 0,
        target.voiceProfileId,
        // 클레임 토큰만으로는 부족하다 — LRU 회수 뒤 복구(`voice-recover.ts`)는 큐를
        // 건드리지 않고 provider 보이스만 갈아 끼우므로, 유효한 토큰과 바뀐 세대가 공존한다.
        target.elevenlabsVoiceId,
        target.ownerUserId,
        target.claimToken ?? '',
        // 시스템 갈래 전용 provider 확인(클론은 위 갈래가 이미 본다).
        target.toneAdapt ? 1 : 0,
        target.voiceProfileId,
        target.elevenlabsVoiceId,
      ],
    });

    if ((insertedMessage.rowsAffected ?? 0) === 0) {
      const existing = await tx.execute({
        sql: `SELECT id, text, audio_url FROM messages
              WHERE voice_profile_id = ? AND category = ? AND language = ? AND variant = ?
                AND COALESCE(is_preset, 0) = 1
                AND retired_at IS NULL
              LIMIT 1`,
        args: [target.voiceProfileId, target.category, language, target.variantIndex],
      });
      const row = existing.rows[0];
      // 게시할 preset 행도 없는데 INSERT 가 0행이면 조건은 하나뿐이다: 위 인가 EXISTS 가
      // 막았다(=클레임이 남의 것이거나 provider 보이스가 갈렸다). 교체 회차와 **같은 사건**
      // 이므로 같은 결말로 다룬다 — 실패로 세어 attempts 를 태우면, LRU 회수 뒤 복구처럼
      // 정상적인 세대 교체가 다섯 번 겹치는 것만으로 큐가 `failed` 로 주저앉는다.
      if (!row) return { superseded: true as const, publishedAudioUrl: '' };

      // ── 목소리 교체: 기존 preset 을 **덮어쓴다** ────────────────────────────
      // ⚠ **`message_id` 는 그대로 둔다.** 알람이 그 값을 가리키고 있어서, 새 행을
      // 만들면 알람이 옛 행에 남아 교체가 반영되지 않는다. id 를 유지한 채
      // `audio_url` 만 갈아끼우면 알람은 아무것도 눈치채지 못하고 소리만 바뀐다.
      //
      // ⚠ 기기 캐시는 키(`stock_<messageId>`)에 버전이 없어 message_id 만으로는 낡음을
      // 알 수 없다. 그래서 **새 R2 키**에 올리는 게 중요하다 — 앱이 `audio_url` 이
      // 달라진 것을 보고 다시 받는다(iOS `AudioCacheStore.isStale`).
      if (target.refreshExisting) {
        const existingMessageId = String(row.id);
        // ⚠ **게시 직전에 다시 확인한다.** 마지막 인가 검사(`assertCloneAuthorization`,
        // 합성 직후)와 이 커밋 사이에는 R2 업로드가 통째로 들어간다. 그 창에서 교체가 한 번
        // 더 일어나면(큐 리셋 → 새 claim → 새 provider voice) 이 렌더는 **옛 목소리**다.
        //
        // 위의 조건부 INSERT 에 붙은 claim 가드는 교체 회차에서 **작동하지 않는다** —
        // 같은 preset 이 이미 있어 `WHERE NOT EXISTS` 가 항상 거짓이라 0행이고, 그래서
        // 이 UPDATE 가 유일한 문지기다. 놓치면 옛 목소리가 새 목소리를 덮고, 아래
        // 옛 오브젝트 삭제 예약이 **방금 게시된 새 음원**을 가리키게 된다.
        const replaced = await tx.execute({
          sql: `UPDATE messages
                SET text = ?, synthesis_text = ?, delivery_tags_json = ?, audio_url = ?
                WHERE id = ?
                  AND EXISTS (
                    SELECT 1 FROM voice_profiles vp
                    JOIN voice_prerender_queue q ON q.voice_profile_id = vp.id
                    WHERE vp.id = ? AND vp.deleted_at IS NULL AND vp.status = 'ready'
                      AND COALESCE(vp.is_draft, 0) = 0
                      AND vp.elevenlabs_voice_id = ?
                      AND q.owner_user_id = ?
                      AND q.status = 'pending' AND q.claim_token = ?
                  )`,
          args: [
            displayText,
            synthesisText,
            deliveryTagsJson,
            audioUrl,
            existingMessageId,
            target.voiceProfileId,
            // 이 렌더를 만든 provider 보이스. 프로필이 그 사이 다른 보이스로 갈렸으면
            // (교체 또는 LRU 복구) 내 산출물은 낡은 것이다.
            target.elevenlabsVoiceId,
            target.ownerUserId,
            target.claimToken ?? '',
          ],
        });
        // `WHERE id = ?` 는 방금 같은 트랜잭션에서 SELECT 한 행이라 언제나 맞는다 —
        // 0행은 오직 위 EXISTS 가 막았다는 뜻이다.
        //
        // ⚠ **이긴 렌더가 게시한 주소를 함께 들고 나간다.** 캐시 키는 (provider·보이스·문구·
        // 형식) 해시라, 같은 보이스로 같은 문구를 만든 두 회차는 **같은 오브젝트 키**가 된다
        // (클레임만 바뀐 경우 — advance 가 cron 클레임을 인수하는 경로가 실제로 그렇다).
        // 그때 내 것이라고 지우면 방금 게시된 음원을 지운다. 아래 형제 가드
        // (`publication.audioUrl !== audioUrl`)가 막는 것과 같은 우연이다.
        if ((replaced.rowsAffected ?? 0) === 0) {
          return { superseded: true as const, publishedAudioUrl: String(row.audio_url ?? '') };
        }
        // 오디오 대장에도 새 렌더를 남긴다. 교체는 provider voice id 가 달라 해시가 반드시 갈라지므로
        // 새 행이 생긴다. `created_at` 은 밀리초까지 — 다시 굽는 회차가 '요청 뒤에 게시된 것' 을 같은 초
        // 안에서도 가른다.
        // ⚠ **같은 해시면 게시 시각만 올린다**(Codex #802). 말투 재렌더는 보이스가 같아, 모델이 우연히 같은
        // 문장을 내면 해시가 같다 — 무시하면 대장의 게시 시각이 요청 전 그대로라 이 클립이 영영 '빠진 것'
        // 으로 세어지고 매 회차 다시 합성된다(큐가 끝나지 않는다). 연결(`message_id`)은 건드리지 않는다.
        // 렌더 지문(#139)도 함께 — 같은 해시면 지문도 이번 렌더 것으로 올린다(바이트가 이번 렌더다).
        await tx.execute({
          sql: `INSERT INTO generated_audio_assets
                (id, user_id, voice_profile_id, message_id, provider, provider_voice_id,
                 model_id, language, request_hash, text,
                 audio_url, audio_object_key, audio_format, render_fingerprint, render_revision, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))
                ON CONFLICT(request_hash) DO UPDATE SET created_at = excluded.created_at,
                  render_fingerprint = excluded.render_fingerprint, render_revision = excluded.render_revision`,
          args: [
            crypto.randomUUID(),
            target.ownerUserId,
            target.voiceProfileId,
            existingMessageId,
            generated.provider,
            generated.providerVoiceId,
            generated.modelId,
            language,
            cacheKey,
            synthesisText,
            audioUrl,
            audioObjectKey,
            generated.outputFormat,
            stamp.fingerprint,
            stamp.revision,
          ],
        });
        await claimKeyFromDeletionQueue(tx);
        // 밀려난 옛 오브젝트는 **삭제 큐에만** 넣는다 — 게시와 같은 트랜잭션이라 롤백되면 예약도 없다.
        // ⚠ 여기서 R2 를 바로 지우지 말 것(Codex #840). 같은 목소리의 두 프리셋이 우연히 같은 문장이면
        //   한 오브젝트를 **나눠 쓴다**(결정론적 키) — 한 자리를 교체하며 지우면 아직 교체되지 않은 다른
        //   자리가 없는 음원을 가리킨다. 실제로 지울지는 드레인이 `messages.audio_url` 참조를 보고 정한다
        //   (`drainExternalDeletions` — 아직 참조가 있으면 예약만 내리고, 나머지 자리가 교체될 때 다시 들어온다).
        const replacedAudioUrl = String(row.audio_url ?? '');
        const replacedKey = replacedAudioUrl.startsWith('r2://') ? replacedAudioUrl.slice('r2://'.length) : '';
        if (replacedKey && replacedKey !== audioObjectKey) {
          await enqueueExternalDeletion(tx, 'r2_object', replacedKey);
        }
        return {
          inserted: false as const,
          messageId: existingMessageId,
          text: displayText,
          audioUrl,
        };
      }

      return {
        inserted: false as const,
        messageId: String(row.id),
        text: String(row.text ?? displayText),
        audioUrl: String(row.audio_url ?? ''),
      };
    }

    await tx.execute({
      sql: `INSERT OR IGNORE INTO generated_audio_assets
            (id, user_id, voice_profile_id, message_id, provider, provider_voice_id,
             model_id, language, request_hash, text,
             audio_url, audio_object_key, audio_format, render_fingerprint, render_revision, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))`,
      args: [
        crypto.randomUUID(),
        target.ownerUserId,
        target.voiceProfileId,
        messageId,
        generated.provider,
        generated.providerVoiceId,
        generated.modelId,
        language,
        cacheKey,
        synthesisText,
        audioUrl,
        audioObjectKey,
        generated.outputFormat,
        stamp.fingerprint,
        stamp.revision,
      ],
    });
    await claimKeyFromDeletionQueue(tx);
    return { inserted: true as const, messageId, text: displayText, audioUrl };
    });
  let publication: Awaited<ReturnType<typeof publish>>;
  try {
    publication = await publish();
  } catch (error) {
    await discardStagedAudio();
    throw error;
  }

  if ('superseded' in publication) {
    // 내가 만든 오브젝트만 치운다 — 새 렌더가 이미 앉혀 둔 음원은 **절대 건드리지 않는다.**
    // 두 회차의 키가 우연히 같으면(같은 보이스·같은 문구) 그 오브젝트는 이제 **이긴 쪽의
    // 것**이라 지우면 안 된다.
    if (publication.publishedAudioUrl !== audioUrl) await discardStagedAudio();
    throw new PrerenderSupersededError();
  }
  // ⚠ **교체 회차에서는 여기 걸리면 안 된다.** 이 가드는 "이미 다른 렌더가 이겼으니 내가
  // 만든 오브젝트는 쓰레기다" 를 뜻한다. 교체는 방금 만든 audioUrl 을 그대로 게시하므로
  // 두 값이 같아 통과한다 — `publication.audioUrl` 을 옛 값으로 돌려주도록 바꾸면
  // **방금 심은 음원을 지워** 알람이 빈 URL 을 물게 되니 주의.
  if (!publication.inserted && publication.audioUrl !== audioUrl) {
    await discardStagedAudio();
  }

  return {
    message_id: publication.messageId,
    voice_profile_id: target.voiceProfileId,
    voice_name: target.voiceName,
    category: target.category,
    language,
    variant: target.variantIndex,
    text: publication.text,
  };
}
