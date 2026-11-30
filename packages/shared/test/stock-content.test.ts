import { describe, expect, it } from 'vitest';
import {
  CHEER_CONTENT_IDS,
  STOCK_CONTENT_BASELINE_SET_IDS,
  STOCK_CONTENT_LANGUAGES,
  STOCK_CONTENT_SETS,
  stockContentInfo,
  stockContentSet,
  stockThemeForCategory,
} from '../src/index.js';

/**
 * 응원·기상 인사·사주 운세 원본(`stock-content.json`)의 계약 — 스펙 `docs/spec/voice-and-message.md` §5-4.
 */
describe('stock-content', () => {
  const newSets = STOCK_CONTENT_SETS.filter((set) => !set.baseline);

  it('ID 는 묶음을 통틀어 겹치지 않고, 카테고리도 묶음마다 하나다', () => {
    const ids = STOCK_CONTENT_SETS.flatMap((set) => [set.id, ...set.items.map((item) => item.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    const categories = STOCK_CONTENT_SETS.map((set) => set.category);
    expect(new Set(categories).size).toBe(categories.length);
  });

  it('항목 ID 는 묶음 ID 에 두 자리 순번을 붙인 것이다 — 자리(variant)와 순번이 맞물린다', () => {
    for (const set of STOCK_CONTENT_SETS) {
      set.items.forEach((item, index) => {
        expect(item.id).toBe(`${set.id}_${String(index + 1).padStart(2, '0')}`);
      });
    }
  });

  // 2026-11-30 오너가 GPT 초안을 몇 차례 고쳐 확정한 한국어 문장이다(지시서 12.2 초안을 대신한다). 공개한 뒤에는 고치지
  // 않고 새 묶음을 만든다 — 그전까지는 이 표와 JSON 을 함께 고친다.
  it('오너가 확정한 한국어 문장 그대로다', () => {
    expect(stockContentSet('cheer_v2')!.items.map((item) => item.texts.ko)).toEqual([
      '오늘은 많이 웃었으면 좋겠어요! 별것 아닌 얘기에도 웃음이 터지고, 나중에 생각나서 혼자 또 웃고요.',
      '요즘 자주 듣는 노래 있어요? 시간 날 때 한번 틀어 봐요. 흥얼거리면서 듣다 보면 기분도 좀 풀릴 거예요!',
      '어제 좀 아쉬운 일이 있었어도 오늘은 또 모르잖아요. 뜻밖에 잘 풀릴 수도 있으니까, 다시 한번 해 봐요!',
      '잘할 수 있을지 걱정돼도 너무 겁먹지는 말아요. 처음부터 다 잘할 필요는 없잖아요. 제가 응원하고 있을게요!',
      '혹시 실수한 게 있어도 너무 오래 속상해하지 말아요. 누구나 그럴 때 있잖아요! 고칠 수 있는 것부터 고치면 돼요.',
      '남들보다 조금 늦는다고 너무 조급해하지 말아요. 익숙해지는 데 걸리는 시간은 사람마다 다르잖아요!',
      '오늘은 마음 졸일 일 없이 편안하게 보냈으면 좋겠어요. 신경 쓰이던 일도 별일 없이 잘 지나가면 좋겠고요.',
      '지쳤으면 잠깐 쉬어 가요. 꼭 다 끝내고 나서 쉬어야 하는 건 아니잖아요. 어깨에 힘 좀 빼고 편하게 있어 봐요.',
      '오늘은 뭐 하나 고를 때 마음에 드는 걸로 골라 봐요. 다른 사람들이 다 좋다고 해도 꼭 따라갈 필요는 없어요. 취향은 다 다르니까요.',
      '미뤄 둔 일 중에 금방 할 수 있는 거 하나 있어요? 오늘은 그것부터 한번 끝내 봐요. 끝내 놓고 나면 은근히 뿌듯할 거예요!',
      '오늘은 기운이 좀 안 나요? 속상한 일이 있었다면 편한 사람한테 얘기해 봐요. 누가 들어 주기만 해도 좀 낫잖아요.',
      '누가 부탁해도 지금 여유가 없으면 어렵다고 말해도 돼요. 도와주고 싶다고 다 할 수 있는 건 아니잖아요. 너무 미안해하지는 말아요.',
      '칭찬 한마디 들으면 나중에 생각나서 또 기분 좋잖아요. 오늘은 그런 얘기 들을 일이 생기면 좋겠네요!',
      '밤에 누웠을 때 오늘 꽤 괜찮았네 싶으면 좋겠어요. 대단한 일을 한 날이 아니어도, 하루 무사히 보냈으면 스스로한테 수고했다고 한마디 해 줘요!',
    ]);
    expect(stockContentSet('wake_v1')!.items.map((item) => item.texts.ko)).toEqual([
      '좋은 아침이에요! 잘 잤어요? 벌써 일어날 시간이네요. 아직 졸리겠지만, 눈 뜨고 천천히 일어나 볼까요?',
      '조금만 더 자고 싶죠? 우선 눈부터 뜨고 기지개 한번 쭉 켜 봐요. 이불 걷고 천천히 몸을 일으켜요. 오늘도 잘 보내 봐요!',
      '아침이에요! 오늘 기대되는 일 있어요? 딱히 없어도 좋아요. 보고 싶었던 영상 하나 볼 생각이라도 하면서 일어나요. 그런 작은 재미도 있어야죠!',
    ]);
  });

  it('사주 운세 묶음은 십신 열 가지 × 두 문장이고, 운세 테마로 나온다(옛 운세 `fortune` 과 따로)', () => {
    const set = stockContentSet('fortune_v2')!;
    expect(set.theme).toBe('fortune');
    expect(set.category).toBe('fortune_v2');
    expect(set.legacy).toBe(false);
    expect(set.baseline).toBe(false);
    // 앱의 `SajuFortune.VARIANT_COUNT`(안드로이드)·`SajuFortune.variantCount`(iOS)와 같아야 한다 — 자리 번호가 곧 십신이다.
    expect(set.items).toHaveLength(20);
    expect(set.items.every((item) => !!item.clone_seed)).toBe(true);
    expect(stockThemeForCategory('fortune_v2')).toBe('fortune');
    expect(stockContentInfo('fortune_v2', 19)).toEqual({
      contentId: 'fortune_v2_20',
      setId: 'fortune_v2',
      theme: 'fortune',
      selectable: true,
    });
    expect(stockContentInfo('fortune', 0)).toBeNull();
    expect(set.items[0]!.texts.ko.startsWith('오늘은 친한 사람하고')).toBe(true);
  });

  it('새 날씨·새 약은 옛 묶음과 자리가 같은 기본 목소리 전용 묶음이다(옛 앱은 옛 날씨·약을 계속 쓴다)', () => {
    const weather = stockContentSet('weather_v2')!;
    expect([weather.theme, weather.category, weather.legacy, weather.baseline]).toEqual(['weather', 'weather_v2', false, false]);
    // 자리 0..8 = 맑음 비 눈 미세먼지 흐림 안개 더위 추위 + 마지막 '못 불러왔을 때' — 옛 날씨(서버 `STOCK_CLIP_PRESETS`)와 같은 축.
    expect(weather.items).toHaveLength(9);
    const medication = stockContentSet('medication_v2')!;
    expect([medication.theme, medication.category, medication.legacy, medication.baseline]).toEqual([
      'medication',
      'medication_v2',
      false,
      false,
    ]);
    expect(medication.items).toHaveLength(2);
    // 기본 목소리 전용 — 클론은 기본 세트(시드)로 자기 날씨·약을 만든다. 시드가 있으면 클론 보충 묶음이 된다.
    expect([...weather.items, ...medication.items].some((item) => item.clone_seed)).toBe(false);
    expect(stockThemeForCategory('weather_v2')).toBe('weather');
    expect(stockThemeForCategory('medication_v2')).toBe('medication');
    // 약은 까먹었는지 묻지 않고 챙겨 먹으라고 한다(2026-11-30 오너).
    for (const item of medication.items) expect(item.texts.ko, item.id).not.toMatch(/먹었어요\?|깜빡했/);
  });

  it('사주 운세는 아침을 단정하지 않고, 장담하지 않는다(알람은 아무 때나 울린다 · 재미로 보는 운세)', () => {
    const banned: Record<string, RegExp> = {
      ko: /좋은 아침|잘 잤|일어나요|할 거예요|\d/,
      en: /\b(?:good morning|morning|wake up)\b|\bwill (?:definitely|surely)\b|\d/i,
      ja: /おはよう|朝|起きて|\d/,
    };
    for (const item of stockContentSet('fortune_v2')!.items) {
      for (const lang of STOCK_CONTENT_LANGUAGES) {
        expect(item.texts[lang], `${item.id}/${lang}`).not.toMatch(banned[lang]!);
      }
    }
  });

  // ⚠ 옛 응원은 이미 게시된 클립의 문장이다 — 한 글자라도 바뀌면 캐시 키가 갈라져 게시 스크립트가 다시 굽는다.
  it('옛 응원 3개는 게시된 그 문장 그대로다(옛 알람 참조용)', () => {
    const legacy = stockContentSet('cheer_v1')!;
    expect(legacy.legacy).toBe(true);
    expect(legacy.baseline).toBe(true);
    expect(legacy.category).toBe('cheer');
    expect(legacy.items.map((item) => item.texts.ko[0] + item.texts.ko.length)).toEqual(['해106', '이100', '힘92']);
    expect(legacy.items[2]!.texts.en).toBe(
      "When things get hard, you don't have to pretend you're okay. Talking it through with someone you trust can make things feel lighter than you expect. So please don't try to carry everything on your own.",
    );
    expect(legacy.items[0]!.texts.ja.startsWith('やることが多いと、')).toBe(true);
  });

  it('공개 표식 없이 살아 있는 묶음은 옛 응원뿐이다', () => {
    expect([...STOCK_CONTENT_BASELINE_SET_IDS]).toEqual(['cheer_v1']);
  });

  it('새 묶음은 세 언어가 다 있고 앞뒤 공백이 없다', () => {
    for (const set of newSets) {
      for (const item of set.items) {
        for (const lang of STOCK_CONTENT_LANGUAGES) {
          const text = item.texts[lang];
          expect(text.trim(), `${item.id}/${lang}`).toBe(text);
          expect(text.length, `${item.id}/${lang}`).toBeGreaterThan(0);
        }
      }
    }
  });

  // 오너가 사용자 문구의 줄표를 AI 티로 본다. 합성되면 쉼으로 읽혀 리듬도 흔들린다.
  it('새 묶음에는 줄표가 없다', () => {
    for (const set of newSets) {
      for (const item of set.items) {
        for (const lang of STOCK_CONTENT_LANGUAGES) {
          expect(item.texts[lang], `${item.id}/${lang}`).not.toMatch(/[—–]/);
        }
      }
    }
  });

  // 날짜·요일·운세·건강 효과·돈·수익을 약속하지 않는다(지시서 12.2). 매일 아무 날에나 울려도 맞는 말이어야 한다.
  // 응원·기상 인사에만 건다 — 운세(`fortune_v2`)는 운세가, 날씨(`weather_v2`)는 날씨가, 약(`medication_v2`)은 건강 당부가 곧
  // 내용이다(그 묶음들은 아래 따로 본다). '기운이' 의 '운이' 는 운이 아니다.
  it('응원·기상 인사 새 묶음은 날짜·운세·건강 효과·수익을 말하지 않는다', () => {
    const banned: Record<string, RegExp> = {
      ko: /운세|행운|(?<!기)운이|건강|돈|수익|부자|로또|[월화수목금토일]요일|주말|날씨|\d/,
      en: /\b(?:luck|lucky|fortune|health|healthy|money|rich|profit|lottery|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|weather)\b|\d/i,
      ja: /運|健康|お金|儲|宝くじ|曜日|週末|天気|\d/,
    };
    for (const set of newSets.filter((s) => s.theme === 'cheer' || s.theme === 'wake')) {
      for (const item of set.items) {
        for (const lang of STOCK_CONTENT_LANGUAGES) {
          expect(item.texts[lang], `${item.id}/${lang}`).not.toMatch(banned[lang]!);
        }
      }
    }
  });

  it('응원 새 묶음은 클론 시드를 갖고, 기상 인사는 갖지 않는다(기본 목소리 전용)', () => {
    expect(stockContentSet('cheer_v2')!.items.every((item) => !!item.clone_seed)).toBe(true);
    expect(stockContentSet('wake_v1')!.items.some((item) => item.clone_seed)).toBe(false);
  });

  it('(카테고리, 자리) → 표지', () => {
    expect(stockContentInfo('cheer', 0)).toEqual({
      contentId: 'cheer_v1_01',
      setId: 'cheer_v1',
      theme: 'cheer',
      selectable: false,
    });
    expect(stockContentInfo('cheer_v2', 13)).toEqual({
      contentId: 'cheer_v2_14',
      setId: 'cheer_v2',
      theme: 'cheer',
      selectable: true,
    });
    expect(stockContentInfo('wake', 2)?.contentId).toBe('wake_v1_03');
    expect(stockContentInfo('cheer_v2', 14)).toBeNull();
    expect(stockContentInfo('weather', 0)).toBeNull();
    expect(stockThemeForCategory('cheer_v2')).toBe('cheer');
    expect(stockThemeForCategory('weather')).toBe('weather');
  });

  it('응원 ID 목록에는 옛 응원도 든다(옛 알람의 고정 문구 검증)', () => {
    expect(CHEER_CONTENT_IDS.has('cheer_v1_02')).toBe(true);
    expect(CHEER_CONTENT_IDS.has('cheer_v2_14')).toBe(true);
    expect(CHEER_CONTENT_IDS.has('wake_v1_01')).toBe(false);
    expect(CHEER_CONTENT_IDS.size).toBe(17);
  });
});
