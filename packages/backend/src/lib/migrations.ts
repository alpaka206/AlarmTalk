import type { Client } from '@libsql/client/web';

export interface Migration {
  id: number;
  name: string;
  statements: string[];
  /**
   * 한 트랜잭션으로 묶어 실행한다. **부분 적용이 곧 데이터 손실인** 마이그레이션에 붙인다
   * (테이블 재작성: 임시 테이블에 복사 → 원본 DROP → RENAME).
   *
   * 기본 실행기는 문장을 하나씩 autocommit 하고 `_migrations` 는 전부 성공한 뒤에야
   * 기록한다. 그래서 원본 DROP 과 RENAME 사이에서 끊기면, 재시도가 데이터를 들고 있는
   * 임시 테이블을 지우고 원본도 없어 복구가 불가능해진다.
   *
   * atomic 이면 실패 시 통째로 롤백되므로 재시도가 항상 처음 상태에서 다시 돈다.
   * 대신 idempotent DDL 에러 관용을 적용하지 않는다 — 부분 적용 상태가 없으므로
   * "이미 적용됨" 을 삼킬 이유가 없고, 삼키면 롤백 보장이 깨진다.
   *
   * **`_migrations` 기록도 같은 트랜잭션에 넣는다**(2026-10-16, 코덱스 #902). 따로 적으면 문장은 커밋됐는데 응답이나
   * 기록이 실패한 경우 다음 배포가 같은 문장을 **한 번 더** 돌린다 — 다시 돌면 결과가 달라지는 데이터 변경
   * (`token_epoch + 1` 같은 누적)에는 그게 곧 잘못된 데이터다. 그런 마이그레이션에도 atomic 을 붙인다.
   */
  atomic?: boolean;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

// 2026-07-19 확정 스톡 클립 대사(마이그레이션 #70 전용 '동결 사본').
// stock-clips.ts 의 STOCK_CLIP_PRESETS 를 import 하지 않는다 — 마이그레이션은 적용 후
// 불변이어야 하는데, 살아있는 상수를 참조하면 이후 문구가 또 바뀔 때 이 마이그레이션의
// 동작까지 소급 변경되기 때문. 문구가 다시 바뀌면 그때의 동결 사본으로 새 마이그레이션을 만든다.
const STOCK_PRESET_SYNTHESIS_TEXTS_2026_07_19: readonly string[] = [
  // ko — weather 9 · medication 2 · greeting 1
  '[brightly] 오늘은 날씨가 맑대요. 나갈 때 하늘 한 번 올려다보는 거 어떨까요? 생각보다 기분이 좋아질 거예요.',
  '[gently] 오늘은 비가 올 수도 있대요. 나갈 때 우산 챙겨 가고, 길이 미끄러울 수 있으니까 발밑도 조심해요.',
  '[gently] 오늘은 눈이 올 수도 있대요. 옷 따뜻하게 입고, 길 미끄러울 수 있으니까 평소보다 조금만 천천히 걸어요.',
  '[warmly] 오늘은 미세먼지가 심하대요. 나갈 때 마스크 꼭 챙기고요. 바깥 공기는 좀 답답하더라도, 기분 좋은 하루 보냈으면 좋겠어요.',
  '[reassuringly] 오늘은 하늘이 흐리대요. 비가 올 수도 있으니 작은 우산 하나 챙기세요. 흐린 날씨에 너무 처지지 말고, 오늘도 기분 좋게 다녀와요.',
  '[calmly] 오늘은 안개가 짙게 낀대요. 앞이 잘 안 보일 수 있으니까, 서두르지 말고 천천히 가요. 오늘은 안전이 제일이에요.',
  '[caring] 오늘은 햇볕도 강하고 꽤 덥대요. 물 자주 마시고, 한낮에는 너무 무리하지 말아요.',
  '[warmly] 오늘은 많이 춥대요. 외투 따뜻하게 챙겨 입고 나가요. 감기 걸리면 속상하니까요.',
  '[lightly] 인터넷이 안 돼서 오늘 날씨는 미리 못 봤어요. 나가기 전에 창밖 한 번 살펴봐요. 그래도 오늘 하루, 잘 다녀와요.',
  '[warmly] 약 먹을 시간이에요. 잊어버리기 전에, 물 한 잔이랑 같이 지금 챙겨 먹어요.',
  '[gently] 밥은 챙겨 먹었어요? 이제 약 먹을 시간이에요. 바빠도 약부터 먹고, 하던 일은 그다음에 해요.',
  '[brightly] 안녕하세요! 만나서 정말 반가워요. [warmly] 앞으로 매일 아침, 제 목소리로 기분 좋게 깨워 드릴게요. 우리 잘 지내봐요!',
  // en
  "[brightly] They say it's going to be a beautiful clear day. How about looking up at the sky on your way out? It'll lift your mood more than you'd expect.",
  '[gently] It might rain today. Take an umbrella with you, and watch your step — the ground could be slippery.',
  '[gently] It might snow today. Dress warm, and walk a little slower than usual — the streets could be slippery.',
  "[warmly] The air quality isn't great today. Don't forget your mask on the way out. It might feel a little stuffy, but I hope you have a lovely day anyway.",
  "[reassuringly] It looks pretty cloudy today. Tuck a small umbrella in your bag, just in case. Don't let the gray skies get you down — have a good one.",
  "[calmly] They say it's quite foggy this morning. Take it slow and watch where you're going. No need to rush — safety first today.",
  "[caring] It's going to be a hot one today, with strong sun. Drink plenty of water, and don't push yourself too hard around midday.",
  "[warmly] It's really cold out today. Bundle up in a warm coat before you head out — I'd hate for you to catch a cold.",
  "[lightly] I couldn't check today's weather — no internet this morning. Take a peek out the window before you leave. Have a great day out there.",
  "[warmly] It's time for your medicine. Take it now with a glass of water, before it slips your mind.",
  "[gently] Have you eaten? It's time for your medicine. Even if you're busy, take it first — everything else can wait a moment.",
  "[brightly] Hi there! It's so nice to meet you. [warmly] From now on, I'll be waking you up every morning with my voice. We're going to get along just fine!",
  // ja
  '[brightly] 今日はよく晴れるそうですよ。出かけるとき、空をちょっと見上げてみませんか?思ったより気分が明るくなりますよ。',
  '[gently] 今日は雨が降るかもしれないそうです。傘を持って出かけてくださいね。道がすべりやすいかもしれないので、足元にも気をつけて。',
  '[gently] 今日は雪が降るかもしれません。あたたかくして、道がすべりやすいかもしれないから、いつもより少しゆっくり歩いてくださいね。',
  '[warmly] 今日は空気があまりよくないみたいです。出かけるときはマスクを忘れずに。ちょっと息苦しくても、気分のいい一日になりますように。',
  '[reassuringly] 今日は曇りみたいですよ。雨が降るかもしれないから、小さい傘をひとつ持っていってくださいね。曇り空に気分まで沈まないで、今日も元気にいってらっしゃい。',
  '[calmly] 今日は霧が濃いそうです。急がずに、周りをよく見ながらゆっくり歩いてくださいね。今日は安全がいちばんですよ。',
  '[caring] 今日は日差しも強くて、かなり暑くなるそうです。水分をこまめにとって、昼間は無理しすぎないでくださいね。',
  '[warmly] 今日はとても寒いそうですよ。あたたかいコートを着て出かけてくださいね。風邪をひいたら大変ですから。',
  '[lightly] インターネットがつながらなくて、今日の天気は確認できませんでした。出かける前に、窓の外をちょっと見てみてくださいね。今日もいい一日を。',
  '[warmly] お薬の時間ですよ。忘れないうちに、お水と一緒に今飲んでくださいね。',
  '[gently] ごはんはちゃんと食べましたか?お薬の時間ですよ。忙しくても、まずお薬を飲んでから、続きをしましょうね。',
  '[brightly] こんにちは!お会いできてうれしいです。[warmly] これから毎朝、私の声で気持ちよく起こしますね。よろしくお願いします!',
];

/**
 * 2026-09-02 확정 리터럴 — 위 36종에 **운세 5 · 사랑 3** 을 더한 것이다.
 *
 * 왜 더했나: 운세·사랑을 기본(시스템) 목소리에도 열어 **유료/무료의 문구 목록 차이를
 * 없앴다**(`docs/spec/voice-and-message.md`). 그전에는 기본 목소리에 그 두 카테고리의
 * 클립이 없어서 목록에서 아예 감췄다.
 *
 * ⚠ 이 사본은 **그때의** 문구다. 그 뒤 2026-09-02 에 세 언어 대사를 전부 새로 썼고,
 * #110 이 시스템 프리셋을 통째로 지운다 — 이 목록과 현재 문구는 더 이상 같지 않다.
 *
 * 앞의 36종은 **글자 하나 바뀌지 않았다.** 그래서 아래 무효화는 dev/prod 에서 0행 no-op 다 —
 * 승인된 실오디오를 지우지 않는다. 새 8종은 아직 시딩된 적이 없어 지울 것도 없다.
 */
const STOCK_PRESET_SYNTHESIS_TEXTS_2026_09_02 = [
  ...STOCK_PRESET_SYNTHESIS_TEXTS_2026_07_19,
  // 운세(fortune) — CLONE_FORTUNE_THEMES 순서(luck/caution/wealth/health/relationship).
  '[brightly] 오늘은 운이 좋은 날이래요. [cheerfully] 기대해도 좋겠는데요? [warmly] 좋은 일 있으면 저한테도 얘기해 주세요.',
  '[matter-of-fact] 오늘은 작은 실수만 조심하면 괜찮은 날이래요. [measured, deliberate] 서두르지 말고 하나씩 하면 다 잘될 거예요. [warmly] 천천히 가요.',
  '[playfully] 오늘은 재물운이 살짝 따른대요. [lightly] 뜻밖의 좋은 소식이 있을지도 모르고요. [matter-of-fact] 재미로 듣는 거예요, 너무 믿진 말고요.',
  '[caring] 오늘은 몸을 잘 챙기면 좋은 날이래요. [firmly] 무리하지 말고, 피곤하면 잠깐이라도 쉬어요. [warmly] 건강이 먼저예요.',
  '[brightly] 오늘은 사람들과 기분 좋은 일이 있을 수 있대요. [warmly] 먼저 다정하게 건네 보세요. [cheerfully] 돌아오는 게 더 클지도 몰라요.',
  // 사랑(love) — 응원·다정함까지만. 기본 목소리는 연인이 아니다.
  '[warmly] 오늘도 곁에서 응원하고 있어요. [encouraging] 어떤 하루가 되든, 잘 해낼 거예요. [cheerfully] 힘내요!',
  '[warmly] 좋은 아침이에요. 오늘도 잘 지내고 있죠? [caring] 밥 거르지 말고 꼭 챙겨 드세요. [cheerfully] 그거면 하루가 달라져요.',
  '[caring] 힘든 일이 있으면 혼자 담아 두지 말아요. [warmly] 기댈 곳은 늘 있어요. [encouraging] 오늘도 제가 응원할게요.',
];

const STALE_STOCK_PRESET_SUBQUERY_2026_09_02 = `SELECT m.id FROM messages m
  WHERE COALESCE(m.is_preset, 0) = 1
    AND m.voice_profile_id IN (
      SELECT id FROM voice_profiles WHERE COALESCE(is_system, 0) = 1
    )
    AND COALESCE(m.synthesis_text, m.text, '') NOT IN (
      ${STOCK_PRESET_SYNTHESIS_TEXTS_2026_09_02.map(sqlLiteral).join(',\n      ')}
    )`;

// 시스템 보이스 preset 중 확정 리터럴(위 36종)과 문구가 다른 '낡은' 행의 id 집합.
// 2026-07-19 시딩으로 이미 최신 문구가 들어간 DB(dev/prod)에서는 정확히 0행 = no-op.
const STALE_STOCK_PRESET_SUBQUERY_2026_07_19 = `SELECT m.id FROM messages m
  WHERE COALESCE(m.is_preset, 0) = 1
    AND m.voice_profile_id IN (
      SELECT id FROM voice_profiles WHERE COALESCE(is_system, 0) = 1
    )
    AND COALESCE(m.synthesis_text, m.text, '') NOT IN (
      ${STOCK_PRESET_SYNTHESIS_TEXTS_2026_07_19.map(sqlLiteral).join(',\n      ')}
    )`;

/**
 * **문구 지문은 무효화 마이그레이션의 `name` 안에 산다.**
 *
 * ⚠ `findMissingStockTargets` 는 (voice|category|language|variant) **존재 여부만** 본다.
 * 옛 행을 지우지 않으면 재시드해도 **옛 문구가 그대로 남고**, 코드와 실제 울리는 소리가
 * 갈라진 채 아무 데서도 드러나지 않는다.
 *
 * 그래서 지문을 **별도 상수로 두지 않는다.** 별도 상수는 문구를 고친 사람이 그 값만 새로
 * 계산해 넣으면 테스트가 초록이 되어, 무효화 없이 넘어갈 수 있다(2026-09-03 리뷰 지적 —
 * 실제로 그 우회가 통과했다).
 *
 * 지금은 **마이그레이션 이름 끝에 지문을 박는다**: `...-script-<지문>`.
 * 적용된 마이그레이션의 본문·이름은 고칠 수 없으므로(원장이 id 로 기록한다), 지문을
 * 바꾸려면 **새 마이그레이션을 만드는 수밖에 없다.** 그게 곧 무효화다.
 *
 * 테스트(`test/migrations-stock-refresh.test.ts`)가 최신 무효화 마이그레이션 이름에서
 * 지문을 뽑아 현재 문구와 대조한다.
 *
 * 무효화가 꼭 '옛 행 지우기·은퇴' 일 필요는 없다. 화면 문구가 그대로이고 소리만 바뀌는 회차(#124 —
 * eleven_v4_turbo 전환)는 행을 두고 **같은 message_id 에 소리만 갈아 끼운다**(`publish:stock` 의 교체 갈래가
 * 원장 `request_hash` 로 낡은 행을 찾는다). 그 회차의 마이그레이션도 이름에 지문을 박는다.
 */
export const STOCK_FINGERPRINT_IN_NAME = /-([0-9a-f]{16})$/;

/** 스톡 문구를 무효화하는 마이그레이션의 이름 규칙. 테스트가 '최신' 을 이걸로 찾는다. */
export const STOCK_INVALIDATION_NAME = /^(refresh|replace)-stock-clips/;

/**
 * **시스템(스톡) 보이스의 프리셋 행 전부.** 문구를 가리지 않는다.
 *
 * #70·#109 의 "확정 문구와 다른 것만" 서브쿼리와 다르다 — 대사를 통째로 새로 썼을 때는
 * 전부가 대상이라, 텍스트 목록을 동결해 두는 것이 오히려 헷갈린다. 클론(사용자 등록)
 * 클립은 `is_system = 0` 이라 여기 걸리지 않는다.
 */
const SYSTEM_STOCK_PRESET_SUBQUERY = `SELECT m.id FROM messages m
  WHERE COALESCE(m.is_preset, 0) = 1
    AND m.voice_profile_id IN (
      SELECT id FROM voice_profiles WHERE COALESCE(is_system, 0) = 1
    )`;

// 등록(클론) 보이스 프리셋을 통째로 고르는 짝 서브쿼리가 여기 있었는데 지웠다
// (2026-09-03). 마이그레이션이 남의 클론을 대신 다시 굽지 않기로 했기 때문이다 —
// 이유는 #110 의 ③ 자리에 적어 두었다. 다시 필요해지면 그 주석부터 읽을 것.

export const migrations: Migration[] = [
  {
    id: 1,
    name: 'initial-schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        google_id TEXT UNIQUE NOT NULL,
        email TEXT NOT NULL,
        name TEXT,
        picture TEXT,
        plan TEXT DEFAULT 'free' CHECK(plan IN ('free','plus','family')),
        daily_tts_count INTEGER DEFAULT 0,
        daily_tts_reset_at TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS voice_profiles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        elevenlabs_voice_id TEXT,
        avatar_url TEXT,
        status TEXT DEFAULT 'processing' CHECK(status IN ('processing','ready','failed')),
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        voice_profile_id TEXT NOT NULL REFERENCES voice_profiles(id),
        text TEXT NOT NULL,
        audio_url TEXT,
        category TEXT DEFAULT 'custom',
        is_preset INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS alarms (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        target_user_id TEXT,
        message_id TEXT NOT NULL REFERENCES messages(id),
        time TEXT NOT NULL,
        repeat_days TEXT DEFAULT '[]',
        is_active INTEGER DEFAULT 1,
        snooze_minutes INTEGER DEFAULT 5,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS message_library (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        message_id TEXT NOT NULL REFERENCES messages(id),
        is_favorite INTEGER DEFAULT 0,
        received_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS friendships (
        id TEXT PRIMARY KEY,
        user_a TEXT NOT NULL,
        user_b TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending','accepted','blocked')),
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS gifts (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        message_id TEXT NOT NULL REFERENCES messages(id),
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
        note TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS dub_jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_message_id TEXT,
        source_language TEXT NOT NULL,
        target_language TEXT NOT NULL,
        status TEXT DEFAULT 'uploading' CHECK(status IN ('uploading','processing','ready','failed')),
        result_message_id TEXT,
        progress INTEGER DEFAULT 0,
        error_message TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      // Indexes
      'CREATE INDEX IF NOT EXISTS idx_voice_profiles_user ON voice_profiles(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_messages_voice ON messages(voice_profile_id)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_user ON alarms(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_target ON alarms(target_user_id)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_message ON alarms(message_id)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_active ON alarms(is_active)',
      'CREATE INDEX IF NOT EXISTS idx_library_user ON message_library(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_library_message ON message_library(message_id)',
      'CREATE INDEX IF NOT EXISTS idx_friendships_user_a ON friendships(user_a)',
      'CREATE INDEX IF NOT EXISTS idx_friendships_user_b ON friendships(user_b)',
      'CREATE INDEX IF NOT EXISTS idx_friendships_status ON friendships(status)',
      'CREATE INDEX IF NOT EXISTS idx_gifts_sender ON gifts(sender_id)',
      'CREATE INDEX IF NOT EXISTS idx_gifts_recipient ON gifts(recipient_id)',
      'CREATE INDEX IF NOT EXISTS idx_gifts_status ON gifts(status)',
      'CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)',
      'CREATE INDEX IF NOT EXISTS idx_dub_jobs_user ON dub_jobs(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_dub_jobs_status ON dub_jobs(status)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id)',
    ],
  },
  {
    id: 2,
    name: 'email-password-auth',
    statements: [
      // 기존 스키마는 google_id NOT NULL — 이메일/비밀번호 사용자를 위해 nullable 로 재정의.
      // SQLite 의 ALTER TABLE 한계로 users 테이블 재생성 패턴 사용.
      `CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        google_id TEXT UNIQUE,
        email TEXT NOT NULL,
        password_hash TEXT,
        name TEXT,
        picture TEXT,
        plan TEXT DEFAULT 'free' CHECK(plan IN ('free','plus','family')),
        daily_tts_count INTEGER DEFAULT 0,
        daily_tts_reset_at TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO users_new (id, google_id, email, name, picture, plan,
        daily_tts_count, daily_tts_reset_at, created_at, updated_at)
        SELECT id, google_id, email, name, picture, plan,
        daily_tts_count, daily_tts_reset_at, created_at, updated_at FROM users`,
      'DROP TABLE users',
      'ALTER TABLE users_new RENAME TO users',
      'CREATE UNIQUE INDEX idx_users_email_unique ON users(email)',
      'CREATE INDEX idx_users_email ON users(email)',
      'CREATE UNIQUE INDEX idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL',
    ],
  },
  {
    id: 3,
    name: 'voice-uploads',
    statements: [
      `CREATE TABLE IF NOT EXISTS voice_uploads (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        object_key TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        duration_ms INTEGER,
        original_name TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      'CREATE INDEX IF NOT EXISTS idx_voice_uploads_user ON voice_uploads(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_voice_uploads_created ON voice_uploads(created_at)',
    ],
  },
  {
    id: 4,
    name: 'voice-speakers',
    statements: [
      `CREATE TABLE IF NOT EXISTS voice_speakers (
        id TEXT PRIMARY KEY,
        upload_id TEXT NOT NULL REFERENCES voice_uploads(id),
        label TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        confidence REAL NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      'CREATE INDEX IF NOT EXISTS idx_voice_speakers_upload ON voice_speakers(upload_id)',
    ],
  },
  {
    id: 5,
    name: 'alarm-mode-voice-speaker',
    statements: [
      // mode: 'sound-only' 는 원본 오디오 재생, 'tts' 는 합성 메시지 재생 (기본)
      `ALTER TABLE alarms ADD COLUMN mode TEXT NOT NULL DEFAULT 'tts'
        CHECK(mode IN ('sound-only','tts'))`,
      // 메시지 경유 없이 알람이 특정 음성 프로필·화자 세그먼트에 직접 바인딩될 수 있음
      'ALTER TABLE alarms ADD COLUMN voice_profile_id TEXT',
      'ALTER TABLE alarms ADD COLUMN speaker_id TEXT',
      'CREATE INDEX IF NOT EXISTS idx_alarms_voice_profile ON alarms(voice_profile_id)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_speaker ON alarms(speaker_id)',
    ],
  },
  {
    id: 6,
    name: 'plans-and-subscriptions',
    statements: [
      // plan_type: 'free'=무료, 'personal'=개인 1인, 'family'=가족 최대 5인
      `CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        key TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        plan_type TEXT NOT NULL CHECK(plan_type IN ('free','personal','family')),
        period_days INTEGER NOT NULL DEFAULT 30,
        max_members INTEGER NOT NULL DEFAULT 1,
        price_krw INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      // plan_group_id 는 #31 (가족 플랜 그룹) 에서 채움. 현재는 nullable.
      `CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        plan_id TEXT NOT NULL REFERENCES plans(id),
        plan_group_id TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','expired','cancelled')),
        starts_at TEXT NOT NULL DEFAULT (datetime('now')),
        expires_at TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_key ON plans(key)',
      'CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status)',
      'CREATE INDEX IF NOT EXISTS idx_subscriptions_expires ON subscriptions(expires_at)',
      // 기본 플랜 3개 시드 — 고정 UUID 로 재마이그레이션 시 중복 방지
      `INSERT OR IGNORE INTO plans (id, key, name, plan_type, period_days, max_members, price_krw, is_active)
        VALUES ('70000000-0000-4000-8000-000000000001', 'free', '무료', 'free', 36500, 1, 0, 1)`,
      `INSERT OR IGNORE INTO plans (id, key, name, plan_type, period_days, max_members, price_krw, is_active)
        VALUES ('70000000-0000-4000-8000-000000000002', 'personal', '개인', 'personal', 30, 1, 4900, 1)`,
      `INSERT OR IGNORE INTO plans (id, key, name, plan_type, period_days, max_members, price_krw, is_active)
        VALUES ('70000000-0000-4000-8000-000000000003', 'family', '가족', 'family', 30, 6, 9900, 1)`,
    ],
  },
  {
    id: 7,
    name: 'voucher-codes',
    statements: [
      // code: plaintext 'VA-XXXX-XXXX-XXXX' (발급자 본인에게만 노출)
      // code_hash: SHA-256(code) hex — 등록 시 lookup 용 (#29)
      `CREATE TABLE IF NOT EXISTS voucher_codes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        code_hash TEXT NOT NULL UNIQUE,
        plan_id TEXT NOT NULL REFERENCES plans(id),
        issuer_user_id TEXT NOT NULL REFERENCES users(id),
        issuer_subscription_id TEXT REFERENCES subscriptions(id),
        redeemed_by_user_id TEXT REFERENCES users(id),
        status TEXT NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','used','expired')),
        issued_at TEXT NOT NULL DEFAULT (datetime('now')),
        used_at TEXT,
        expires_at TEXT NOT NULL
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_voucher_codes_hash ON voucher_codes(code_hash)',
      'CREATE INDEX IF NOT EXISTS idx_voucher_codes_issuer ON voucher_codes(issuer_user_id)',
      'CREATE INDEX IF NOT EXISTS idx_voucher_codes_status ON voucher_codes(status)',
    ],
  },
  {
    id: 8,
    name: 'plan-groups',
    statements: [
      // 가족 플랜 그룹: 소유자 1인 + 멤버 N인 (최대 max_members = 6).
      // 1 그룹 = 1 가족 구독 (subscriptions.plan_group_id 로 역참조).
      `CREATE TABLE IF NOT EXISTS plan_groups (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL REFERENCES users(id),
        plan_id TEXT NOT NULL REFERENCES plans(id),
        max_members INTEGER NOT NULL DEFAULT 6,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      // 그룹 멤버: (plan_group_id, user_id) 조합 유일.
      // role='owner' 는 그룹당 1명만 허용 (애플리케이션 레벨에서 보장).
      `CREATE TABLE IF NOT EXISTS plan_group_members (
        id TEXT PRIMARY KEY,
        plan_group_id TEXT NOT NULL REFERENCES plan_groups(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','member')),
        joined_at TEXT DEFAULT (datetime('now'))
      )`,
      'CREATE INDEX IF NOT EXISTS idx_plan_groups_owner ON plan_groups(owner_user_id)',
      'CREATE INDEX IF NOT EXISTS idx_plan_group_members_group ON plan_group_members(plan_group_id)',
      'CREATE INDEX IF NOT EXISTS idx_plan_group_members_user ON plan_group_members(user_id)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_group_members_unique ON plan_group_members(plan_group_id, user_id)',
    ],
  },
  {
    id: 9,
    name: 'plan-group-invites',
    statements: [
      // 가족 플랜 초대권 코드 — INV-XXXX-XXXX-XXXX 형식, 10분 만료, 일회용.
      // status 전이: pending → used | revoked | expired.
      `CREATE TABLE IF NOT EXISTS plan_group_invites (
        id TEXT PRIMARY KEY,
        plan_group_id TEXT NOT NULL REFERENCES plan_groups(id),
        inviter_user_id TEXT NOT NULL REFERENCES users(id),
        code TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','used','revoked','expired')),
        created_at TEXT DEFAULT (datetime('now')),
        expires_at TEXT NOT NULL,
        used_by_user_id TEXT REFERENCES users(id),
        used_at TEXT
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_group_invites_code ON plan_group_invites(code)',
      'CREATE INDEX IF NOT EXISTS idx_plan_group_invites_group ON plan_group_invites(plan_group_id)',
      'CREATE INDEX IF NOT EXISTS idx_plan_group_invites_status ON plan_group_invites(status)',
    ],
  },
  {
    id: 10,
    name: 'user-allow-family-alarms',
    statements: [
      // 가족이 내게 알람을 추가할 수 있는지 여부 — 기본 false(0) 로 opt-in 설계
      `ALTER TABLE users ADD COLUMN allow_family_alarms INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: 14,
    name: 'push-tokens',
    statements: [
      `CREATE TABLE IF NOT EXISTS push_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        token TEXT NOT NULL,
        platform TEXT NOT NULL CHECK(platform IN ('ios','android','web')),
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      'CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_unique ON push_tokens(user_id, token)',
    ],
  },
  {
    id: 15,
    name: 'alarm-vibration-pattern',
    statements: [
      `ALTER TABLE alarms ADD COLUMN vibration_pattern TEXT NOT NULL DEFAULT 'default'
         CHECK(vibration_pattern IN ('default','strong','none'))`,
    ],
  },
  {
    id: 16,
    name: 'user-last-active',
    // SQLite ALTER TABLE ADD COLUMN requires a *constant* DEFAULT, so the
    // datetime('now') call cannot live in the column definition. We backfill
    // existing rows separately and let new inserts set the value explicitly.
    statements: [
      `ALTER TABLE users ADD COLUMN last_active_at TEXT`,
      `UPDATE users SET last_active_at = datetime('now') WHERE last_active_at IS NULL`,
    ],
  },
  {
    id: 17,
    name: 'alarm-wake-mode',
    statements: [
      `ALTER TABLE alarms ADD COLUMN wake_mode TEXT NOT NULL DEFAULT 'sound_then_voice'
         CHECK(wake_mode IN ('sound_then_voice','voice_only'))`,
      `ALTER TABLE alarms ADD COLUMN voice_profile_id TEXT DEFAULT NULL`,
    ],
  },
  {
    id: 18,
    name: 'notes-table',
    statements: [
      `CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL REFERENCES users(id),
        receiver_id TEXT NOT NULL REFERENCES users(id),
        text TEXT NOT NULL,
        audio_url TEXT,
        read_at TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_notes_receiver ON notes(receiver_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_notes_sender ON notes(sender_id, created_at DESC)`,
    ],
  },
  {
    id: 19,
    name: 'composite-indices',
    statements: [
      `CREATE INDEX IF NOT EXISTS idx_friendships_a_status ON friendships(user_a, status)`,
      `CREATE INDEX IF NOT EXISTS idx_friendships_b_status ON friendships(user_b, status)`,
      `CREATE INDEX IF NOT EXISTS idx_gifts_recipient_created ON gifts(recipient_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_gifts_sender_created ON gifts(sender_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_alarms_user_active ON alarms(user_id, is_active)`,
      `CREATE INDEX IF NOT EXISTS idx_alarms_target_active ON alarms(target_user_id, is_active)`,
    ],
  },
  {
    id: 20,
    // Cleanup orphaned `alarms_new` left behind by a half-applied earlier
    // attempt at the table-recreation migration. No-op on fresh DBs.
    name: 'alarm-raw-audio-cleanup',
    statements: ['DROP TABLE IF EXISTS alarms_new'],
  },
  {
    id: 21,
    // Add raw_audio columns directly via ALTER. Keeps `message_id` NOT NULL —
    // raw-audio alarms get a placeholder message row in alarm-mutation.
    name: 'alarm-raw-audio-columns',
    statements: [
      `ALTER TABLE alarms ADD COLUMN raw_audio_url TEXT`,
      `ALTER TABLE alarms ADD COLUMN raw_audio_duration_ms INTEGER`,
    ],
  },
  {
    id: 22,
    // Make alarms.message_id NULLABLE so the "alarm-only" play mode (just a
    // buzzer, no TTS or voice clip) can store an alarm row without inventing
    // a placeholder message. SQLite has no ALTER COLUMN DROP NOT NULL, so we
    // rebuild the table. NOTE: this version (re)introduced FK constraints
    // that conflict with the established convention of storing the JWT sub
    // (Google ID) in `user_id` instead of the users.id PK — superseded by
    // migration 23, which drops those FKs. Kept here for ledger continuity.
    name: 'alarms-message-id-nullable',
    statements: [
      `PRAGMA foreign_keys=off`,
      `DROP TABLE IF EXISTS alarms_v2`,
      `CREATE TABLE alarms_v2 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        target_user_id TEXT,
        message_id TEXT REFERENCES messages(id),
        time TEXT NOT NULL,
        repeat_days TEXT DEFAULT '[]',
        is_active INTEGER DEFAULT 1,
        snooze_minutes INTEGER DEFAULT 5,
        mode TEXT NOT NULL DEFAULT 'tts',
        voice_profile_id TEXT,
        speaker_id TEXT,
        vibration_pattern TEXT NOT NULL DEFAULT 'default',
        wake_mode TEXT NOT NULL DEFAULT 'sound_then_voice',
        raw_audio_url TEXT,
        raw_audio_duration_ms INTEGER,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO alarms_v2 (
        id, user_id, target_user_id, message_id, time, repeat_days,
        is_active, snooze_minutes, mode, voice_profile_id, speaker_id,
        vibration_pattern, wake_mode, raw_audio_url, raw_audio_duration_ms,
        created_at, updated_at
      ) SELECT
        id, user_id, target_user_id, message_id, time, repeat_days,
        is_active, snooze_minutes, mode, voice_profile_id, speaker_id,
        vibration_pattern, wake_mode, raw_audio_url, raw_audio_duration_ms,
        created_at, updated_at
      FROM alarms`,
      `DROP TABLE alarms`,
      `ALTER TABLE alarms_v2 RENAME TO alarms`,
      `PRAGMA foreign_keys=on`,
    ],
  },
  {
    id: 23,
    // Drop the FK constraints (re)added by migration 22. The codebase stores
    // the Google JWT sub in `alarms.user_id` (rather than the users.id PK)
    // to match the legacy `WHERE google_id = ?` lookup convention used
    // across other routes. With the FK enabled, every new alarm fails with
    // SQLITE_CONSTRAINT: FOREIGN KEY constraint failed because the sub
    // doesn't match any users.id. Rebuild without FKs; nullability is kept.
    name: 'alarms-drop-fks',
    statements: [
      `PRAGMA foreign_keys=off`,
      `DROP TABLE IF EXISTS alarms_v3`,
      `CREATE TABLE alarms_v3 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        target_user_id TEXT,
        message_id TEXT,
        time TEXT NOT NULL,
        repeat_days TEXT DEFAULT '[]',
        is_active INTEGER DEFAULT 1,
        snooze_minutes INTEGER DEFAULT 5,
        mode TEXT NOT NULL DEFAULT 'tts',
        voice_profile_id TEXT,
        speaker_id TEXT,
        vibration_pattern TEXT NOT NULL DEFAULT 'default',
        wake_mode TEXT NOT NULL DEFAULT 'sound_then_voice',
        raw_audio_url TEXT,
        raw_audio_duration_ms INTEGER,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO alarms_v3 (
        id, user_id, target_user_id, message_id, time, repeat_days,
        is_active, snooze_minutes, mode, voice_profile_id, speaker_id,
        vibration_pattern, wake_mode, raw_audio_url, raw_audio_duration_ms,
        created_at, updated_at
      ) SELECT
        id, user_id, target_user_id, message_id, time, repeat_days,
        is_active, snooze_minutes, mode, voice_profile_id, speaker_id,
        vibration_pattern, wake_mode, raw_audio_url, raw_audio_duration_ms,
        created_at, updated_at
      FROM alarms`,
      `DROP TABLE alarms`,
      `ALTER TABLE alarms_v3 RENAME TO alarms`,
      `PRAGMA foreign_keys=on`,
    ],
  },
  {
    id: 24,
    name: 'generated-audio-assets-cache',
    statements: [
      `CREATE TABLE IF NOT EXISTS generated_audio_assets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        voice_profile_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_voice_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        language TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        text TEXT NOT NULL,
        category TEXT DEFAULT 'custom',
        audio_url TEXT,
        audio_object_key TEXT,
        audio_format TEXT NOT NULL DEFAULT 'mp3',
        mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
        size_bytes INTEGER,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_generated_audio_assets_request ON generated_audio_assets(request_hash)',
      'CREATE INDEX IF NOT EXISTS idx_generated_audio_assets_user ON generated_audio_assets(user_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_generated_audio_assets_voice ON generated_audio_assets(voice_profile_id)',
      'CREATE INDEX IF NOT EXISTS idx_generated_audio_assets_message ON generated_audio_assets(message_id)',
    ],
  },
  {
    id: 25,
    name: 'voice-profile-sharing',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0`,
      'CREATE INDEX IF NOT EXISTS idx_voice_profiles_family_shared ON voice_profiles(user_id, status, is_shared)',
    ],
  },
  {
    id: 26,
    name: 'couple-plan-seed',
    statements: [
      `INSERT OR IGNORE INTO plans (id, key, name, plan_type, period_days, max_members, price_krw, is_active)
        VALUES ('70000000-0000-4000-8000-000000000004', 'couple', '커플', 'family', 30, 2, 7900, 1)`,
    ],
  },
  {
    // 구독 해지/플랜 변경 예약용 필드.
    // - cancel_at_period_end: 결제일까지 사용 후 자동 해지 플래그
    // - canceled_at: 즉시 해지된 경우 시각
    // - next_plan_id: 결제일 이후 자동 적용될 플랜 (변경 예약)
    id: 27,
    name: 'subscription-cancel-fields',
    statements: [
      `ALTER TABLE subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE subscriptions ADD COLUMN canceled_at TEXT`,
      `ALTER TABLE subscriptions ADD COLUMN next_plan_id TEXT REFERENCES plans(id)`,
    ],
  },
  {
    // 초대 코드 N명 사용 (가족: 코드 1장으로 5명 합류).
    // - voucher_codes.max_uses: 코드별 최대 사용 가능 인원
    // - voucher_redemptions: 어느 사용자가 언제 사용했는지의 다대일 기록.
    //   (voucher_codes.redeemed_by_user_id/used_at 은 호환성 위해 유지하되 첫 사용자 기록용으로 약화)
    id: 28,
    name: 'voucher-multi-use',
    statements: [
      `ALTER TABLE voucher_codes ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS voucher_redemptions (
        id TEXT PRIMARY KEY,
        voucher_id TEXT NOT NULL REFERENCES voucher_codes(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        redeemed_at TEXT DEFAULT (datetime('now')),
        UNIQUE (voucher_id, user_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_voucher
        ON voucher_redemptions(voucher_id)`,
      `CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_user
        ON voucher_redemptions(user_id)`,
    ],
  },
  {
    // 상대방이 내 알람을 설정할 수 있는 시간대 제한.
    // 기본은 월-금 09:00-18:30 설정 불가. allow_family_alarms 가 꺼져 있으면 전체 차단.
    id: 29,
    name: 'family-alarm-quiet-time',
    statements: [
      `ALTER TABLE users ADD COLUMN family_alarm_quiet_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]'`,
      `ALTER TABLE users ADD COLUMN family_alarm_quiet_start TEXT NOT NULL DEFAULT '09:00'`,
      `ALTER TABLE users ADD COLUMN family_alarm_quiet_end TEXT NOT NULL DEFAULT '18:30'`,
    ],
  },
  {
    // 여러 개의 설정 불가 시간 규칙. 기존 단일 필드는 첫 번째 규칙으로 유지한다.
    id: 30,
    name: 'family-alarm-quiet-windows',
    statements: [
      `ALTER TABLE users ADD COLUMN family_alarm_quiet_windows TEXT NOT NULL DEFAULT '[{"days":[1,2,3,4,5],"start":"09:00","end":"18:30"}]'`,
    ],
  },
  {
    id: 31,
    name: 'email-verification-codes',
    statements: [
      `CREATE TABLE IF NOT EXISTS email_verification_codes (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        purpose TEXT NOT NULL DEFAULT 'register',
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_email_verification_email_purpose
        ON email_verification_codes(email, purpose, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_email_verification_expires
        ON email_verification_codes(expires_at)`,
    ],
  },
  {
    // Voice profile deletion must not remove alarms or generated message history.
    // Keep the row for existing references, but hide it from profile selection and
    // block any future synthesis/edit flow.
    id: 32,
    name: 'voice-profile-soft-delete',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN deleted_at TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_voice_profiles_active_user
        ON voice_profiles(user_id, deleted_at, created_at)`,
    ],
  },
  {
    id: 34,
    name: 'tts-prepared-text-fields',
    statements: [
      `ALTER TABLE messages ADD COLUMN synthesis_text TEXT`,
      `ALTER TABLE messages ADD COLUMN delivery_tags_json TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE generated_audio_assets ADD COLUMN original_text TEXT`,
      `ALTER TABLE generated_audio_assets ADD COLUMN delivery_tags_json TEXT NOT NULL DEFAULT '[]'`,
    ],
  },
  {
    id: 35,
    name: 'apple-login-users',
    statements: [
      `ALTER TABLE users ADD COLUMN apple_id TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_apple_id
        ON users(apple_id)
        WHERE apple_id IS NOT NULL`,
    ],
  },
  {
    // Apple StoreKit2 IAP 트랜잭션 추적 컬럼.
    //   - apple_transaction_id: 결제 단위 ID. 멱등 lookup 키.
    //   - apple_original_transaction_id: 자동 갱신 구독의 원본 구매 ID.
    //   - apple_product_id: SKU (com.alarmtalk.app.personal_monthly 등)
    // 유니크 인덱스로 동일 transaction_id 의 중복 INSERT 를 방지 (POST /billing/apple/confirm 멱등성).
    id: 36,
    name: 'subscriptions-apple-fields',
    statements: [
      `ALTER TABLE subscriptions ADD COLUMN apple_transaction_id TEXT`,
      `ALTER TABLE subscriptions ADD COLUMN apple_original_transaction_id TEXT`,
      `ALTER TABLE subscriptions ADD COLUMN apple_product_id TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_apple_transaction
        ON subscriptions(apple_transaction_id)
        WHERE apple_transaction_id IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_subscriptions_apple_original
        ON subscriptions(apple_original_transaction_id)
        WHERE apple_original_transaction_id IS NOT NULL`,
    ],
  },
  {
    id: 37,
    name: 'voice-profile-relationship-labels',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN relationship_label TEXT`,
      `CREATE TABLE IF NOT EXISTS voice_profile_relationships (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        voice_profile_id TEXT NOT NULL REFERENCES voice_profiles(id),
        relationship_label TEXT NOT NULL DEFAULT '',
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now')),
        UNIQUE(user_id, voice_profile_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_voice_profile_relationships_user
        ON voice_profile_relationships(user_id, voice_profile_id)`,
    ],
  },
  {
    // 호칭(listener title): 음성이 청자(=알람 사용자)를 어떻게 부를지 라벨.
    //   - voice_profiles.listener_title: 소유자가 설정한 기본 호칭.
    //   - voice_profile_relationships.listener_title: 공유 음성의 viewer 관점 호칭.
    // 동적 음성 프롬프트에 주입되어 청자 호칭을 그대로 사용하도록 모델을 가이드한다.
    id: 38,
    name: 'voice-profile-listener-title',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN listener_title TEXT`,
      `ALTER TABLE voice_profile_relationships ADD COLUMN listener_title TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // 화자 분리 후 미리듣기/선택 흐름용 임시 보이스 프로파일.
    // is_draft=1 은 카운트/리스트에서 제외하고 promote 시 0 으로 변경.
    id: 39,
    name: 'voice-profile-draft-flag',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN is_draft INTEGER NOT NULL DEFAULT 0`,
      `CREATE INDEX IF NOT EXISTS idx_voice_profiles_is_draft ON voice_profiles(is_draft, user_id)`,
    ],
  },
  {
    // 사용자별 동적 랜덤 문구 기본값. 상대 알람 생성 시 수신자 기준 날씨/운세 값을
    // 사용할 수 있도록 가족 멤버 응답에도 노출한다.
    id: 40,
    name: 'user-dynamic-prompt-settings',
    statements: [
      `ALTER TABLE users ADD COLUMN dynamic_prompt_settings_json TEXT NOT NULL DEFAULT '{}'`,
    ],
  },
  {
    // 개인정보보호법 컴플라이언스(이슈 #426).
    //  - user_consents: 가입/이용 중 동의 사실을 (유형, 정책 버전, 동의 여부, 시각) 으로
    //    파기 시까지 보관. consent_type: 'terms'(이용약관·필수), 'privacy'(개인정보·필수),
    //    'marketing'(마케팅·선택), 'age14'(만14세이상·필수) 등. 동일 (user_id, consent_type)
    //    의 최신 행이 현재 동의 상태이며, 이력은 누적 INSERT 로 남긴다.
    //  - users 탈퇴 유예 컬럼: deletion_requested_at(탈퇴 신청 시각),
    //    deletion_status('active'|'pending_deletion'), deletion_purge_at(영구파기 예정 시각).
    //    pending_deletion 이면 로그인/이용을 차단하고, purge_at 경과분을 cron 이 영구파기.
    id: 41,
    name: 'privacy-consents-and-withdrawal',
    statements: [
      `CREATE TABLE IF NOT EXISTS user_consents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        consent_type TEXT NOT NULL,
        policy_version TEXT NOT NULL DEFAULT '1',
        agreed INTEGER NOT NULL DEFAULT 0,
        agreed_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_user_consents_user
        ON user_consents(user_id, consent_type, created_at DESC)`,
      `ALTER TABLE users ADD COLUMN deletion_requested_at TEXT`,
      `ALTER TABLE users ADD COLUMN deletion_status TEXT NOT NULL DEFAULT 'active'
        CHECK(deletion_status IN ('active','pending_deletion'))`,
      `ALTER TABLE users ADD COLUMN deletion_purge_at TEXT`,
      // 법정 보존(전자상거래법 5년) 대상 결제·구독 기록의 가명처리 분리보관 테이블.
      // pseudonym = SHA-256(user_id + RETENTION_SALT). 원본 식별자와 직접 조인 불가.
      `CREATE TABLE IF NOT EXISTS retained_billing_records (
        id TEXT PRIMARY KEY,
        pseudonym TEXT NOT NULL,
        plan_id TEXT,
        status TEXT,
        starts_at TEXT,
        expires_at TEXT,
        amount_krw INTEGER,
        retained_reason TEXT NOT NULL DEFAULT 'ecommerce_act_5y',
        retain_until TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_retained_billing_pseudonym
        ON retained_billing_records(pseudonym)`,
      `CREATE INDEX IF NOT EXISTS idx_retained_billing_until
        ON retained_billing_records(retain_until)`,
    ],
  },
  {
    // 음성 수명주기 + 스케줄러 시간대 + 스토어 결제 기록.
    //  - pending_external_deletions: 트랜잭션 안에서 DB 행을 지우기 전에 ElevenLabs
    //    voice / R2 오브젝트 참조를 적재해 두고, cron 이 외부 API 로 실제 삭제 후
    //    큐에서 제거한다 (탈퇴·다운그레이드 시 클로닝/오디오 잔존 방지).
    //  - alarms.timezone: 클라이언트 IANA 시간대 (예: 'Asia/Seoul'). 푸시 스케줄러가
    //    알람 HH:mm 을 이 시간대 기준으로 판정한다. NULL 이면 Asia/Seoul 폴백.
    //  - store_transactions: 스토어 결제 검증 기록 (중복 처리 방지 +
    //    전자상거래법 보존 원본). provider_transaction_id 는 provider 별 고유.
    id: 42,
    name: 'voice-lifecycle-and-store-billing',
    statements: [
      `CREATE TABLE IF NOT EXISTS pending_external_deletions (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('elevenlabs_voice','r2_object')),
        ref TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_external_deletions_ref
        ON pending_external_deletions(kind, ref)`,
      `ALTER TABLE alarms ADD COLUMN timezone TEXT`,
      `CREATE TABLE IF NOT EXISTS store_transactions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider IN ('apple','google','portone')),
        provider_transaction_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        plan_key TEXT NOT NULL,
        subscription_id TEXT,
        expires_at TEXT,
        raw_payload TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_store_transactions_provider_tx
        ON store_transactions(provider, provider_transaction_id)`,
      `CREATE INDEX IF NOT EXISTS idx_store_transactions_user
        ON store_transactions(user_id, created_at DESC)`,
    ],
  },
  {
    // 무료 플랜용 시스템 제공(스톡) 보이스.
    //  - voice_profiles.is_system=1 행은 모든 사용자의 목소리 목록에 노출되고,
    //    무료 플랜도 이 보이스로는 TTS(프리셋 문구 한정)를 쓸 수 있다.
    //  - 소유자는 'system:voice-library' 시스템 유저 (로그인 불가, 발급 전용).
    //  - elevenlabs_voice_id 는 ElevenLabs premade 보이스 (상업적 이용 허용 셋).
    //    Adam 은 릴스/숏폼에서 유행한 그 목소리.
    id: 43,
    name: 'system-stock-voices',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0`,
      // 주의: users.email 에 unique 인덱스가 있어 이메일은 다른 시스템 계정과
      // 절대 겹치면 안 된다 (겹치면 INSERT OR IGNORE 가 조용히 무시되고
      // 이어지는 voice_profiles 시드가 FK 로 실패).
      `INSERT OR IGNORE INTO users (id, google_id, email, name, plan)
        VALUES ('70000000-0000-4000-9000-000000000001', 'system:voice-library',
                'voice-library@alarm-talk.com', 'AlarmTalk 기본 목소리', 'free')`,
      `INSERT OR IGNORE INTO voice_profiles
        (id, user_id, name, elevenlabs_voice_id, status, is_system, is_shared, is_draft)
        VALUES ('70000000-0000-4000-9000-000000000101', '70000000-0000-4000-9000-000000000001',
                '아담', 'pNInz6obpgDQGcFmaJgB', 'ready', 1, 0, 0)`,
      `INSERT OR IGNORE INTO voice_profiles
        (id, user_id, name, elevenlabs_voice_id, status, is_system, is_shared, is_draft)
        VALUES ('70000000-0000-4000-9000-000000000102', '70000000-0000-4000-9000-000000000001',
                '레이첼', '21m00Tcm4TlvDq8ikWAM', 'ready', 1, 0, 0)`,
      `INSERT OR IGNORE INTO voice_profiles
        (id, user_id, name, elevenlabs_voice_id, status, is_system, is_shared, is_draft)
        VALUES ('70000000-0000-4000-9000-000000000103', '70000000-0000-4000-9000-000000000001',
                '브라이언', 'nPczCjzI2devNBz1zQrb', 'ready', 1, 0, 0)`,
      `INSERT OR IGNORE INTO voice_profiles
        (id, user_id, name, elevenlabs_voice_id, status, is_system, is_shared, is_draft)
        VALUES ('70000000-0000-4000-9000-000000000104', '70000000-0000-4000-9000-000000000001',
                '제시카', 'cgSgspJ2msm6clMCkdW9', 'ready', 1, 0, 0)`,
    ],
  },
  {
    // 무료 플랜용 "스톡 알람 클립" — 시스템 보이스로 서버에서 미리 합성해 둔 고정 음성.
    //  - messages.is_preset=1 + voice_profile_id(시스템 보이스) + category + language 조합으로 식별.
    //  - 무료 플랜은 랜덤 생성 없이 이 클립을 그대로 받아 알람에 붙여 쓴다 (생성 비용 0).
    //  - 실제 클립은 POST /api/admin/seed-stock-clips (dev 전용) 로 생성한다.
    id: 44,
    name: 'messages-language-for-stock-clips',
    statements: [
      `ALTER TABLE messages ADD COLUMN language TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_messages_stock
        ON messages(is_preset, voice_profile_id, category, language)`,
    ],
  },
  {
    // 시스템 스톡 보이스 이름/음성 재배치 (#43 시드 이후 변경분).
    //  - 레이첼·브라이언을 네이티브 한국어 보이스(Mina·Mr.K)로 교체하고 한글 이름(미나·하준) 부여.
    //  - 제시카→소은 은 음성 유지, 이름만 변경. 아담(101)은 이름·음성 모두 유지.
    //  - 음성이 바뀐 102·103, 인사말(greeting)이 바뀐 101·104 의 기존 스톡 클립은
    //    옛 음성/문구로 남아 새 프로필 이름 아래 그대로 노출되므로 아래에서 무효화한다.
    //    findMissingStockTargets 가 (voice_profile_id|category|language) 로만 존재 여부를
    //    보기 때문에, 행을 지워야 다음 seed 때 새 음성/문구로 재생성된다.
    //  - 배포 후 POST /api/admin/seed-stock-clips 로 재생성한다 (reset 불필요 — 여기서 무효화됨).
    //  - R2 오브젝트는 만료 정리에 맡기고, 이 클립을 참조하던 알람은 sound-only 로 떼어낸다.
    id: 45,
    name: 'rename-reassign-stock-voices',
    statements: [
      `UPDATE voice_profiles SET name = '미나', elevenlabs_voice_id = 'aiUUgjHa4mpHf6UenZuf'
        WHERE id = '70000000-0000-4000-9000-000000000102'`,
      `UPDATE voice_profiles SET name = '하준', elevenlabs_voice_id = 'LKOcTG4J4tYTPR9DnLeM'
        WHERE id = '70000000-0000-4000-9000-000000000103'`,
      `UPDATE voice_profiles SET name = '소은'
        WHERE id = '70000000-0000-4000-9000-000000000104'`,
      // 무효화 대상: 102·103 의 모든 프리셋 클립 + 101·104 의 greeting 프리셋 클립.
      `UPDATE alarms
        SET mode = 'sound-only', wake_mode = 'sound_then_voice',
            message_id = NULL, voice_profile_id = NULL, speaker_id = NULL,
            raw_audio_url = NULL, raw_audio_duration_ms = NULL
        WHERE message_id IN (
          SELECT id FROM messages
          WHERE COALESCE(is_preset, 0) = 1 AND (
            voice_profile_id IN (
              '70000000-0000-4000-9000-000000000102',
              '70000000-0000-4000-9000-000000000103'
            )
            OR (category = 'greeting' AND voice_profile_id IN (
              '70000000-0000-4000-9000-000000000101',
              '70000000-0000-4000-9000-000000000104'
            ))
          ))`,
      `DELETE FROM message_library WHERE message_id IN (
        SELECT id FROM messages
        WHERE COALESCE(is_preset, 0) = 1 AND (
          voice_profile_id IN (
            '70000000-0000-4000-9000-000000000102',
            '70000000-0000-4000-9000-000000000103'
          )
          OR (category = 'greeting' AND voice_profile_id IN (
            '70000000-0000-4000-9000-000000000101',
            '70000000-0000-4000-9000-000000000104'
          ))
        ))`,
      `DELETE FROM generated_audio_assets WHERE message_id IN (
        SELECT id FROM messages
        WHERE COALESCE(is_preset, 0) = 1 AND (
          voice_profile_id IN (
            '70000000-0000-4000-9000-000000000102',
            '70000000-0000-4000-9000-000000000103'
          )
          OR (category = 'greeting' AND voice_profile_id IN (
            '70000000-0000-4000-9000-000000000101',
            '70000000-0000-4000-9000-000000000104'
          ))
        ))`,
      `DELETE FROM messages
        WHERE COALESCE(is_preset, 0) = 1 AND (
          voice_profile_id IN (
            '70000000-0000-4000-9000-000000000102',
            '70000000-0000-4000-9000-000000000103'
          )
          OR (category = 'greeting' AND voice_profile_id IN (
            '70000000-0000-4000-9000-000000000101',
            '70000000-0000-4000-9000-000000000104'
          ))
        )`,
    ],
  },
  {
    // 관리자 편의용 KST 조회 뷰. 저장은 UTC 그대로 두고(만료·보존·빌링·JWT 등
    // 모든 시간 비교 로직의 정합성 유지), 타임스탬프 컬럼이 있는 테이블마다
    // `<table>_kst` 읽기전용 뷰를 만든다. 뷰는 `SELECT *` 로 원본 컬럼을 그대로
    // 노출하면서 각 `_at` 컬럼의 KST(+9h) 버전을 `_at_kst` 로 덧붙인다.
    //   예) SELECT email, created_at, created_at_kst FROM users_kst;
    // 새 _at 컬럼이 추가되면 이 뷰는 자동 반영되지 않으므로 그때 뷰를 다시 만든다.
    id: 46,
    name: 'kst-readonly-views',
    statements: [
      `CREATE VIEW IF NOT EXISTS "alarms_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst FROM "alarms"`,
      `CREATE VIEW IF NOT EXISTS "dub_jobs_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "dub_jobs"`,
      `CREATE VIEW IF NOT EXISTS "email_verification_codes_kst" AS SELECT *, datetime("expires_at",'+9 hours') AS expires_at_kst, datetime("consumed_at",'+9 hours') AS consumed_at_kst, datetime("created_at",'+9 hours') AS created_at_kst FROM "email_verification_codes"`,
      `CREATE VIEW IF NOT EXISTS "friendships_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "friendships"`,
      `CREATE VIEW IF NOT EXISTS "generated_audio_assets_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "generated_audio_assets"`,
      `CREATE VIEW IF NOT EXISTS "gifts_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "gifts"`,
      `CREATE VIEW IF NOT EXISTS "message_library_kst" AS SELECT *, datetime("received_at",'+9 hours') AS received_at_kst FROM "message_library"`,
      `CREATE VIEW IF NOT EXISTS "messages_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "messages"`,
      `CREATE VIEW IF NOT EXISTS "notes_kst" AS SELECT *, datetime("read_at",'+9 hours') AS read_at_kst, datetime("created_at",'+9 hours') AS created_at_kst FROM "notes"`,
      `CREATE VIEW IF NOT EXISTS "pending_external_deletions_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "pending_external_deletions"`,
      `CREATE VIEW IF NOT EXISTS "plan_group_invites_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("expires_at",'+9 hours') AS expires_at_kst, datetime("used_at",'+9 hours') AS used_at_kst FROM "plan_group_invites"`,
      `CREATE VIEW IF NOT EXISTS "plan_group_members_kst" AS SELECT *, datetime("joined_at",'+9 hours') AS joined_at_kst FROM "plan_group_members"`,
      `CREATE VIEW IF NOT EXISTS "plan_groups_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst FROM "plan_groups"`,
      `CREATE VIEW IF NOT EXISTS "plans_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "plans"`,
      `CREATE VIEW IF NOT EXISTS "push_tokens_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst FROM "push_tokens"`,
      `CREATE VIEW IF NOT EXISTS "retained_billing_records_kst" AS SELECT *, datetime("starts_at",'+9 hours') AS starts_at_kst, datetime("expires_at",'+9 hours') AS expires_at_kst, datetime("created_at",'+9 hours') AS created_at_kst FROM "retained_billing_records"`,
      `CREATE VIEW IF NOT EXISTS "store_transactions_kst" AS SELECT *, datetime("expires_at",'+9 hours') AS expires_at_kst, datetime("created_at",'+9 hours') AS created_at_kst FROM "store_transactions"`,
      `CREATE VIEW IF NOT EXISTS "subscriptions_kst" AS SELECT *, datetime("starts_at",'+9 hours') AS starts_at_kst, datetime("expires_at",'+9 hours') AS expires_at_kst, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst, datetime("canceled_at",'+9 hours') AS canceled_at_kst FROM "subscriptions"`,
      `CREATE VIEW IF NOT EXISTS "user_consents_kst" AS SELECT *, datetime("agreed_at",'+9 hours') AS agreed_at_kst, datetime("created_at",'+9 hours') AS created_at_kst FROM "user_consents"`,
      `CREATE VIEW IF NOT EXISTS "users_kst" AS SELECT *, datetime("daily_tts_reset_at",'+9 hours') AS daily_tts_reset_at_kst, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst, datetime("last_active_at",'+9 hours') AS last_active_at_kst, datetime("deletion_requested_at",'+9 hours') AS deletion_requested_at_kst, datetime("deletion_purge_at",'+9 hours') AS deletion_purge_at_kst FROM "users"`,
      `CREATE VIEW IF NOT EXISTS "voice_profile_relationships_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst FROM "voice_profile_relationships"`,
      `CREATE VIEW IF NOT EXISTS "voice_profiles_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst, datetime("deleted_at",'+9 hours') AS deleted_at_kst FROM "voice_profiles"`,
      `CREATE VIEW IF NOT EXISTS "voice_speakers_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "voice_speakers"`,
      `CREATE VIEW IF NOT EXISTS "voice_uploads_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst FROM "voice_uploads"`,
      `CREATE VIEW IF NOT EXISTS "voucher_codes_kst" AS SELECT *, datetime("issued_at",'+9 hours') AS issued_at_kst, datetime("used_at",'+9 hours') AS used_at_kst, datetime("expires_at",'+9 hours') AS expires_at_kst FROM "voucher_codes"`,
      `CREATE VIEW IF NOT EXISTS "voucher_redemptions_kst" AS SELECT *, datetime("redeemed_at",'+9 hours') AS redeemed_at_kst FROM "voucher_redemptions"`,
    ],
  },
  {
    // 아담(101) 인사말(greeting) 문구 교체 — 옛 "샤갈!" 멘트를 무효화한다.
    //  - VOICE_GREETING_OVERRIDES 의 아담 문구를 바꿨으므로, 옛 문구로 합성돼 있던
    //    greeting 스톡 클립을 지워 다음 seed 때 새 문구로 재생성되게 한다 (#45 와 동일 패턴).
    //  - findMissingStockTargets 가 (voice_profile_id|category|language) 로만 존재 여부를
    //    보기 때문에, 행을 지워야 새 문구로 다시 만들어진다.
    //  - 배포 후 POST /api/admin/seed-stock-clips 로 재생성한다 (reset 불필요 — 여기서 무효화됨).
    //  - 이 greeting 을 참조하던 알람은 sound-only 로 떼어낸다.
    id: 47,
    name: 'refresh-adam-greeting-clip',
    statements: [
      `UPDATE alarms
        SET mode = 'sound-only', wake_mode = 'sound_then_voice',
            message_id = NULL, voice_profile_id = NULL, speaker_id = NULL,
            raw_audio_url = NULL, raw_audio_duration_ms = NULL
        WHERE message_id IN (
          SELECT id FROM messages
          WHERE COALESCE(is_preset, 0) = 1 AND category = 'greeting'
            AND voice_profile_id = '70000000-0000-4000-9000-000000000101'
        )`,
      `DELETE FROM message_library WHERE message_id IN (
        SELECT id FROM messages
        WHERE COALESCE(is_preset, 0) = 1 AND category = 'greeting'
          AND voice_profile_id = '70000000-0000-4000-9000-000000000101'
      )`,
      `DELETE FROM generated_audio_assets WHERE message_id IN (
        SELECT id FROM messages
        WHERE COALESCE(is_preset, 0) = 1 AND category = 'greeting'
          AND voice_profile_id = '70000000-0000-4000-9000-000000000101'
      )`,
      `DELETE FROM messages
        WHERE COALESCE(is_preset, 0) = 1 AND category = 'greeting'
          AND voice_profile_id = '70000000-0000-4000-9000-000000000101'`,
    ],
  },
  {
    // raw-alarms 업로드 추적: POST /alarm/source 로 올린 직접 재생용 클립은 지금까지
    // DB 에 기록되지 않아, 사용자가 알람에 연결하지 않고 흐름을 이탈하면 R2 에서
    // 영구 고아로 남았다(TTL/GC 없음 + 계정 삭제로도 정리 안 됨). 업로드 시점에
    // 행을 남겨, 일정 시간 뒤에도 어떤 알람에서도 참조되지 않으면 정리(삭제 큐 적재)한다.
    id: 48,
    name: 'track-raw-alarm-uploads',
    statements: [
      `CREATE TABLE IF NOT EXISTS raw_alarm_uploads (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        object_key TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_raw_alarm_uploads_key
        ON raw_alarm_uploads(object_key)`,
      `CREATE INDEX IF NOT EXISTS idx_raw_alarm_uploads_created
        ON raw_alarm_uploads(created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_raw_alarm_uploads_user
        ON raw_alarm_uploads(user_id)`,
    ],
  },
  {
    // 일일 TTS 생성 횟수 제한(하루 N회) 폐지. daily_tts_count / daily_tts_reset_at
    // 컬럼을 더 이상 읽거나 쓰지 않으므로 물리적으로 제거한다. 무료 플랜의 보이스/
    // 프리셋 게이팅(VOICE_FEATURE_REQUIRES_PAID_PLAN / FREE_PLAN_PRESET_ONLY)은
    // 이 컬럼과 무관하게 그대로 유지된다.
    //  - users_kst 뷰가 daily_tts_reset_at 를 참조하므로 먼저 떨군 뒤 DROP COLUMN.
    //    (libSQL/SQLite ≥ 3.35 의 ALTER TABLE DROP COLUMN 사용)
    //  - 컬럼이 이미 없는 DB(컬럼을 만든 적 없는 신규 분기 등)에서 재실행돼도
    //    'no such column'/'no such view' 는 idempotent 로 무시된다.
    //  - 뷰는 daily_tts_reset_at_kst 없이 재생성한다(나머지 _kst 컬럼은 #46 과 동일).
    id: 50,
    name: 'drop-daily-tts-limit-columns',
    statements: [
      `DROP VIEW IF EXISTS "users_kst"`,
      `ALTER TABLE users DROP COLUMN daily_tts_count`,
      `ALTER TABLE users DROP COLUMN daily_tts_reset_at`,
      `CREATE VIEW IF NOT EXISTS "users_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst, datetime("last_active_at",'+9 hours') AS last_active_at_kst, datetime("deletion_requested_at",'+9 hours') AS deletion_requested_at_kst, datetime("deletion_purge_at",'+9 hours') AS deletion_purge_at_kst FROM "users"`,
    ],
  },
  {
    // 토큰 폐기(revocation) / 전 기기 로그아웃 지원 (B5).
    //  - users.token_epoch: 발급된 앱 JWT 의 유효 세대(epoch). 로그아웃(POST /auth/logout)
    //    이나 향후 비밀번호 재설정 시 이 값을 +1 한다. authMiddleware 는 JWT 의 epoch
    //    클레임(기본 0)이 users.token_epoch 보다 작으면 TOKEN_REVOKED(401)로 거부한다.
    //    이로써 탈취·유출된 기존 토큰을 만료 전에도 즉시 무효화할 수 있다.
    id: 51,
    name: 'user-token-epoch',
    statements: [`ALTER TABLE users ADD COLUMN token_epoch INTEGER NOT NULL DEFAULT 0`],
  },
  {
    // 가격정책 + 가족 정원 6→5인. (근거: 루트 PRICING.md)
    //  - personal ₩3,900 / couple ₩6,900 / family ₩14,900 (저가 전환형, 사용량 과금 전제)
    //  - family.max_members 6→5: 신규 가족 그룹부터 5인 정원 (store-billing/billing-mutation 이
    //    plan_groups 생성 시 plan.max_members 를 복사). plan_groups 는 생성 시점 스냅샷이라 이미 만들어진
    //    그룹은 값이 유지되지만, 출시 전 prod DB 초기화 예정이므로 6인 그룹은 실제로 존재하지 않음
    //    (= grandfather 대상 없음). 따라서 /billing/subscription 이 plans.max_members(=5)를 그대로 노출해도
    //    그룹 정원과 어긋나지 않음.
    //  - 가족 초대 바우처 maxUses 는 plannedMaxUses = max(1, max_members-1) 이라 자동 4로 조정.
    id: 52,
    name: 'plan-prices-and-family-5',
    statements: [
      `UPDATE plans SET price_krw = 3900 WHERE key = 'personal'`,
      `UPDATE plans SET price_krw = 6900 WHERE key = 'couple'`,
      `UPDATE plans SET price_krw = 14900, max_members = 5 WHERE key = 'family'`,
    ],
  },
  {
    // 음성 프로필에 화자 성별·어체 격식 신호 추가(동적 알람 문구의 일본어 1인칭/정중 격상용).
    //  - voice_gender TEXT NULL ∈ {'male','female','neutral'}: 일본어 1인칭(僕/俺/私) 등 톤 보정.
    //  - speech_formality TEXT NULL ∈ {'auto','polite'}(null=auto): 'polite'면 캐주얼 관계여도
    //    ja=です·ます, ko=해요체로 격상.
    // additive nullable. 출시 전 prod DB 초기화 예정이라 back-compat 부담 없음.
    id: 53,
    name: 'voice-profile-gender-and-formality',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN voice_gender TEXT`,
      `ALTER TABLE voice_profiles ADD COLUMN speech_formality TEXT`,
    ],
  },
  {
    // 무료 버킷 회전(기상/약): 스톡 클립을 카테고리당 여러 'variant' 로 사전 합성해
    // 앱이 전부 캐시한 뒤 알람마다 순차 회전한다. (옵션 B — 완전 오프라인)
    //  - messages.variant: 같은 (보이스·카테고리·언어) 안에서 문구를 구분/정렬하는 인덱스.
    //    idx_messages_stock 은 애초에 UNIQUE 가 아니므로(일반 인덱스) variant 를 더해
    //    카테고리당 N행 조회·정렬만 빠르게 한다. 기존 프리셋 행은 variant=0 으로 백필된다.
    //  - alarms.bucket_id: 무료 알람이 가리키는 버킷(예: 'weather'·'medication'). message_id 는
    //    대표(변형0) 클립을 그대로 유지해, 회전을 모르는 경로/구버전에선 단일 재생 폴백이 된다.
    id: 54,
    name: 'stock-clip-variants-and-alarm-bucket',
    statements: [
      `ALTER TABLE messages ADD COLUMN variant INTEGER NOT NULL DEFAULT 0`,
      `DROP INDEX IF EXISTS idx_messages_stock`,
      `CREATE INDEX IF NOT EXISTS idx_messages_stock
        ON messages(is_preset, voice_profile_id, category, language, variant)`,
      `ALTER TABLE alarms ADD COLUMN bucket_id TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_alarms_bucket ON alarms(bucket_id)`,
    ],
  },
  {
    // 공용 프로모 쿠폰(관리자 발급). 기존 개인 코드(invite/gift = voucher_codes)와 별개.
    //  - promo_codes: 관리자가 임의 코드 문자열을 만들어 특정 플랜을 duration_days 만큼 부여.
    //    등록 가능 유효창(valid_from~valid_until)·총 사용 상한(max_redemptions)·활성 토글.
    //    code 는 대소문자 무시(NOCASE) UNIQUE.
    //  - promo_code_redemptions: 사용자당 1회(UNIQUE) + 총 사용량 원자 집계.
    id: 55,
    name: 'promo-codes',
    statements: [
      `CREATE TABLE IF NOT EXISTS promo_codes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        duration_days INTEGER NOT NULL,
        valid_from TEXT,
        valid_until TEXT,
        max_redemptions INTEGER,
        is_active INTEGER NOT NULL DEFAULT 1,
        note TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_codes_code ON promo_codes(code COLLATE NOCASE)`,
      `CREATE TABLE IF NOT EXISTS promo_code_redemptions (
        id TEXT PRIMARY KEY,
        promo_code_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        subscription_id TEXT,
        redeemed_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_redemptions_unique
        ON promo_code_redemptions(promo_code_id, user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_promo_redemptions_code
        ON promo_code_redemptions(promo_code_id)`,
    ],
  },
  {
    // 가족 알람 '그만받기'(수신자 opt-out). 수신자(target_user_id)가 자기에게 온 반복 알람을
    // 서버에 영구 opt-out 한다. 생성자 소유의 alarms 행/is_active 는 건드리지 않는 비파괴 모델이며,
    // 읽기 경로(list·tick·cron)가 이 상태로 수신자별 배달을 차단한다. 로컬 삭제와 달리
    // 재설치·동기화로 부활하지 않는다(감사 A-1/A-2/A-3 봉합).
    id: 56,
    name: 'alarm-recipient-state',
    statements: [
      `CREATE TABLE IF NOT EXISTS alarm_recipient_state (
        alarm_id TEXT NOT NULL,
        recipient_user_id TEXT NOT NULL,
        declined INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (alarm_id, recipient_user_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_alarm_recipient_state_recipient
        ON alarm_recipient_state(recipient_user_id)`,
    ],
  },
  {
    id: 57,
    name: 'voice-profile-monthly-change-ledger',
    statements: [
      `CREATE TABLE IF NOT EXISTS voice_profile_change_ledger (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        voice_profile_id TEXT,
        change_month TEXT NOT NULL,
        change_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','succeeded','failed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_voice_profile_change_ledger_monthly
        ON voice_profile_change_ledger(owner_user_id, change_month, change_type)
        WHERE status != 'failed'`,
      `CREATE INDEX IF NOT EXISTS idx_voice_profile_change_ledger_profile
        ON voice_profile_change_ledger(voice_profile_id)`,
      `INSERT OR IGNORE INTO voice_profile_change_ledger
        (id, owner_user_id, voice_profile_id, change_month, change_type, status, created_at, updated_at)
        SELECT
          'seed:' || COALESCE(u.id, vp.user_id) || ':' || strftime('%Y-%m', datetime(vp.created_at, '+9 hours')) || ':official_voice',
          COALESCE(u.id, vp.user_id),
          MIN(vp.id),
          strftime('%Y-%m', datetime(vp.created_at, '+9 hours')),
          'official_voice',
          'succeeded',
          MIN(vp.created_at),
          datetime('now')
        FROM voice_profiles vp
        LEFT JOIN users u ON u.id = vp.user_id OR u.google_id = vp.user_id
        WHERE COALESCE(vp.is_draft, 0) = 0
          AND COALESCE(vp.status, 'ready') != 'failed'
          AND vp.created_at IS NOT NULL
        GROUP BY COALESCE(u.id, vp.user_id), strftime('%Y-%m', datetime(vp.created_at, '+9 hours'))`,
    ],
  },
  {
    // 직접 입력(사용자 타이핑) TTS 생성의 월 카운터. 유료 플랜만 소비하며 한도는
    // personal 30 / couple 50 / family 100 (manual-tts-quota.ts). couple/family 는
    // pool_key = plan_group_id 로 멤버 전원이 한 풀을 공유, personal 은 pool_key = 본인 PK.
    //  - used_count 를 원자적 upsert(ON CONFLICT DO UPDATE ... WHERE used_count < limit)로
    //    증가시켜 경합 없이 한도를 강제한다. 월(KST) 경계가 바뀌면 새 행이 생겨 자동 리셋.
    id: 58,
    name: 'manual-tts-monthly-usage',
    statements: [
      `CREATE TABLE IF NOT EXISTS manual_tts_usage (
        pool_key TEXT NOT NULL,
        usage_month TEXT NOT NULL,
        used_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (pool_key, usage_month)
      )`,
    ],
  },
  {
    // 유료 클론 목소리 preset 사전렌더 큐. 유료 구독자가 목소리를 확정(등록/승격)하면
    // 훅에서 INSERT OR IGNORE 로 1행 적재하고, cron(scheduled)이 status='pending' 을 소량씩
    // 드레인해 그 목소리 말투로 카테고리 클립을 생성한다(stock-clips.ts). voice_profile_id 를
    // PK 로 둬 재확정/중복 트리거가 있어도 큐가 1행으로 멱등하다. language 는 확정 시점의 앱
    // 언어 1개를 담아 cron 이 그 언어로만 렌더하도록 한다(3개국어 곱연산 비용 회피).
    id: 59,
    name: 'voice-prerender-queue',
    statements: [
      `CREATE TABLE IF NOT EXISTS voice_prerender_queue (
        voice_profile_id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'ko',
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','failed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        requested_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_voice_prerender_queue_pending
        ON voice_prerender_queue(status, requested_at)`,
    ],
  },
  {
    id: 60,
    name: 'voice-prerender-claim-lease',
    statements: [`ALTER TABLE voice_prerender_queue ADD COLUMN claimed_at TEXT`],
  },
  {
    id: 61,
    name: 'voice-prerender-claim-token',
    statements: [`ALTER TABLE voice_prerender_queue ADD COLUMN claim_token TEXT`],
  },
  {
    // 초안 생성은 외부 음성 제공자 슬롯/비용을 즉시 사용한다. 삭제-재생성으로 공식 월 1회
    // 장부를 우회하지 못하도록, 공식 등록 장부와 별개로 KST 월 3회 제공자 시도를 원자적으로 센다.
    // previewed_at 은 서버가 실제 미리듣기 오디오를 반환한 뒤에만 기록하며 승격의 전제조건이다.
    id: 62,
    name: 'voice-draft-attempt-and-preview',
    statements: [
      `CREATE TABLE IF NOT EXISTS voice_draft_attempt_usage (
        owner_user_id TEXT NOT NULL,
        attempt_month TEXT NOT NULL,
        used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count >= 0),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (owner_user_id, attempt_month)
      )`,
      `ALTER TABLE voice_profiles ADD COLUMN previewed_at TEXT`,
      `ALTER TABLE voice_profiles ADD COLUMN preview_claimed_at TEXT`,
      `ALTER TABLE voice_profiles ADD COLUMN preview_claim_token TEXT`,
      `ALTER TABLE voice_profiles ADD COLUMN preview_language TEXT NOT NULL DEFAULT 'ko'`,
    ],
  },
  {
    id: 63,
    name: 'push-tokens-token-index',
    statements: [
      // /push/register 의 재배정 삭제(WHERE token = ? AND user_id != ?)와 /push/unregister(WHERE token = ?)
      // 는 token 으로 조회·삭제한다. 기존 인덱스(idx_push_tokens_user=user_id, idx_push_tokens_unique=
      // (user_id, token))는 모두 user_id 선행이라 token 단독 predicate 에 안 걸려, 앱 시작/로그인마다
      // 호출되는 등록이 push_tokens full scan 으로 저하될 수 있다 → token 선행 인덱스로 방지.
      'CREATE INDEX IF NOT EXISTS idx_push_tokens_token ON push_tokens(token)',
    ],
  },
  {
    id: 64,
    name: 'requeue-clone-prerender-for-weather-unknown-clip',
    statements: [
      // 날씨 버킷에 '미해결 안내' 클립(variant 8)이 추가돼, 이 배포 전 이미 렌더된(status='done') 클론
      // 목소리는 weather 클립이 8개라 클라 hasCompleteCloneBucket(=9)에 미달해 오프라인 버킷이 안 붙는다.
      // 스케줄 cron 은 voice_prerender_queue 의 'pending' 만 처리하므로(완료 목소리는 재스캔 안 함), 완료
      // 클론 목소리를 requeue 해 다음 cron 이 findMissingStockTargets 로 '빠진 variant 8 만' 채우게 한다
      // (기존 8개는 messages 에 있어 'seen' 이라 스킵). 신규 launch DB 는 done 행이 없어 무해(no-op).
      `UPDATE voice_prerender_queue
         SET status = 'pending', claimed_at = NULL, claim_token = NULL, attempts = 0,
             updated_at = datetime('now')
       WHERE status = 'done'`,
    ],
  },
  {
    id: 65,
    name: 'voice-draft-preview-text',
    statements: [
      // 등록 미리듣기의 관계·호칭 톤 적응 문구는 요청마다 달라질 수 있어, 첫 생성분을 draft 행에
      // 영속해 재생(replay)을 결정적으로 만든다(같은 문구 → 같은 캐시키 → previewed_at 이후 재생이
      // 캐시 히트로 성립). 관계/호칭 수정 시 previewed_at 과 함께 리셋해 새 문구로 재생성한다.
      `ALTER TABLE voice_profiles ADD COLUMN preview_text TEXT`,
      `ALTER TABLE voice_profiles ADD COLUMN preview_tag TEXT`,
    ],
  },
  {
    id: 66,
    name: 'voice-speech-style',
    statements: [
      // 클론 등록 녹음 전사에서 분석한 화자 말투(사투리 지역·강도·격식·특징 어미) JSON.
      // 미리듣기·사전렌더 문구 생성 프롬프트에 주입돼 그 사람 말투로 문구가 나오게 한다.
      `ALTER TABLE voice_profiles ADD COLUMN speech_style TEXT`,
    ],
  },
  {
    // 구독 해지와 음성 삭제를 분리한다: 해지/만료 시 유료 음성을 즉시 하드삭제하지 않고
    // 보관 유예를 기록, cron 이 delete_after 경과분을 정리한다. 재구독 시 행을 지워
    // 보존하고, '지금 삭제'는 이 유예와 무관하게 즉시 삭제한다.
    id: 67,
    name: 'paid-voice-retention',
    statements: [
      `CREATE TABLE IF NOT EXISTS paid_voice_retention (
        user_id TEXT PRIMARY KEY,
        delete_after TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    ],
  },
  {
    // 말투 분석(전사→Vertex)의 결과 상태. best-effort 로 조용히 삼키던 실패를 클라에
    // 노출하고 재시도할 수 있게 한다. NULL=분석 대상 아님(구버전/시스템), pending=진행중,
    // done=완료, failed=실패(재시도 가능).
    id: 68,
    name: 'voice-speech-style-status',
    statements: [`ALTER TABLE voice_profiles ADD COLUMN speech_style_status TEXT`],
  },
  {
    // 말투 분석 재시도의 소스를 클론 등록 원본과 정확히 연결한다. 클론 등록 시 원본
    // 녹음을 R2+voice_uploads 에 남기고 이 컬럼으로 프로필에 묶어, 재시도가 '사용자
    // 최신 업로드'(가족알람 녹음 등 무관한 파일일 수 있음) 대신 등록 원본만 쓰게 한다.
    id: 69,
    name: 'voice-uploads-profile-link',
    statements: [`ALTER TABLE voice_uploads ADD COLUMN voice_profile_id TEXT`],
  },
  {
    // 스톡 클립 대사 전면 교체(2026-07-19 확정: 날씨/약 새 문구 + greeting 4보이스 공통·3언어)에
    // 맞춰, 확정 리터럴과 문구가 '다른' 시스템 preset 행만 무효화한다(#47 과 동일 패턴의 수렴형).
    //  - findMissingStockTargets 는 (voice|category|language|variant) 존재만 보므로, 낡은 행을
    //    지워야 다음 seed(POST /api/admin/seed-stock-clips, reset 불필요)가 새 문구로 채운다.
    //  - 2026-07-19 에 로컬 시딩으로 이미 새 문구가 들어간 DB(dev/prod)에서는 문구가 전부
    //    일치하므로 0행 no-op — 승인된 실오디오를 지우지 않는다.
    //  - 낡은 클립을 참조하던 알람은 sound-only 로 떼어낸다. R2 오브젝트는 #47 과 마찬가지로
    //    여기서 지우지 않는다(마이그레이션은 DB 전용; 소량 누수는 출시 전 prod 초기화로 정리).
    id: 70,
    name: 'refresh-stock-clips-2026-07-19-script',
    statements: [
      `UPDATE alarms
        SET mode = 'sound-only', wake_mode = 'sound_then_voice',
            message_id = NULL, voice_profile_id = NULL, speaker_id = NULL,
            raw_audio_url = NULL, raw_audio_duration_ms = NULL
        WHERE message_id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_07_19})`,
      `DELETE FROM message_library
        WHERE message_id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_07_19})`,
      `DELETE FROM generated_audio_assets
        WHERE message_id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_07_19})`,
      `DELETE FROM messages
        WHERE id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_07_19})`,
    ],
  },
  {
    // /push/register 의 비트랜잭션 'DELETE 타소유자 → UPSERT(user_id, token)' 2문장은 같은 기기의
    // 빠른 계정 전환에서 두 세션의 등록이 인터리빙되면 한 token 에 소유자 2행이 남아 가족알람
    // push 가 두 계정 모두에게 가는 레이스가 있었다(Codex #567 P1). 라우트는 쓰기 트랜잭션으로
    // 원자화했고(push.ts), 여기서 token 전역 UNIQUE 를 더해 DB 수준 불변식으로 이중 방어한다.
    // 기존 중복은 최신 행만 남긴다.
    //
    // 원자성 노트(Codex #570): runMigrations 는 문장을 개별 실행하므로 dedupe→CREATE 사이가
    // 완전 원자는 아니다. 대신 (1) 배포가 먼저 나가는 새 라우트는 트랜잭션 재배정이라 신규
    // 중복을 만들 수 없고(옛 코드 in-flight 는 배포 후 수초 내 소진, 마이그레이션은 그 뒤 실행),
    // (2) dedupe 를 CREATE 바로 앞에 붙여 갭을 한 문장 경계로 최소화했으며, (3) 세 문장 모두
    // 멱등이라 혹시 CREATE 가 UNIQUE 위반으로 실패해도 다음 migrate 재실행에서 수렴한다.
    id: 71,
    name: 'push-tokens-global-unique-token',
    statements: [
      // #63 의 비유니크 token 인덱스를 유니크로 교체(이름 유지). CREATE ... IF NOT EXISTS 는
      // '이름' 존재만 보므로 반드시 DROP 후 CREATE — 안 그러면 비유니크 인덱스가 그대로 남는다.
      'DROP INDEX IF EXISTS idx_push_tokens_token',
      // 타이브레이커는 rowid(삽입 순서 근사) — 레이스로 남은 중복은 대부분 같은 초에 찍혀
      // updated_at/created_at 이 동률인데, UUID(id) 비교는 삽입 순서와 무관해 이른 소유자가
      // 남을 수 있다. rowid 가 크면 나중 INSERT = 마지막 등록이 승자.
      `DELETE FROM push_tokens WHERE id NOT IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY token ORDER BY updated_at DESC, created_at DESC, rowid DESC
          ) AS rn FROM push_tokens
        ) WHERE rn = 1
      )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_token ON push_tokens(token)',
    ],
  },
  {
    // 웰컴 프로모 3종(개인/커플/가족, 각 30일). '웰컴 계열 전체에서 계정당 1회' 규칙을 위해
    // promo_codes.redemption_group 을 추가한다 — 같은 group 의 어떤 코드든 한 번 사용한 계정은
    // 그 group 의 다른 코드를 다시 사용할 수 없다(집행하던 promo-redemption.ts 는 프로모 코드와 함께 2026-10-12 에 지웠다).
    // group 이 NULL 인 기존/일반 코드는 코드별 1회 규칙만 그대로 적용된다.
    id: 72,
    name: 'promo-welcome-codes-redemption-group',
    statements: [
      `ALTER TABLE promo_codes ADD COLUMN redemption_group TEXT`,
      // 시드는 코드 문자열(UNIQUE NOCASE) 기준 멱등 — 이미 있으면 건드리지 않는다(운영자가
      // admin 에서 상한/유효창을 조정했어도 재실행이 덮어쓰지 않음).
      `INSERT OR IGNORE INTO promo_codes
         (id, code, plan_id, duration_days, valid_from, valid_until, max_redemptions, is_active, note, redemption_group)
       SELECT '90000000-0000-4000-9000-000000000001', 'WELCOME_PERSONAL', id, 30, NULL, NULL, NULL, 1,
              '웰컴 프로모 — 퍼스널 1개월 (웰컴 계열 계정당 1회)', 'welcome'
       FROM plans WHERE key = 'personal'`,
      `INSERT OR IGNORE INTO promo_codes
         (id, code, plan_id, duration_days, valid_from, valid_until, max_redemptions, is_active, note, redemption_group)
       SELECT '90000000-0000-4000-9000-000000000002', 'WELCOME_COUPLE', id, 30, NULL, NULL, NULL, 1,
              '웰컴 프로모 — 커플 1개월 (웰컴 계열 계정당 1회)', 'welcome'
       FROM plans WHERE key = 'couple'`,
      `INSERT OR IGNORE INTO promo_codes
         (id, code, plan_id, duration_days, valid_from, valid_until, max_redemptions, is_active, note, redemption_group)
       SELECT '90000000-0000-4000-9000-000000000003', 'WELCOME_FAMILY', id, 30, NULL, NULL, NULL, 1,
              '웰컴 프로모 — 패밀리 1개월 (웰컴 계열 계정당 1회)', 'welcome'
       FROM plans WHERE key = 'family'`,
    ],
  },
  {
    // #72 의 INSERT OR IGNORE 는 운영자가 그 전에 같은 이름(대소문자 무관)의 코드를 이미
    // 발급해뒀으면 그 행을 건드리지 않아 redemption_group 이 NULL 로 남는다 — 그 코드만
    // 웰컴 1회 규칙에서 빠진다. 이름 충돌 행에 그룹을 스탬프해 수렴시킨다(기간·상한 등
    // 운영자 설정은 존중). #72 를 고치지 않고 별도 마이그레이션으로 두는 이유: #72 는 이미
    // 적용된 DB(원장 기록)가 있어 본문을 바꿔도 재실행되지 않는다 — 백필은 새 id 로 돌린다.
    id: 73,
    name: 'promo-welcome-group-backfill',
    statements: [
      `UPDATE promo_codes SET redemption_group = 'welcome', updated_at = datetime('now')
       WHERE code COLLATE NOCASE IN ('WELCOME_PERSONAL', 'WELCOME_COUPLE', 'WELCOME_FAMILY')
         AND redemption_group IS NULL`,
    ],
  },
  {
    // 웰컴 3종 등록기한: 2026-08-31(KST)까지 — 2026-08-31T15:00:00Z = 2026-09-01 00:00 KST 부터
    // 등록 불가(valid_until 은 배타 비교: datetime(valid_until) > datetime('now') 일 때만 허용).
    // #72 시드는 이미 dev 에 적용돼 본문을 바꿀 수 없으므로(불변) 별도 스탬프로 수렴한다.
    // valid_until IS NULL 조건: 운영자가 이후 admin 에서 기한을 조정했다면 존중한다.
    id: 74,
    name: 'promo-welcome-deadline-2026-08-31',
    statements: [
      `UPDATE promo_codes SET valid_until = '2026-08-31T15:00:00Z', updated_at = datetime('now')
       WHERE code COLLATE NOCASE IN ('WELCOME_PERSONAL', 'WELCOME_COUPLE', 'WELCOME_FAMILY')
         AND valid_until IS NULL`,
    ],
  },
  {
    // 전역 클론 슬롯 상한(공급자 보이스 최대 개수) + LRU 제거를 위한 컬럼 2종.
    //  - last_used_at: LRU 선정 기준인 '마지막 사용' 시각. updated_at 은 status 전환·프리뷰
    //    클레임·공유 토글 등 사용과 무관한 쓰기마다 갱신돼 LRU 신호로 부적합 → 전용 컬럼.
    //    TTS 합성 성공·캐시 히트·사전렌더 enqueue 시점에 갱신한다(voice-mutation/tts).
    //  - evicted_at: 상한 초과로 공급자(ElevenLabs) 보이스만 회수하고 우리 DB row + R2 원본은
    //    보존한 '슬롯 반납' 마커. 이 행은 elevenlabs_voice_id=NULL 이지만 deleted_at 은 NULL 을
    //    유지한다 — 그래야 TTL 스윕(audio-retention)이 원본을 계속 보존하고, 재요청 시 원본으로
    //    자동 재클론(F3)이 가능하다. 실제 삭제(deleted_at 세팅)와는 명확히 구분된다.
    //  - idx_voice_profiles_lru: 상한 초과 시 LRU 1건 선정(ORDER BY last_used_at, created_at) 가속.
    id: 75,
    name: 'voice-profiles-lru-eviction',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN last_used_at TEXT`,
      `ALTER TABLE voice_profiles ADD COLUMN evicted_at TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_voice_profiles_lru
         ON voice_profiles (last_used_at, created_at)`,
    ],
  },
  {
    // F1/F3(Codex #602): evict 직전의 provider 보이스 id 를 보관한다 — TTS 캐시 키가 provider
    // voice id 를 포함하므로, evict된 프로필도 이 값으로 기존 생성 오디오 캐시를 프로브해
    // 히트 시 재클론 없이 서빙할 수 있다(불필요한 외부 등록·연쇄 eviction 방지).
    id: 76,
    name: 'voice-profiles-evicted-provider-voice-id',
    statements: [`ALTER TABLE voice_profiles ADD COLUMN evicted_provider_voice_id TEXT`],
  },
  {
    // 출시 전 제거된 캐릭터/성장 기능의 잔재 테이블 정리. characters.user_id 가
    // users FK 로 남아 있어 계정 영구파기(account purge)가 FOREIGN KEY constraint 로
    // 실패하고 있었다(파기 cron 이 매 틱 실패 반복). 자식(FK→characters)부터 지운다.
    id: 77,
    name: 'drop-removed-character-tables',
    statements: [
      `DROP TABLE IF EXISTS character_xp_logs`,
      `DROP TABLE IF EXISTS character_stats`,
      `DROP TABLE IF EXISTS streak_achievements`,
      `DROP TABLE IF EXISTS characters`,
    ],
  },
  {
    // 웰컴 프로모 시드 폐기 — 실운영 프로모 코드명은 공개 레포 소스에 두지 않는다.
    // 코드 발급/관리는 /admin/promo 콘솔(운영 데이터)로만 한다(redemption_group 지정 가능).
    // #72 시드는 이미 적용된 원장(불변)이라 본문을 고칠 수 없으므로, 새 DB 재구축 시
    // #72 가 심는 구이름 3종을 여기서 걷어낸다. 운영 DB 처럼 이미 다른 이름으로 바꿔
    // 운영 중인 행(구이름 불일치)은 건드리지 않는다.
    id: 78,
    name: 'promo-welcome-retire-seeded-codes',
    statements: [
      // 리딤 이력이 없는 시드 행은 제거(신규 DB 경로). 이력이 있으면 웰컴 1회 규칙이
      // promo_code_id 조인으로 이어지므로 행을 지우지 않고 아래에서 비활성화만 한다.
      `DELETE FROM promo_codes
       WHERE code COLLATE NOCASE IN ('WELCOME_PERSONAL', 'WELCOME_COUPLE', 'WELCOME_FAMILY')
         AND id NOT IN (SELECT promo_code_id FROM promo_code_redemptions)`,
      `UPDATE promo_codes SET is_active = 0, updated_at = datetime('now')
       WHERE code COLLATE NOCASE IN ('WELCOME_PERSONAL', 'WELCOME_COUPLE', 'WELCOME_FAMILY')`,
    ],
  },
  {
    // 사장(死藏) 스키마 일괄 정리 (2026-07 감사).
    //  - notes(#18)·voice_speakers(#4): 기능 제거 후 INSERT 경로가 사라져 영구 공백 —
    //    friendships·gifts(#1): /friend·/gift 라우트가 클라 미호출 유령 기능이라 라우트째
    //    삭제. dub_jobs(#3): 더빙 파이프라인 미완성(처리기 전무·클라 미호출)이라 스텁 제거.
    //    인덱스는 DROP TABLE 이 함께 지우지만 _kst 뷰(#46)는 아니므로 명시 DROP.
    //  - users.picture: 구글 프로필 사진 URL 을 저장·서빙했지만 소비 UI 가 없다(미사용 PII).
    //  - users.last_active_at: 유일한 갱신 지점이 죽은 GET /user/me 라 한 번도 기록된 적
    //    없는 컬럼. 라우트와 함께 제거.
    //  - users_kst 뷰가 last_active_at 를 명시 참조하므로 #50 전례대로 뷰를 떨군 뒤
    //    DROP COLUMN 하고 해당 _kst 컬럼 없이 재생성한다. 재실행 시 'no such column'/
    //    'no such view' 는 idempotent 로 무시된다.
    //  - 캐릭터 _kst 뷰 4종(character_stats_kst 등)도 함께 DROP: #77 이 캐릭터 테이블만
    //    지우고 이 뷰들을 남겨 깨진(dangling) 뷰가 됐는데, libSQL(Turso)의 ALTER TABLE
    //    DROP COLUMN 은 전체 스키마의 모든 뷰를 검증하다 이 깨진 뷰('no such table:
    //    character_stats')에 걸려 실패한다(로컬 libsql 은 관대해 통과). ALTER 전에 정리.
    id: 79,
    name: 'drop-dead-social-tables-and-user-columns',
    statements: [
      `DROP VIEW IF EXISTS "character_stats_kst"`,
      `DROP VIEW IF EXISTS "character_xp_logs_kst"`,
      `DROP VIEW IF EXISTS "characters_kst"`,
      `DROP VIEW IF EXISTS "streak_achievements_kst"`,
      `DROP VIEW IF EXISTS "notes_kst"`,
      `DROP VIEW IF EXISTS "voice_speakers_kst"`,
      `DROP VIEW IF EXISTS "friendships_kst"`,
      `DROP VIEW IF EXISTS "gifts_kst"`,
      `DROP VIEW IF EXISTS "dub_jobs_kst"`,
      `DROP TABLE IF EXISTS notes`,
      `DROP TABLE IF EXISTS voice_speakers`,
      `DROP TABLE IF EXISTS friendships`,
      `DROP TABLE IF EXISTS gifts`,
      `DROP TABLE IF EXISTS dub_jobs`,
      `DROP VIEW IF EXISTS "users_kst"`,
      `ALTER TABLE users DROP COLUMN picture`,
      `ALTER TABLE users DROP COLUMN last_active_at`,
      `CREATE VIEW IF NOT EXISTS "users_kst" AS SELECT *, datetime("created_at",'+9 hours') AS created_at_kst, datetime("updated_at",'+9 hours') AS updated_at_kst, datetime("deletion_requested_at",'+9 hours') AS deletion_requested_at_kst, datetime("deletion_purge_at",'+9 hours') AS deletion_purge_at_kst FROM "users"`,
    ],
  },
  {
    // alarms 인덱스 유실 복구 (성능 회귀).
    //  - #1(:198-201)·#5(:290-291)·#19(:487-488)이 만든 alarms 인덱스 8종이 #22·#23 의
    //    테이블 재작성(`DROP TABLE alarms` → RENAME)에 함께 소멸했고, 두 마이그레이션 모두
    //    재생성 문장을 넣지 않았다. 이후 추가된 idx_alarms_bucket(#54)만 남아, dev·prod
    //    실측 결과 alarms 의 인덱스는 (PK 자동인덱스, idx_alarms_bucket) 둘뿐이다.
    //    → 앱이 가장 자주 부르는 GET /api/alarm 을 포함해 모든 알람 조회가 SCAN alarms.
    //      (EXPLAIN QUERY PLAN 으로 dev·prod 양쪽 확인)
    //  - 재생성은 실제 쿼리 술어에 맞춰 4개만 만든다. user_id/target_user_id 단독 인덱스는
    //    복합 인덱스의 선행 컬럼으로 커버되므로 다시 만들지 않는다(쓰기 비용만 늘 뿐).
    //      · (user_id, is_active)        : 내 알람 목록 (alarm-query)
    //      · (target_user_id, is_active) : 나에게 온 가족 알람
    //      · (message_id)                : 메시지/스톡클립 정리 시 참조 알람 강등
    //      · (voice_profile_id)          : 목소리 삭제 시 참조 알람 강등
    id: 80,
    name: 'restore-alarms-indexes',
    statements: [
      'CREATE INDEX IF NOT EXISTS idx_alarms_user_active ON alarms(user_id, is_active)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_target_active ON alarms(target_user_id, is_active)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_message ON alarms(message_id)',
      'CREATE INDEX IF NOT EXISTS idx_alarms_voice_profile ON alarms(voice_profile_id)',
    ],
  },
  {
    // 운영 편의용 KST 뷰(#46) 전면 제거.
    //  - 런타임 코드가 `_kst` 뷰를 읽는 곳은 0곳이다(레포 전수 grep). 순수 조회 편의였다.
    //  - 대신 유지 비용이 계속 발생했다: (1) 컬럼을 하나 지울 때마다 뷰를 떨궜다 다시
    //    만들어야 하고(#50·#79), (2) libSQL 의 ALTER TABLE DROP COLUMN 은 스키마의 **모든
    //    뷰를 검증**하므로 참조 테이블이 사라진 뷰가 하나만 있어도 이후 모든 DROP COLUMN 이
    //    실패한다 — #77 이 캐릭터 테이블만 지우고 뷰를 남겨 #79 의 ALTER 가 실제로 깨졌다.
    //  - 아래 #82·#83 의 DROP COLUMN 이 통과하려면 이 정리가 선행돼야 한다.
    //  - KST 조회는 필요할 때 `datetime(col,'+9 hours')` 로 즉석 처리한다.
    id: 81,
    name: 'drop-kst-convenience-views',
    statements: [
      `DROP VIEW IF EXISTS "alarms_kst"`,
      `DROP VIEW IF EXISTS "email_verification_codes_kst"`,
      `DROP VIEW IF EXISTS "generated_audio_assets_kst"`,
      `DROP VIEW IF EXISTS "message_library_kst"`,
      `DROP VIEW IF EXISTS "messages_kst"`,
      `DROP VIEW IF EXISTS "pending_external_deletions_kst"`,
      `DROP VIEW IF EXISTS "plan_group_invites_kst"`,
      `DROP VIEW IF EXISTS "plan_group_members_kst"`,
      `DROP VIEW IF EXISTS "plan_groups_kst"`,
      `DROP VIEW IF EXISTS "plans_kst"`,
      `DROP VIEW IF EXISTS "push_tokens_kst"`,
      `DROP VIEW IF EXISTS "retained_billing_records_kst"`,
      `DROP VIEW IF EXISTS "store_transactions_kst"`,
      `DROP VIEW IF EXISTS "subscriptions_kst"`,
      `DROP VIEW IF EXISTS "tts_presets_kst"`,
      `DROP VIEW IF EXISTS "user_consents_kst"`,
      `DROP VIEW IF EXISTS "users_kst"`,
      `DROP VIEW IF EXISTS "voice_profile_relationships_kst"`,
      `DROP VIEW IF EXISTS "voice_profiles_kst"`,
      `DROP VIEW IF EXISTS "voice_uploads_kst"`,
      `DROP VIEW IF EXISTS "voucher_codes_kst"`,
      `DROP VIEW IF EXISTS "voucher_redemptions_kst"`,
      // #79 미적용 DB(prod)에서 먼저 만들어졌을 수 있는 폐기 테이블용 뷰까지 확실히 정리.
      `DROP VIEW IF EXISTS "dub_jobs_kst"`,
      `DROP VIEW IF EXISTS "friendships_kst"`,
      `DROP VIEW IF EXISTS "gifts_kst"`,
      `DROP VIEW IF EXISTS "notes_kst"`,
      `DROP VIEW IF EXISTS "voice_speakers_kst"`,
    ],
  },
  {
    // Apple/iOS 미운영 확정에 따른 DB 정리. 코드 경로는 선행 배포에서 제거됐다.
    //  - dev·prod 실측: users.apple_id, subscriptions.apple_* 전부 NULL(0건)이라 손실 없음.
    //  - 인덱스를 먼저 떨궈야 한다 — SQLite/libSQL 의 DROP COLUMN 은 그 컬럼을 참조하는
    //    인덱스가 남아 있으면 실패한다.
    //  - platform/provider 의 CHECK 리터럴은 이때 남겼다가 #88 에서 좁혔다.
    id: 82,
    name: 'drop-apple-identity-and-billing-columns',
    statements: [
      `DROP INDEX IF EXISTS idx_users_apple_id`,
      `DROP INDEX IF EXISTS idx_subscriptions_apple_transaction`,
      `DROP INDEX IF EXISTS idx_subscriptions_apple_original`,
      `ALTER TABLE users DROP COLUMN apple_id`,
      `ALTER TABLE subscriptions DROP COLUMN apple_transaction_id`,
      `ALTER TABLE subscriptions DROP COLUMN apple_original_transaction_id`,
      `ALTER TABLE subscriptions DROP COLUMN apple_product_id`,
    ],
  },
  {
    // 사장 컬럼·테이블 정리 (2026-07 감사). 전부 선행 배포에서 코드 참조를 끊었다.
    //  - alarms.speaker_id(#5): 참조 대상 voice_speakers 는 #79 에서 이미 DROP 됐고,
    //    Android 는 이 필드를 보낸 적이 없다(Retrofit 전수 0). dev·prod 모두 전 행 NULL.
    //    #5 가 만든 idx_alarms_speaker 는 #22·#23 의 테이블 재작성에 이미 소멸해 없다.
    //  - users.family_alarm_quiet_days/_start/_end(#29): #30 의 quiet_windows JSON 으로
    //    대체됐다. 남은 유일한 읽기는 windows 파싱 실패 시의 폴백이었고(그마저 상수 기본값과
    //    동일), dev·prod 모두 커스텀 값 0건이다. API 응답 필드는 windows[0] 에서 계속 파생된다.
    //  - voice_profiles.voice_gender/speech_formality(#53): speech_style(#66)로 대체돼
    //    읽기·쓰기 코드가 0곳이다.
    //  - voice_profiles.avatar_url(#1): 쓰기 경로가 없어 전 행 NULL, 읽기는 제거된 /library 뿐.
    //  - plan_group_invites(#9): 초대권 생성 경로가 앱에서 사라져(가족 공유는 voucher 코드로
    //    일원화) 생산자가 없다. dev·prod 0행.
    id: 83,
    name: 'drop-dead-alarm-user-and-voice-columns',
    statements: [
      `ALTER TABLE alarms DROP COLUMN speaker_id`,
      `ALTER TABLE users DROP COLUMN family_alarm_quiet_days`,
      `ALTER TABLE users DROP COLUMN family_alarm_quiet_start`,
      `ALTER TABLE users DROP COLUMN family_alarm_quiet_end`,
      `ALTER TABLE voice_profiles DROP COLUMN voice_gender`,
      `ALTER TABLE voice_profiles DROP COLUMN speech_formality`,
      `ALTER TABLE voice_profiles DROP COLUMN avatar_url`,
      `DROP TABLE IF EXISTS plan_group_invites`,
    ],
  },
  {
    // 내 알람용 오디오를 R2 에 올려 두던 경로(POST /alarm/source) 제거에 따른 정리.
    //  - 내 알람의 녹음/파일은 생성 후 폰에 남으므로 서버 보관이 필요 없고, 가족에게
    //    보내는 음성은 voice_uploads → messages.audio_url 이라는 별도 배관을 쓴다.
    //    이 제3의 경로는 어떤 클라이언트도 호출한 적이 없어 dev·prod 모두 0건이었다.
    //  - R2 에 계속 보관해야 하는 것은 보이스클론/시스템 보이스로 미리 합성한 기본
    //    알람음(messages.is_preset=1)뿐이고, 그건 audio-retention 의 preset 가드가 지킨다.
    //  - alarms 의 두 컬럼은 인덱스가 없어 그대로 DROP COLUMN 이 통과한다.
    id: 84,
    name: 'drop-raw-alarm-audio-upload-path',
    statements: [
      `ALTER TABLE alarms DROP COLUMN raw_audio_url`,
      `ALTER TABLE alarms DROP COLUMN raw_audio_duration_ms`,
      `DROP TABLE IF EXISTS raw_alarm_uploads`,
    ],
  },
  {
    // #79 되돌림 복구용. dev DB 에만 #79(users.picture/last_active_at DROP)를 먼저
    // 적용해 놓고 이 브랜치를 아직 배포하지 않은 동안, 배포돼 있던 develop 코드가
    // 아직 u.picture 를 SELECT 해서 GET /family/groups/current 가 500 을 냈다
    // ("Failed to load shared plan data" 배너). 응급으로 dev DB 에 두 컬럼을
    // 되살려 뒀으므로, 이 브랜치가 배포될 때 다시 떨궈 최종 상태를 맞춘다.
    //
    // 이미 #79 로 정리된 DB(prod 포함)에서는 'no such column' 이 나고
    // isIdempotentDDLError 가 무시한다 — 어느 환경에서 실행돼도 결과는 같다.
    id: 85,
    name: 'redrop-users-picture-and-last-active-at',
    statements: [
      `ALTER TABLE users DROP COLUMN picture`,
      `ALTER TABLE users DROP COLUMN last_active_at`,
      // 같은 사고의 나머지 절반. dev DB 에만 #79 를 먼저 적용해 이 5개 테이블을 지웠는데,
      // 배포돼 있던 develop 코드의 DELETE /voice/:id 캐스케이드가 아직 이들을 참조해
      // 'no such table: notes' 로 500 이 났다(목소리 삭제 실패). dev DB 에 빈 테이블로
      // 되살려 응급 복구했으므로, 이 브랜치가 배포될 때 다시 떨궈 최종 상태를 맞춘다.
      // 이미 #79 로 정리된 DB(prod 포함)에서는 아무것도 하지 않는다.
      `DROP TABLE IF EXISTS notes`,
      `DROP TABLE IF EXISTS voice_speakers`,
      `DROP TABLE IF EXISTS friendships`,
      `DROP TABLE IF EXISTS gifts`,
      `DROP TABLE IF EXISTS dub_jobs`,
    ],
  },
  {
    // Codex #647 P2: 이 수정 이전에 '해지로 반납된' 클론 행 복구.
    //
    // 옛 releaseClonedVoicesForUser 는 elevenlabs_voice_id 만 NULL 로 비우고 evicted_at 을
    // 안 찍었다. tts.ts 의 복구 게이트는 `provider voice id 없음 AND evicted_at 있음` 이라,
    // 그 행들은 3일 보관 안에 다시 구독해도 재클론 경로를 못 타고 NO_VOICE_ID 로 떨어진다 —
    // 재클론에 쓸 원본(voice_uploads)은 멀쩡히 남아 있는데도. main 은 자동 배포라 이미
    // 그 상태인 행이 dev/prod 에 남아 있을 수 있어 한 번 훑어 표식을 채운다.
    // 옛 provider id 는 남아 있지 않으므로, 표식만 채우면 tts.ts 의 '프로브할 옛 id 가 없는
    // evict 행' 분기가 곧바로 재클론한다(마이그레이션 76 이전 evict 분과 같은 취급).
    //
    // 대상은 세 조건으로 좁힌다 — 클론이 있던 적 없는 행이 잘못 되살아나지 않게:
    //  - EXISTS voice_uploads: 재클론에 쓸 원본이 실제로 남아 있는 행만.
    //  - is_system = 0: 기본(시스템) 목소리는 애초에 evict/재클론 대상이 아니다. 지금은
    //    원본 업로드가 없어 위 조건에도 안 걸리지만, 슬롯 카운트·LRU 후보 쿼리와 같은
    //    가드를 함께 둬서 시드 방식이 바뀌어도 딸려오지 않게 한다(voice-slots.ts 와 동일).
    //  - status = 'ready': voice id 는 ready 로 전환될 때만 채워지므로, ready 인데 지금
    //    비어 있다 = 나중에 누가 비웠다는 뜻. 진행 중(processing)·실패(failed: 슬롯 부족
    //    회수분 등)은 되살리면 안 되는 행이라 제외한다.
    //  - deleted_at IS NULL: 이미 지운 행 제외.
    // 값은 실제 반납 시각인 updated_at 을 쓴다(그 UPDATE 가 이 행의 마지막 쓰기였다).
    id: 86,
    name: 'backfill-evicted-at-for-released-clones',
    statements: [
      `UPDATE voice_profiles
          SET evicted_at = COALESCE(updated_at, datetime('now'))
        WHERE elevenlabs_voice_id IS NULL
          AND evicted_at IS NULL
          AND deleted_at IS NULL
          AND status = 'ready'
          AND COALESCE(is_system, 0) = 0
          AND EXISTS (
            SELECT 1 FROM voice_uploads vu WHERE vu.voice_profile_id = voice_profiles.id
          )`,
    ],
  },
  {
    // tts_presets 정리. '10테마 개별선택'(기상·점심·퇴근·밤·건강·공부·응원·사랑·약·운동) 시절의
    // 원격 문구 테이블인데, 지금 제품의 문구는 기본값(greeting)·날씨·약(무료) / +운세·사랑(유료)
    // 뿐이고 그 문구는 stock-clips.ts 가 단일 출처다. 남은 10행 중 실제로 읽히던 건
    // medication 하나였고 그마저 확정 대사와 문구가 달라(반말 옛 버전) 버킷 미완성 폴백에서만
    // 톤이 튀는 원인이었다. 코드 경로(lib/tts-presets.ts)와 함께 제거한다.
    id: 87,
    name: 'drop-tts-presets',
    statements: [
      `DROP INDEX IF EXISTS idx_tts_presets_order`,
      `DROP TABLE IF EXISTS tts_presets`,
    ],
  },
  {
    // 허용값을 실제 운영 범위로 좁힌다. Apple(iOS 앱·StoreKit)과 국내 PG(PortOne)는 도입하지
    // 않기로 확정했고 결제는 Google Play 인앱결제 단일 경로다.
    //   - push_tokens.platform: 'ios' 제거 (등록할 iOS 클라이언트가 없다)
    //   - store_transactions.provider: 'apple'·'portone' 제거
    // #82 는 이 CHECK 리터럴을 "쓰지 않는 값을 남겨두는 비용은 0" 이라며 남겼는데, 비용이
    // 0 이 아니었다 — 스키마를 읽고 미지원 결제 경로가 있다고 적은 문서가 여러 곳 나왔다.
    // SQLite 는 CHECK 를 ALTER 할 수 없어 두 테이블을 재작성한다(#22 와 같은 방식).
    // 실측(2026-07-30 dev·prod): platform='ios' 0건, provider IN ('apple','portone') 0건,
    // push_tokens 의 users FK 고아 0건(FK 를 켠 채 복사해도 안전). 재작성 시 폐기값 행은
    // 새 CHECK 를 통과하지 못하므로 SELECT 에서 걸러낸다.
    //
    // **atomic 필수**: 임시 테이블 복사 → 원본 DROP → RENAME 은 중간에 끊기면 데이터가
    // 임시 테이블에만 남는다. 문장별 autocommit 으로 돌리면 재시도가 그 임시 테이블을
    // 지워 push_tokens(FCM 토큰 전량)·store_transactions(전자상거래법 5년 보존 원본)이
    // 복구 불가로 사라진다(Codex #659). 한 트랜잭션으로 묶어 실패 시 통째로 롤백한다.
    // PRAGMA foreign_keys 는 트랜잭션 안에서 무시되므로 쓰지 않는다 — 위 고아 0건 실측대로
    // FK 를 켠 채 복사해도 통과하고, 혹 위반이 생기면 롤백돼 데이터가 남는다.
    id: 88,
    name: 'narrow-push-platform-and-store-provider-checks',
    atomic: true,
    statements: [
      `CREATE TABLE push_tokens_v2 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        token TEXT NOT NULL,
        platform TEXT NOT NULL CHECK(platform IN ('android','web')),
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO push_tokens_v2 (id, user_id, token, platform, created_at, updated_at)
        SELECT id, user_id, token, platform, created_at, updated_at
        FROM push_tokens WHERE platform IN ('android','web')`,
      `DROP TABLE push_tokens`,
      `ALTER TABLE push_tokens_v2 RENAME TO push_tokens`,
      `CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_unique ON push_tokens(user_id, token)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_token ON push_tokens(token)`,
      `CREATE TABLE store_transactions_v2 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider = 'google'),
        provider_transaction_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        plan_key TEXT NOT NULL,
        subscription_id TEXT,
        expires_at TEXT,
        raw_payload TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO store_transactions_v2 (
        id, user_id, provider, provider_transaction_id, product_id, plan_key,
        subscription_id, expires_at, raw_payload, created_at
      ) SELECT
        id, user_id, provider, provider_transaction_id, product_id, plan_key,
        subscription_id, expires_at, raw_payload, created_at
      FROM store_transactions WHERE provider = 'google'`,
      `DROP TABLE store_transactions`,
      `ALTER TABLE store_transactions_v2 RENAME TO store_transactions`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_store_transactions_provider_tx
        ON store_transactions(provider, provider_transaction_id)`,
      `CREATE INDEX IF NOT EXISTS idx_store_transactions_user
        ON store_transactions(user_id, created_at DESC)`,
    ],
  },
  {
    // 정리 감사(2026-08-01, 문서는 지웠다 — git 이력) ① — 쿼리 플래너가 쓸 수 없거나
    // 상위 인덱스에 완전히 포함되는 인덱스를 걷는다. **인덱스만** 손대는 마이그레이션이라
    // 되돌리기가 CREATE INDEX 한 줄이고 데이터 손실이 0이다 — 그래서 컬럼 DROP(#90)과
    // 일부러 분리했다(롤백 단위를 다르게 두려는 것).
    //
    // 지우는 근거 두 갈래:
    //  (a) 중복 — UNIQUE 자동 인덱스나 상위 복합 인덱스의 선행 컬럼과 같아 선택지가 안 는다.
    //  (b) 무용 — 술어가 COALESCE(...) 로 감싸여 선행 컬럼이 표현식이 되거나(is_preset·
    //      is_draft), 그 컬럼을 술어로 쓰는 쿼리가 아예 없다(alarms.bucket_id).
    // 전 문장이 IF EXISTS/IF NOT EXISTS 라 SQL 자체가 멱등이다(atomic 불필요).
    id: 89,
    name: 'drop-redundant-indexes',
    statements: [
      // (a) 중복
      `DROP INDEX IF EXISTS idx_users_email`,
      `DROP INDEX IF EXISTS idx_plans_key`,
      `DROP INDEX IF EXISTS idx_voucher_codes_hash`,
      `DROP INDEX IF EXISTS idx_plan_group_members_group`,
      `DROP INDEX IF EXISTS idx_promo_redemptions_code`,
      `DROP INDEX IF EXISTS idx_voucher_redemptions_voucher`,
      `DROP INDEX IF EXISTS idx_voice_profiles_user`,
      `DROP INDEX IF EXISTS idx_voice_profile_relationships_user`,
      `DROP INDEX IF EXISTS idx_push_tokens_user`,
      // (b) 무용
      `DROP INDEX IF EXISTS idx_messages_stock`,
      `DROP INDEX IF EXISTS idx_voice_profiles_is_draft`,
      `DROP INDEX IF EXISTS idx_alarms_bucket`,
      // 반대로 없어서 풀스캔이던 것 하나를 채운다 — 구독 해지 경로가 subscription_id 로
      // store_transactions 를 훑는다(billing-cancel·billing-mutation).
      `CREATE INDEX IF NOT EXISTS idx_store_transactions_subscription
        ON store_transactions(subscription_id)`,
    ],
  },
  {
    // 정리 감사 ① — 쓰기만 하고 아무도 읽지 않는 컬럼을 걷는다.
    //
    // **되돌릴 수 없다**(컬럼 값이 사라진다). 그래서 넣은 것은 전부 다음 조건을 만족한다:
    //  1. src 전수 검색으로 SELECT/WHERE/ORDER BY 에 등장하지 않는다.
    //  2. nullable 이거나 DEFAULT 가 있다 — CI 가 워커(코드) 배포 → 마이그레이션 순으로
    //     돌아서 그 사이 '새 코드 + 옛 스키마' 창이 반드시 생기는데, 그때도 INSERT 가
    //     성공해야 한다. NOT NULL·무기본값 컬럼(generated_audio_assets 의 provider_voice_id·
    //     model_id·language, voice_uploads.size_bytes)은 이 창에서 500 이 나므로 뺐다.
    //  3. 인덱스가 참조하면 그 인덱스를 **먼저** 떨군다(아래 ledger 가 그 경우다).
    //     libSQL 은 인덱싱된 컬럼 DROP 을 거부한다.
    // atomic 은 붙이지 않는다 — 재실행 시 '이미 없는 컬럼' 관용이 살아 있어야 원장이
    // 어긋난 DB 도 복구된다(러너의 after-drop-column 가드가 진짜 실패는 따로 잡는다).
    id: 90,
    name: 'drop-dead-columns',
    statements: [
      `DROP INDEX IF EXISTS idx_voice_profile_change_ledger_profile`,
      `ALTER TABLE voice_profile_change_ledger DROP COLUMN voice_profile_id`,
      `ALTER TABLE message_library DROP COLUMN is_favorite`,
      `ALTER TABLE message_library DROP COLUMN received_at`,
      `ALTER TABLE generated_audio_assets DROP COLUMN category`,
      `ALTER TABLE generated_audio_assets DROP COLUMN size_bytes`,
      `ALTER TABLE generated_audio_assets DROP COLUMN original_text`,
      // ⚠ messages.delivery_tags_json 은 실제로 읽는 별개 컬럼이다. 같이 지우지 말 것.
      `ALTER TABLE generated_audio_assets DROP COLUMN delivery_tags_json`,
      `ALTER TABLE promo_code_redemptions DROP COLUMN subscription_id`,
    ],
  },
  {
    /**
     * 우리가 발급한 적 없는 정책 버전으로 저장된 동의 기록을 **영구 격리**한다.
     *
     * 서버가 버전을 고정하기 전에는 클라가 보낸 값을 그대로 저장했다. 그래서 `999` 같은 행이
     * 남아 있을 수 있는데, 읽는 쪽 정규화(`sanitizeStoredPolicyVersion`)는 **그때그때의**
     * CURRENT_POLICY_VERSION 과 비교한다 — 지금은 무효지만 나중에 정책이 그 버전까지 올라가면
     * 그 행이 **다시 유효해져** 사용자가 본 적 없는 문서의 동의를 충족시킨다(Codex #660).
     *
     * 그래서 조건부 무효화에 기대지 않고 여기서 값을 지운다. 현재 문서 버전은 '4' 이고 서버는
     * 그보다 큰 값을 발급한 적이 없으므로, 4 를 넘는 행은 정의상 전부 위조·버그다.
     *
     * ⚠ **아래 `> 4` 는 이 마이그레이션을 쓰던 시점의 CURRENT_POLICY_VERSION 이다 — 문서
     * 버전을 올려도 여기를 따라 올리지 말 것.** 마이그레이션은 append-only 라 한 번 돈 것을
     * 고쳐도 다시 돌지 않고, 값을 올리면 **정상적으로 5 로 기록된 동의가 새 DB 에서만 0 이
     * 되어** 그 사람들만 재동의를 받게 된다. 새로 걸러 낼 값이 생기면 새 id 를 추가한다.
     * 행 자체(누가·언제·동의했는지)는 남기고 **버전만 '0'(=모름)** 으로 바꾼다 — 어느 문서를
     * 보고 동의했는지 알 수 없다는 게 사실이고, 0 은 어떤 최소 버전도 만족하지 못해 재동의를
     * 받게 된다. 숫자가 아닌 값은 이미 0 으로 읽히므로 건드리지 않는다.
     */
    id: 91,
    name: 'quarantine-future-policy-version-consents',
    statements: [
      `UPDATE user_consents
          SET policy_version = '0'
        WHERE policy_version GLOB '[0-9]*'
          AND CAST(policy_version AS INTEGER) > 4`,
    ],
  },
  {
    /**
     * 수신자 쪽 '이 알람은 이제 없다' 기록에 **이유**를 붙인다.
     *
     * 지금까지는 `declined` 하나뿐이라 "수신자가 그만받기를 눌렀다" 만 표현할 수 있었다.
     * 그런데 발신자가 **탈퇴**하면 그 사람의 알람 행이 통째로 지워지는데, 기록이 없으니
     * 수신자 기기는 '보낸 사람이 알람 하나를 지웠다'(=남긴다)와 구분하지 못해 **탈퇴한
     * 사람의 복제 목소리가 계속 울린다.** 음성 생체정보 파기 요구와 정면으로 어긋난다.
     *
     * 둘의 처리는 다르다: 그만받기는 알람을 지우고, 탈퇴/철회는 **목소리만 걷어내고 알람은
     * 남긴다**(기대고 자던 알람이 남의 사정으로 사라져 못 일어나는 일이 없게).
     */
    id: 92,
    name: 'alarm-recipient-state-revoked',
    statements: [
      `ALTER TABLE alarm_recipient_state ADD COLUMN revoked INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    /**
     * 발신자가 **알람을 먼저 지운 뒤** 탈퇴하는 경로를 위한 보낸이 표식.
     *
     * 탈퇴 시 철회 기록은 `alarms` 행을 훑어 만든다. 그런데 발신자가 그 알람을 먼저
     * 지웠으면 훑을 행이 없다 — 수신자 기기는 (설계대로) 알람을 그대로 들고 있는데,
     * 그 안의 복제 목소리를 걷어낼 근거가 영영 사라진다.
     *
     * 그래서 보낸 알람을 지울 때 (alarm_id, recipient) 표식을 남기고 보낸이를 적어 둔다.
     * `declined=0, revoked=0` 이라 그때는 아무 효력이 없고(수신자 알람은 그대로 남는다),
     * 나중에 그 보낸이가 탈퇴할 때 이 행이 `revoked=1` 로 바뀐다.
     *
     * 탈퇴 처리는 플래그를 세우면서 **이 컬럼을 NULL 로 지운다** — 철회 사실만 남기고
     * 탈퇴자의 식별자는 남기지 않는다(개인정보보호법 제21조).
     */
    id: 93,
    name: 'alarm-recipient-state-sender',
    statements: [`ALTER TABLE alarm_recipient_state ADD COLUMN sender_user_id TEXT`],
  },
  {
    /**
     * push_tokens.platform CHECK 에 'ios' 를 되돌린다.
     *
     * #88 이 iOS 미운영을 이유로 CHECK 를 `('android','web')` 로 좁혔는데, iOS 앱을
     * 되살리면서 **DB 가 iOS 토큰 등록을 거절하는** 상태가 됐다. 이게 막히면 가족 알람·
     * 목소리 공유·목소리 철회 신호를 iOS 기기가 하나도 못 받는다.
     *
     * SQLite/libSQL 은 CHECK 제약을 ALTER 로 못 고쳐서 테이블 재작성이 유일한 방법이다.
     * #88 과 같은 방식이되 **필터 없이 전 행을 옮긴다** — 좁힐 때와 달리 넓히는
     * 방향이라 버릴 행이 없다. 기존 android/web 토큰은 그대로 보존된다.
     *
     * 인덱스는 **지금 살아 있는 2개만** 다시 만든다. `idx_push_tokens_user` 는 #89 가
     * 중복이라고 지운 것이라(`idx_push_tokens_unique` 의 선두 컬럼이 user_id) 여기서
     * 되살리면 그 정리를 무효화한다.
     */
    id: 94,
    name: 'restore-ios-push-platform',
    atomic: true,
    statements: [
      `CREATE TABLE push_tokens_v3 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        token TEXT NOT NULL,
        platform TEXT NOT NULL CHECK(platform IN ('ios','android','web')),
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO push_tokens_v3 (id, user_id, token, platform, created_at, updated_at)
        SELECT id, user_id, token, platform, created_at, updated_at FROM push_tokens`,
      `DROP TABLE push_tokens`,
      `ALTER TABLE push_tokens_v3 RENAME TO push_tokens`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_unique ON push_tokens(user_id, token)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_token ON push_tokens(token)`,
    ],
  },
  {
    /**
     * Sign in with Apple 을 위해 users.apple_id 를 되돌린다.
     *
     * #82 가 "iOS 미운영" 을 이유로 떨궜던 것(그때 dev·prod 실측 0건이라 손실은 없었다)을
     * 같은 정의로 되살린다 — 부분 UNIQUE 인덱스라 NULL 인 행끼리는 충돌하지 않으므로
     * 기존 안드로이드·이메일 계정에는 아무 영향이 없다.
     *
     * App Store 심사 규정상 소셜 로그인(구글)이 있으면 Sign in with Apple 은 **필수**라
     * 선택지가 아니다.
     */
    id: 95,
    name: 'restore-apple-identity',
    statements: [
      `ALTER TABLE users ADD COLUMN apple_id TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_apple_id
        ON users(apple_id)
        WHERE apple_id IS NOT NULL`,
    ],
  },
  {
    /**
     * Apple 결제(StoreKit 2)를 위한 스키마 복구. #82 가 떨궜던 것을 같은 정의로 되살리고,
     * #88 이 `provider = 'google'` 로 좁혀 둔 store_transactions CHECK 를 넓힌다.
     *
     * store_transactions 는 CHECK 변경이라 테이블 재작성이 필요하다(#88·#94 와 같은 방식).
     * **넓히는 방향이라 필터 없이 전 행을 옮긴다** — 기존 구글 결제 이력은 그대로 보존된다.
     * 인덱스 3개를 모두 되살린다: #88 이 만든 provider_tx·user 둘과 #89 가 추가한
     * subscription 하나(구독 해지 경로가 subscription_id 로 훑는다).
     *
     * subscriptions 의 apple 컬럼 3개는 ALTER ADD COLUMN 이라 append-only 다:
     *   - apple_transaction_id: 결제 단위 ID. 멱등 lookup 키.
     *   - apple_original_transaction_id: 자동 갱신 구독의 원본 구매 ID.
     *   - apple_product_id: SKU (com.alarmtalk.app.personal_monthly 등)
     *
     * ⚠ 기존 구글 경로는 건드리지 않는다. provider 를 좁히던 CHECK 만 넓히는 것이라
     * 구글 결제 코드·데이터는 그대로 동작한다.
     */
    id: 96,
    name: 'restore-apple-billing',
    atomic: true,
    statements: [
      `ALTER TABLE subscriptions ADD COLUMN apple_transaction_id TEXT`,
      `ALTER TABLE subscriptions ADD COLUMN apple_original_transaction_id TEXT`,
      `ALTER TABLE subscriptions ADD COLUMN apple_product_id TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_apple_transaction
        ON subscriptions(apple_transaction_id)
        WHERE apple_transaction_id IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_subscriptions_apple_original
        ON subscriptions(apple_original_transaction_id)
        WHERE apple_original_transaction_id IS NOT NULL`,
      `CREATE TABLE store_transactions_v3 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider IN ('apple','google')),
        provider_transaction_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        plan_key TEXT NOT NULL,
        subscription_id TEXT,
        expires_at TEXT,
        raw_payload TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `INSERT INTO store_transactions_v3 (
        id, user_id, provider, provider_transaction_id, product_id, plan_key,
        subscription_id, expires_at, raw_payload, created_at
      ) SELECT
        id, user_id, provider, provider_transaction_id, product_id, plan_key,
        subscription_id, expires_at, raw_payload, created_at
      FROM store_transactions`,
      `DROP TABLE store_transactions`,
      `ALTER TABLE store_transactions_v3 RENAME TO store_transactions`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_store_transactions_provider_tx
        ON store_transactions(provider, provider_transaction_id)`,
      `CREATE INDEX IF NOT EXISTS idx_store_transactions_user
        ON store_transactions(user_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_store_transactions_subscription
        ON store_transactions(subscription_id)`,
    ],
  },
  {
    /**
     * 탈퇴 시 애플 연결을 끊기 위한 refresh token 보관.
     *
     * ⚠ **애플 심사 지침 5.1.1(v) 요구사항이다.** 계정 삭제를 제공하는 앱은 Sign in with
     * Apple 연결도 함께 끊어야 한다. 안 끊으면 탈퇴한 사용자의 기기 '설정 → Apple 계정 →
     * 암호 및 보안 → Apple로 로그인' 목록에 우리 앱이 **영원히 남는다** — 지웠다고 믿는
     * 사용자에게 거짓말이 되고, 심사에서 반려된다.
     *
     * 왜 이 값이어야 하나: 애플의 `/auth/revoke` 는 폐기할 토큰을 요구하는데, 로그인
     * 시점의 `id_token` 으로는 못 한다. `authorization_code` 는 5분·1회용이라 저장해 둘
     * 수도 없다. 그래서 로그인 순간에 refresh token 으로 바꿔 이 컬럼에 넣어 둔다.
     */
    id: 97,
    name: 'apple-refresh-token-for-revocation',
    statements: [`ALTER TABLE users ADD COLUMN apple_refresh_token TEXT`],
  },
  {
    /**
     * 아무도 설정한 적 없는 '설정 불가능 시간' 을 지운다.
     *
     * ⚠ 마이그레이션 30 이 이 컬럼을 `DEFAULT '[{"days":[1,2,3,4,5],...09:00~18:30}]'`
     * 로 만들었다. 그래서 **가입만 하면 평일 낮에 가족 알람이 막혔다** — 받는 사람은
     * 자기가 막아 둔 줄 모르고, 보내는 사람은 왜 못 보내는지 모른다. 방해금지는
     * 사용자가 **명시적으로 켜는** 기능이라는 것이 2026-08-08 결정이다.
     *
     * ⚠ **정확히 그 기본값인 행만** 비운다. 사용자가 직접 만든 창은 값이 다르므로
     * 건드리지 않는다 — 공백까지 같은 문자열만 대상이라 오탐이 없다.
     * (SQLite 는 컬럼 DEFAULT 를 바꿀 수 없어 새 행은 여전히 저 값으로 생기지만,
     *  읽는 쪽이 그 값을 만들어 내지 않게 바꿨고 가입 응답도 빈 목록을 준다.)
     */
    id: 98,
    name: 'clear-auto-added-family-quiet-windows',
    statements: [
      `UPDATE users
          SET family_alarm_quiet_windows = '[]'
        WHERE family_alarm_quiet_windows = '[{"days":[1,2,3,4,5],"start":"09:00","end":"18:30"}]'`,
    ],
  },
  {
    /**
     * 오디오 TTL 스윕이 `messages` 를 **행마다 풀스캔**하던 것을 막는다.
     *
     * 스윕 쿼리(`lib/audio-retention.ts`)는 만료 후보마다
     * `NOT EXISTS (SELECT 1 FROM alarms a JOIN messages m ON m.id = a.message_id
     *              WHERE m.audio_url = 'r2://' || g.audio_object_key)`
     * 를 돈다. `messages.audio_url` 에 인덱스가 없어 후보 하나당 messages 전체를
     * 훑었다 — 데이터가 늘수록 곱으로 느려진다.
     *
     * ⚠ **이게 느려지면 탈퇴자 목소리 파기까지 같이 멈춘다.** 스윕은 같은 크론
     * 사이클에서 외부 삭제 큐를 함께 처리하므로, 여기서 시간을 다 쓰면 파기가
     * 밀린다 — 개인정보 파기 약속이 걸린 자리다.
     *
     * 인덱스 추가는 되돌리기가 `DROP INDEX` 한 줄이라 데이터 손실이 0 이다.
     */
    id: 99,
    name: 'index-audio-retention-sweep',
    statements: [
      `CREATE INDEX IF NOT EXISTS idx_messages_audio_url ON messages(audio_url)`,
      `CREATE INDEX IF NOT EXISTS idx_generated_audio_assets_created
         ON generated_audio_assets(created_at)`,
    ],
  },
  {
    id: 100,
    name: 'index-missing-lookup-columns',
    // 실제 스키마(마이그레이션 전량 적용)와 코드의 SQL 을 대조해 **필터로 쓰이는데
    // 인덱스가 없는** 컬럼만 골랐다(2026-08-10). 인덱스만 만드는 append-only 라
    // 되돌릴 수 없는 DDL 이 없고 기존 행도 건드리지 않는다.
    //
    // 뽑을 때 걸러낸 것들 — 이미 복합 인덱스가 덮고 있어 넣지 않았다:
    //   store_transactions.provider_transaction_id → 조회가 항상 `provider = ? AND ...`
    //     이라 `idx_store_transactions_provider_tx(provider, provider_transaction_id)` 가 탄다.
    //   promo_code_redemptions(promo_code_id, user_id) 조회 → 기존 UNIQUE 인덱스가 덮는다.
    //   plans 를 가리키는 *_plan_id → plans 는 행이 몇 개뿐이라 인덱스 이득이 없다.
    statements: [
      // 그룹 플랜의 핵심 조인. 한도 계산·그룹 전파·바우처 사용에서 매번 탄다.
      `CREATE INDEX IF NOT EXISTS idx_subscriptions_plan_group
         ON subscriptions(plan_group_id)`,
      // 결제 이벤트(RTDN)·만료 크론이 발급 구독으로 바우처를 되짚는다.
      `CREATE INDEX IF NOT EXISTS idx_voucher_codes_issuer_subscription
         ON voucher_codes(issuer_subscription_id)`,
      // UNIQUE(user_id, voice_profile_id) 는 **user_id 가 앞**이라 프로필 단독 조회를
      // 못 탄다. tts 요청 경로에서 쓰인다.
      `CREATE INDEX IF NOT EXISTS idx_voice_profile_relationships_profile
         ON voice_profile_relationships(voice_profile_id)`,
      // 목소리 삭제·복구가 업로드 원본을 프로필로 찾는다.
      `CREATE INDEX IF NOT EXISTS idx_voice_uploads_profile
         ON voice_uploads(voice_profile_id)`,
      // 유료 만료 정리·스톡 클립 조회가 소유자로 큐를 훑는다(기존 인덱스는 status 가 앞).
      `CREATE INDEX IF NOT EXISTS idx_voice_prerender_queue_owner
         ON voice_prerender_queue(owner_user_id)`,
      // 프로모 이력 조회가 사용자 단독으로 거른다(UNIQUE 는 promo_code_id 가 앞).
      `CREATE INDEX IF NOT EXISTS idx_promo_redemptions_user
         ON promo_code_redemptions(user_id)`,
    ],
  },
  {
    id: 101,
    name: 'voice-prerender-replace-mode',
    // 목소리 **교체**(같은 프로필의 음원만 갈아끼우기)를 위한 append-only 컬럼 하나.
    //
    // 지금까지 등록은 "새 프로필을 만들고 옛 것을 지운다" 였다. 지우는 순간 그 목소리를
    // 쓰던 알람이 기본 알람음으로 떨어진다 — 사용자가 없애고 싶어 한 동작이다.
    // 교체는 프로필 id·message id 를 **그대로 두고** 오디오 실체만 덮어쓰므로 알람이
    // 아무것도 눈치채지 못한다.
    //
    // 큐가 이 회차를 '재렌더' 로 알아야 `generateStockClip` 이 기존 preset 을 no-op 로
    // 건너뛰지 않고 **UPDATE** 한다. 기본값 0 이라 기존 행은 지금과 똑같이 동작한다.
    statements: [
      `ALTER TABLE voice_prerender_queue ADD COLUMN refresh_existing INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: 102,
    name: 'alarm-recipient-state-voice-ref',
    // **받은 알람이 어느 목소리를 쓰는지 서버가 기억하는 유일한 자리.**
    //
    // 수신 확인(`POST /alarm/:id/received`)이 끝나면 `alarms` 행을 지운다 — 전달이
    // 끝났고 아무도 그 행을 읽지 않기 때문이다. 그런데 그러고 나면 발신자가 나중에
    // **목소리를 지웠을 때** 어느 수신 알람을 걷어내야 하는지 알 방법이 사라진다.
    // 그래서 지우기 직전에 목소리 id 를 이 tombstone 에 옮겨 적는다.
    //
    // ⚠ **클론(비-system)만 적는다.** 스톡 목소리는 없어지지 않으므로 적을 이유가 없고,
    // 적어 두면 "이 알람은 걷어낼 것이 있다" 는 잘못된 근거가 된다.
    // 값은 revoke 하는 순간 NULL 로 지운다 — 소비하고 나면 남길 이유가 없다.
    statements: [`ALTER TABLE alarm_recipient_state ADD COLUMN voice_profile_id TEXT`],
  },
  {
    id: 103,
    name: 'alarm-recipient-state-sender-voice-upload',
    // `family-voice`의 실제 음원은 messages.voice_profile_id가 아니라 발신자의 직접 업로드다.
    // 수신 확인 뒤 alarms/messages가 없어져도 탈퇴·음성 동의 철회 시 그 녹음만 걷어내도록
    // tombstone에 출처 종류를 남긴다. sender_user_id는 #93 컬럼을 그대로 쓴다.
    statements: [
      `ALTER TABLE alarm_recipient_state
         ADD COLUMN sender_voice_upload INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: 104,
    name: 'alarm-delivery-version',
    // 같은 발신자가 같은 수신자·시각으로 다시 보내면 알람 id는 유지되고 내용만 교체된다.
    // 구버전 다운로드가 늦게 끝나도 신버전 행을 ACK로 지우지 못하게 전달 세대를 구분한다.
    // 기존 행은 새 전달 세대의 UUID와 구별되는 32자리 hex로 채워, 적용 표식이 없던 구형
    // 클라이언트가 이 세대만 안전하게 부트스트랩할 수 있게 한다.
    statements: [
      `ALTER TABLE alarms ADD COLUMN delivery_version TEXT`,
      `UPDATE alarms SET delivery_version = lower(hex(randomblob(16)))
        WHERE target_user_id IS NOT NULL AND delivery_version IS NULL`,
    ],
  },
  {
    id: 105,
    name: 'alarm-recipient-state-custom-voice',
    // 전달이 끝난 custom 음원은 alarms 행이 없어 목소리 교체 때 preset 과 구분할 수 없다.
    // preset 은 같은 message id로 재렌더하지만 custom 은 재생성하지 않으므로, ACK 직전에
    // 이 한 비트만 tombstone에 남겨 교체 시 custom 캐시만 정확히 철회한다.
    statements: [
      `ALTER TABLE alarm_recipient_state
         ADD COLUMN custom_voice INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: 106,
    name: 'voice-profile-custom-audio-invalidated-at',
    // **제자리 교체는 프로필 id 를 그대로 재사용한다.** 그래서 클라의 '접근 가능 목소리
    // 목록 대조'로는 교체를 절대 감지할 수 없고, 본인 소유 알람은 pull 대상도 아니다.
    // 푸시(voice_access_revoked + voiceProfileId)는 즉시성만 맡는다 — best-effort 라
    // 오프라인·강제종료에서 조용히 버려지므로, **정확성을 맡을 표식**이 따로 필요하다.
    //
    // ⚠ `updated_at` 으로 대신하지 말 것. 이름 변경·공유 토글도 그 값을 올리므로,
    // 그걸 기준으로 강등하면 **이름만 바꿔도** 직접 입력 알람이 되돌릴 수 없이 사라진다.
    //
    // 백필하지 않는다(NULL 유지) — 값을 채우면 기존 설치가 첫 조회에서 전부 '방금 교체됨'
    // 으로 읽는다.
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN custom_audio_invalidated_at TEXT`,
    ],
  },
  {
    id: 107,
    name: 'targeted-alarm-slots',
    // **재전송이 같은 알람을 덮어쓰려면 슬롯 신원이 전달보다 오래 살아야 한다.**
    //
    // `claimTargetedAlarmSlot` 은 (발신자·수신자·시각) 으로 **살아 있는 alarms 행**을 찾아
    // 같은 알람 id 를 재사용한다. 그런데 수신 확인(`POST /alarm/:id/received`)이 그 행을
    // 지우므로, 확인이 끝난 뒤의 재전송은 슬롯을 못 찾고 **새 알람 id** 를 발급받는다 —
    // 수신자 기기에는 remoteAlarmId 가 다른 **두 번째 줄**이 생기고, 껐던 옛 줄은 영영
    // 울리지 않는 유령으로 남는다(2026-08-27 실기기 재현).
    //
    // 그래서 **id 하나만** 따로 남긴다. 생체 음원·문구는 예정대로 지운다 — 여기 남는 것은
    // 슬롯 신원뿐이라 「전달이 끝난 알람은 서버에서 지운다」와 충돌하지 않는다.
    statements: [
      `CREATE TABLE IF NOT EXISTS targeted_alarm_slots (
        sender_user_id TEXT NOT NULL,
        recipient_user_id TEXT NOT NULL,
        time TEXT NOT NULL,
        alarm_id TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (sender_user_id, recipient_user_id, time)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_targeted_alarm_slots_recipient
         ON targeted_alarm_slots(recipient_user_id)`,
      // ⚠ **이미 전달 중인 알람도 신원을 남겨 둔다**(2026-08-28 리뷰).
      // 빈 표로 시작하면, 배포 시점에 떠 있던 알람은 **수신 확인으로 지워지고 나서야**
      // 슬롯이 없는 상태가 된다 — 그 뒤의 재전송이 새 id 를 발급해, 이 마이그레이션이
      // 막으려던 중복 줄이 그대로 한 번 더 생긴다. 그래서 현재 발신 알람에서 슬롯을 채운다.
      // 같은 (발신자·수신자·시각)이 여럿이면 **가장 최근 것**이 그 슬롯의 주인이다.
      `INSERT INTO targeted_alarm_slots (sender_user_id, recipient_user_id, time, alarm_id, updated_at)
        SELECT a.user_id, a.target_user_id, a.time, a.id, datetime('now')
        FROM alarms a
        WHERE a.target_user_id IS NOT NULL AND a.user_id IS NOT NULL
          AND a.created_at = (
            SELECT MAX(b.created_at) FROM alarms b
            WHERE b.user_id = a.user_id AND b.target_user_id = a.target_user_id AND b.time = a.time
          )
        ON CONFLICT(sender_user_id, recipient_user_id, time) DO NOTHING`,
    ],
  },
  {
    id: 108,
    name: 'drop-unused-index-and-column',
    // 2026-09-02 구조 감사에서 **읽는 코드가 하나도 없다**고 확인된 것만 지운다.
    // 각 항목은 반증 단계를 거쳤다(조사 → "쓰는 곳을 찾아내려 애쓴다" → 살아남은 것만).
    // 전문은 그때의 구조 감사 문서였다(지웠다 — git 이력).
    //
    // ⚠ **여기 없는 것은 일부러 뺐다.**
    //  - `subscriptions` 의 apple 컬럼 3개: #82 가 뺐고 **#96 이 iOS 되살리기의 일부로
    //    의도적으로 되살렸다**(4주 전). 지금 지우면 같은 컬럼의 **세 번째 왕복**이다.
    //  - `users.deletion_requested_at`: 「탈퇴 신청 시각 = 처리 이력 증빙이므로 유지」가
    //    이미 문서화된 결정이다(`cleanup-audit-2026-08-01.md`). 개인정보보호법 21조 기산점.
    //  - `generated_audio_assets.model_id`/`language`, `voice_uploads.size_bytes`/
    //    `duration_ms`: **NOT NULL 이라 테이블 재작성이 필요하고**, 재작성을 건너뛰고
    //    DROP COLUMN 만 하면 `scripts/check-insert-not-null.py`(CI 필수 체크)가 빨개진다
    //    — 그 검사는 `DROP COLUMN` 을 추적하지 않는다. 별도 릴리스로 다룬다.
    statements: [
      // ① `generated_audio_assets.mime_type` — 캐시 히트마다 SELECT 해 놓고 버린다.
      //    `tts.ts` 가 `ga.mime_type` 을 고르지만 반환 객체에 넣지 않는다(직접 확인).
      //    재구성 가능: `voice-provider.ts` 가 outputFormat='mp3'/mimeType='audio/mpeg' 로
      //    하드코딩이라 audio_format→MIME 이 1:1 이다. DEFAULT 가 있어 1릴리스로 끝난다.
      //    ⚠ **읽는 곳만 보고 지울 뻔했다.** 쓰는 곳이 셋 살아 있었다(`tts.ts` 의 직접
      //    입력 합성, `stock-clips.ts` 의 클론 사전렌더·스톡 시딩). 같이 지웠다 —
      //    안 지웠으면 마이그레이션이 도는 순간 그 셋이 전부 500 이 된다.
      //    회귀 방지: `test/insert-columns-exist.test.ts`.
      `ALTER TABLE generated_audio_assets DROP COLUMN mime_type`,
      // ② `idx_voice_profiles_lru` — 주석이 광고하는 가속을 실제로는 못 한다.
      //    LRU 선정 쿼리가 `ORDER BY (last_used_at IS NULL) DESC, last_used_at ASC, created_at ASC`
      //    라 이 인덱스 순서와 맞지 않고, `last_used_at` 을 WHERE 술어로 쓰는 쿼리는 0건이며
      //    (나머지 3곳은 전부 `SET last_used_at = ...`), SELECT 하는 컬럼도 안 담아 커버링
      //    이득도 없다. 쓰기마다 유지 비용만 낸다.
      `DROP INDEX IF EXISTS idx_voice_profiles_lru`,
      // ③ `idx_voucher_codes_status` — status 가 선행 술어인 쿼리가 하나도 없다.
      //    `voucher_codes` 접근 21곳을 전수 확인했고 전부 id / code_hash /
      //    issuer_subscription_id / issuer_user_id 로 거른다(각각 다른 인덱스가 덮는다).
      //    게다가 3값짜리 저카디널리티라 있어도 도움이 안 된다.
      `DROP INDEX IF EXISTS idx_voucher_codes_status`,
    ],
  },
  {
    // 스톡 클립에 **운세·사랑**을 더한 데 맞춘 수렴형 무효화(#70 과 같은 패턴).
    // 확정 리터럴과 문구가 '다른' 시스템 preset 행만 지운다.
    //  - 앞선 36종은 글자 하나 바뀌지 않았으므로 dev/prod 에서 **0행 no-op** 다.
    //  - 새 8종은 아직 시딩된 적이 없다. 배포 후 `POST /api/admin/seed-stock-clips` 가
    //    (보이스 4 × 언어 3 × 새 문구 8) 을 채운다.
    //  - R2 오브젝트는 #70 과 마찬가지로 여기서 지우지 않는다(마이그레이션은 DB 전용).
    //
    // ⚠ **여기는 고치지 않는다 — 이미 dev 에 적용됐다**(2026-09-03 리뷰 7차).
    //   #110 은 같은 지적을 받아 「지우지 말고 은퇴」로 바꿨지만, 이 마이그레이션은
    //   `develop` 에 이미 올라가 dev DB 가 **옛 문장으로** 실행을 마쳤다. 본문을 고치면
    //   러너가 id 로만 기록하므로 **새 DB 와 dev 의 스키마가 갈라진다.**
    //   위 설계대로 이 회차는 **0행 no-op** 이라(문구가 바뀌지 않은 36종 + 아직 시딩된 적
    //   없는 8종) 실제로 지워지는 알람이 없고, 뒤이어 #110 이 전부 은퇴시킨다.
    id: 109,
    name: 'refresh-stock-clips-2026-09-02-script',
    statements: [
      // ⚠ #70 을 복사할 때 **이미 사라진 컬럼을 지우는 것**이 이 문장의 함정이다.
      //   #83 이 `speaker_id` 를, #84 가 `raw_audio_url`·`raw_audio_duration_ms` 를
      //   DROP 했다. 러너는 `no such column` 을 "이미 적용됨" 으로 삼키므로
      //   (`isIdempotentDDLError`) 죽은 문장도 **성공으로 기록되고 다시는 재시도되지
      //   않는다** — 배포는 초록불인데 알람 분리만 조용히 빠진다.
      //   `test/insert-columns-exist.test.ts` 가 최신 refresh 문장을 실제 스키마에서
      //   날것으로 돌려 이걸 잡는다.
      `UPDATE alarms
        SET mode = 'sound-only', wake_mode = 'sound_then_voice',
            message_id = NULL, voice_profile_id = NULL
        WHERE message_id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_09_02})`,
      `DELETE FROM message_library
        WHERE message_id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_09_02})`,
      `DELETE FROM generated_audio_assets
        WHERE message_id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_09_02})`,
      `DELETE FROM messages
        WHERE id IN (${STALE_STOCK_PRESET_SUBQUERY_2026_09_02})`,
    ],
  },
  {
    // 대사 전면 교체 + 카테고리 이름 변경(2026-09-02 사용자 확정본).
    //
    // ⚠ **이번엔 수렴형(텍스트 비교)이 아니라 전면 교체다.** #70·#109 는 "확정 문구와
    //   다른 것만" 고르는 방식이었는데, 이번에는 **대사를 전부 새로 썼으므로** 어차피
    //   전부가 대상이다(시스템·클론 양쪽).
    //
    // ⚠⚠ **지우지 말고 은퇴시킨다 — `retired_at`**(2026-09-03 리뷰 7차·8차).
    //   #70·#109 를 베껴 `DELETE FROM messages` + `UPDATE alarms SET message_id = NULL`
    //   로 썼다가 되돌렸다. 그 방식은 **세 가지를 한꺼번에 부순다**:
    //
    //   1. **되살릴 수 없는 알람이 생긴다.** 버킷 없이 스톡 클립 하나만 물린 **옛 행**
    //      (`bucketId` 를 행에 적기 전에 만들어진 알람 — `usesCustomMessageVoice` 가
    //      일부러 갈라내는 그 형태)은 재바인더 두 갈래 **어디에도** 안 걸린다
    //      (하나는 `bucketId` 를, 다른 하나는 `voiceRandomPrompt` 를 요구한다).
    //      그 알람은 서버에서 sound-only 로 깎인 채 영영 복구되지 않는다.
    //   2. **R2 오브젝트가 미아가 된다.** `sweepAudioRetention`·`enqueueUserVoiceArtifacts`
    //      는 R2 키를 **오직 `generated_audio_assets` 행으로만** 찾는다. 행을 지우면
    //      사용자가 나중에 목소리를 지우거나 **생체정보 동의를 철회해도** 그 오디오를
    //      찾아 지울 수 없다 — 파기 약속을 지킬 수 없게 된다.
    //   3. **배포 직후 기본 목소리에 클립이 0개가 된다.** 아래 「시딩」 참조.
    //
    //   은퇴는 셋을 한 번에 없앤다. 목록을 만드는 두 곳(`findMissingStockTargets` 와
    //   `GET /tts/stock-clips`)만 `retired_at IS NULL` 을 보므로 **새 클립이 새 id 로
    //   생기고**, 옛 행은 `is_preset = 1` 그대로 남아 인가·TTL 면제가 유지된다 —
    //   옛 클립을 물고 있는 알람은 계속 저장되고, 재설치해도 그 오디오를 받는다.
    //   버킷 알람은 키가 매니페스트에서 사라지므로 재바인더가 새 세트로 갈아탄다 —
    //   **그게 원래 설계다.**
    //
    // ⚠⚠ **이 회차가 끝나도 아무도 다시 채우지 않는다 — 사람이 게시해야 한다.**
    //   여기 예전에는 "cron 이 틱마다 빠진 시스템 스톡을 채운다(`scheduled.stock_seed`)"
    //   고 적혀 있었는데, **그 이름은 코드에 없고 그 드레인은 껐다**(2026-09-03 리뷰
    //   15차 — `index.ts` 의 클론 드레인 바로 위 주석). 미리 구워 사람이 들어 본 바이트를
    //   올리는 방식과 같이 두면 5분 틱이 같은 자리를 먼저 커밋하고, 게시는 그 자리를
    //   '이미 있음' 으로 보고 건너뛴다 — **확정한 바이트가 영영 안 올라간다.**
    //
    //   그래서 위 ②가 도는 순간부터 게시가 끝날 때까지 기본 목소리 4종의 **살아 있는
    //   프리셋은 0개**다(위 서브쿼리는 문구를 가리지 않는다). 그동안 클라는 「교체 미완료」
    //   차단 화면에 머물고, 그 창을 닫는 것은 cron 이 아니라 손으로 돌리는 게시 한 줄이다.
    //
    //   순서의 정본은 `docs/spec/voice-and-message.md` §5-3 이다:
    //     ① `npm run preview:stock` → ② 사람이 들어 본다 → ③ 스토어 게재
    //     → ④ `main` 머지(= 배포 + 이 마이그레이션)
    //     → ⑤ `npm run publish:stock -- --env dev|prod`
    //   ⑤ 는 **환경별로 두 번**이고 배포의 **마지막** 단계다 — ④와 ⑤ 사이가 곧 위의 공백
    //   이라 짧을수록 좋다. 운영 절차는 `docs/ops/tts-model-rerender.md`.
    //
    //   클론 사전렌더는 이 회차가 **건드리지 않는다**(아래 ③). 큐를 되돌리는 문장도 여기
    //   없으니 "클론은 기존 드레인이 맡는다" 로 읽지 말 것 — 클론은 그 사람이 목소리를
    //   다시 등록할 때 갱신된다. `POST /api/admin/seed-stock-clips` 는 미리 굽지 못한
    //   자리를 급히 채우는 **수동 도구**로만 남는다.
    id: 110,
    name: 'replace-stock-clips-and-rename-love-to-cheer-fe68a6ede87ad096',
    statements: [
      // ── ⓪ 은퇴 표식 컬럼 ─────────────────────────────────────────────
      // ⚠ **`is_preset` 을 내려서 은퇴시키지 말 것**(2026-09-03 리뷰 8차). 그 값은 단순한
      //   '목록에 뜨는가' 가 아니라 **세 가지를 동시에 뜻한다**:
      //     1. 쓰기 인가 — `messageBelongsToCaller` 의 시스템/공유 프리셋 갈래,
      //     2. 읽기 인가 — `GET /tts/messages/:id/audio` 의 같은 갈래.
      //        (그 라우트의 「알람이 참조하면 허용」 갈래는 `target_user_id` 만 보므로
      //         **가족 알람만** 커버한다 — 본인 알람은 여기에 안 걸린다.)
      //     3. TTL 면제 — `audio-retention.ts` 가 프리셋을 스윕에서 제외한다.
      //   그래서 `is_preset = 0` 은 옛 클립을 물고 있는 알람의 **저장을 막고, 재다운로드를
      //   막고, 30일 뒤 오디오까지 지운다** — 지키려던 호환성이 정확히 반대로 깨진다.
      //
      // 별도 표식이면 그 셋을 한 글자도 건드리지 않는다. 목록에서 빼는 곳만 이 값을 본다
      // (`findMissingStockTargets` 와 `GET /tts/stock-clips`).
      `ALTER TABLE messages ADD COLUMN retired_at TEXT`,

      // ── ① 카테고리 이름: love → cheer ─────────────────────────────────
      // 옛 이름은 코드에서 **읽을 때 접어** 계속 받는다(구버전 앱·기기 로컬 DB 는 우리가
      // 고칠 수 없다). 여기서는 서버가 들고 있는 행만 새 이름으로 옮긴다.
      `UPDATE messages SET category = 'cheer' WHERE category = 'love'`,
      `UPDATE alarms SET bucket_id = 'cheer' WHERE bucket_id = 'love'`,

      // ── ② 시스템 스톡 프리셋 전면 은퇴 ────────────────────────────────
      `DELETE FROM message_library WHERE message_id IN (${SYSTEM_STOCK_PRESET_SUBQUERY})`,
      `UPDATE messages SET retired_at = datetime('now')
        WHERE retired_at IS NULL AND id IN (${SYSTEM_STOCK_PRESET_SUBQUERY})`,

      // ── ③ 클론 사전렌더는 **건드리지 않는다**(2026-09-03 사용자 확정) ──────
      //
      // 여기서 유료 클론 클립까지 은퇴시키던 문장이 있었는데 뺐다. 이유는 비용이 아니라
      // **누가 언제 다시 굽는가**다: 클론은 그 목소리를 등록한 사람의 것이고, 다시 굽는
      // 자연스러운 시점은 **그 사람이 목소리를 다시 등록할 때**다. 마이그레이션이 남의
      // 목소리를 대신 다시 굽기 시작하면 따라오는 것이 많았다 —
      //   · 큐를 되살려야 하고(안 그러면 클립 0개로 남는다),
      //   · 진행 중인 클레임을 무효화해야 하고(옛 스냅샷이 나머지만 게시하고 닫는다),
      //   · 공유받은 기기에 바뀌었다고 알려야 하고(`refresh_existing`),
      //   · 그 셋이 전부 배포 직후 cron 과 겹쳐 경합을 만든다.
      // 리뷰 1·2·3차에서 지적된 넷이 전부 이 문장 하나에서 파생됐다.
      //
      // ⚠ **대가를 알고 택했다.** 옛 시드로 구운 클론 클립은 남는다. 특히 `love` 는
      //   위 ①에서 `cheer` 로 이름만 바뀌므로, 유료 사용자의 「응원」 테마가 한동안
      //   **연애 문구를 말한다**(사용자 확인함 — 재등록 때 갱신되면 된다).
      //   여기 문장을 되살릴 거라면 위 네 가지를 **같이** 되살려야 한다.
    ],
  },
  {
    // 기본(시스템) 목소리 4종 전면 교체(2026-09-03 사용자 확정).
    //
    // ## 왜 바꾸나
    //
    // 4종 중 **둘이 영어권 premade 목소리로 한국어를 읽고 있었다.**
    //  - `아담` = ElevenLabs `Adam` — 최초 시드 그대로. 가장 널리 쓰인 기본 목소리라
    //    아는 사람에게는 'AI 목소리' 그 자체로 읽힌다.
    //  - `소은` = ElevenLabs `Jessica` — **이름만** 한국어로 바꿨다(#44 가
    //    `SET name = '소은'` 만 했고 voice id 는 그대로다).
    // 그리고 `하준`(Mr. K)은 실제 재생에서 음이 깨지는 구간이 있었다.
    //
    // 2026-09-02 에 대사를 전면 교체하면서 기준이 올라간 것도 이유다. 예전 문구는
    // 정보 전달("비가 온대요, 우산 챙겨요")이라 억양이 어긋나도 넘어갔는데, 지금은
    // "빗소리 들으면서 조금만 더 누워 있고 싶어지죠..." 처럼 **곁에서 말 거는 말투**라
    // 어색함이 그대로 드러난다.
    //
    // ## 무엇으로 바꾸나 — 네 칸이 서로 다른 사람이 되게
    //
    // | 이름 | 결 | 출처 |
    // | --- | --- | --- |
    // | 미나 | 차분·따뜻한 여성 | 그대로 둔다(한국어 원어, 검증된 품질) |
    // | 애니 | 발랄한 애니 캐릭터 여성 | Kano |
    // | 시우 | 밝은 소년미 남성 | Krys (한국어 원어, 라이브러리 최다 사용) |
    // | 도현 | 따뜻하고 단단한 어른 남성 | Jon (한국어 verified) |
    //
    // ⚠ **이름은 목소리를 따라간다.** '아담' 은 Adam 이라서 붙은 이름이라 목소리가
    //   바뀌면 유지할 이유가 없고, '소은' 은 차분한 이름이라 발랄한 캐릭터 목소리와
    //   결이 어긋난다. 네 이름을 한국 이름으로 맞춰 한 벌로 보이게 한다.
    //
    // ⚠ 목소리가 바뀌면 그 목소리로 구운 클립은 **전부 남의 목소리**다. #110 이 이미
    //   시스템 프리셋을 통째로 지우므로 여기서 또 지우지 않는다 — 순서상 #110 이
    //   먼저 돌고, 재시드가 새 목소리로 굽는다.
    //
    // ⚠⚠ **배포 순서를 지켜야 한다 — 코드로는 못 막는다.**
    //
    // 프로필 **id 는 그대로 두고 목소리만** 바꾼다(101=시우, 103=도현, 104=애니).
    // 그런데 앱은 그 id 에 **내장 인사말 mp3** 를 매핑해 두고 미리듣기에서 서버 클립보다
    // **우선**한다(`VoiceProfileManagementPanel.playGreeting` → `bundledSystemGreetingRes`).
    // 그래서 이 마이그레이션이 구버전 APK 가 깔린 상태에서 배포되면:
    //   - 목록의 이름은 서버가 준 '시우'
    //   - 미리듣기는 APK 에 박힌 **Adam** 목소리
    //   - 실제 알람은 서버가 새로 구운 **Krys** 목소리
    // 즉 **들어 보고 고른 목소리와 울리는 목소리가 다르다.**
    //
    // id 를 새로 파는 방법도 있지만 그러면 기존 알람의 `voice_profile_id` 가 전부
    // 고아가 되어 더 나쁘다(그 알람들이 목소리를 잃는다).
    //
    // 그래서 **새 목소리를 담은 앱을 스토어에 먼저 올리고**, `app-version.ts` 의
    // `minSupported` 를 그 versionCode 로 올린 뒤 이 마이그레이션을 prod 에 낸다.
    // dev 는 테스트 기기의 APK 를 함께 갈아 끼우면 되므로 무관하다.
    // (`CURRENT_POLICY_VERSION`·`minSupported` 가 같은 이유로 순서를 타는 것과 같다.)
    id: 111,
    name: 'replace-system-voices-2026-09-03',
    // ⚠ **atomic 필수**: provider 교체(`elevenlabs_voice_id`)와 무효화 표식
    // (`custom_audio_invalidated_at`)은 **한 덩어리**다 — 런타임의 제자리 교체
    // (`replaceVoiceInPlace`)도 한 트랜잭션에서 둘을 함께 한다(스펙 §5-2). 쪼개지면 그
    // 사이에 합성된 오디오가 **새 목소리인데 표식보다 이르고**, 재시도가 찍는 더 늦은
    // 표식이 그걸 낡은 것으로 보고 **되돌릴 수 없이 강등**한다.
    // 표식은 `datetime('now')` 라 재실행이 등가가 아니다(#110 의 문장들과 다른 점).
    // 전부 DML 이라 'no such column' 관용도 필요 없다 — 오히려 삼키면 표식 없이 provider 만
    // 바뀐 상태가 성공으로 기록돼 다시는 안 돈다(fail-open).
    atomic: true,
    statements: [
      // 미나(102)는 그대로 둔다.
      `UPDATE voice_profiles
         SET name = '시우', elevenlabs_voice_id = '1W00IGEmNmwmsDeYy7ag'
       WHERE id = '70000000-0000-4000-9000-000000000101'`,
      `UPDATE voice_profiles
         SET name = '도현', elevenlabs_voice_id = 'MFZUKuGQUsGJPQjTS4wC'
       WHERE id = '70000000-0000-4000-9000-000000000103'`,
      `UPDATE voice_profiles
         SET name = '애니', elevenlabs_voice_id = 'OSwaPSNdfituxkWcjlkR'
       WHERE id = '70000000-0000-4000-9000-000000000104'`,

      // ⚠ **직접 입력 알람의 오디오도 무효가 된다**(2026-09-03 리뷰 21차).
      //   프로필 id 를 그대로 두고 provider 만 바꾸므로, 이 목소리로 만들어 둔 **직접 입력
      //   알람**의 로컬 오디오는 **옛 목소리 그대로**다 — 목록의 이름과 미리듣기는 새
      //   목소리인데 울리는 소리만 옛것이다. 그 알람은 프리셋이 아니라 재바인더 두 갈래
      //   어디에도 안 걸리고(테마도 없고 `voiceRandomPrompt` 도 꺼져 있다), 서버가 주는
      //   `legacy_bucket_hints` 도 프리셋만 담으므로 **아무도 못 잡는다.**
      //
      //   이미 있는 장치를 쓴다: `custom_audio_invalidated_at` 을 찍으면 클라의 표식 경로가
      //   그 목소리로 만든 직접 입력 알람을 **강등하고 사용자에게 알린다**
      //   (`VoiceAccessSyncWorker` → `degradeCustomMessageAlarmsUsingVoiceProfile`).
      //   ⚠ 그 강등은 원래 시스템 목소리를 건너뛰었다 — 접근권을 잃을 일이 없어서다.
      //   제자리 교체는 그 가정이 깨지는 유일한 경우라, **표식 경로에서만** 문을 열었다
      //   (`allowSystemVoice`). 회수 경로는 그대로다.
      //   ⚠ **미나(102)는 찍지 않는다** — provider 가 안 바뀌어 그 오디오는 여전히 맞다.
      `UPDATE voice_profiles SET custom_audio_invalidated_at = datetime('now')
        WHERE id IN (
          '70000000-0000-4000-9000-000000000101',
          '70000000-0000-4000-9000-000000000103',
          '70000000-0000-4000-9000-000000000104'
        )`,

      // ⚠ **provider 가 어긋난 살아 있는 시스템 클립을 회수한다**(2026-09-03 리뷰 9차).
      //   #110(은퇴)과 이 마이그레이션은 **따로 실행**되고(러너가 id 별로 호출한다) 그
      //   사이에도 5분 cron 은 계속 돈다. 그 틈에 시작한 합성은 **위 UPDATE 전의 목소리**
      //   로 구워지고, 게시되고 나면 `findMissingStockTargets` 가 '있다' 로 세어 그
      //   variant 만 영영 옛 목소리로 남는다.
      //   게시 직전 검사는 `generateStockClip` 에 넣었지만(같은 회차), 그 검사가 없던
      //   시절에 이미 구워졌거나 어떤 이유로든 어긋난 행이 있으면 여기서 되돌린다.
      //   은퇴시키기만 하면 된다 — 뒤따르는 `publish:stock` 이 그 자리를 '없음' 으로 보고
      //   (게시 판정이 `retired_at IS NULL` 이다) 새 목소리로 굽힌 바이트를 올린다.
      //   ⚠ **cron 이 다시 굽는다고 읽지 말 것**(2026-09-08 정정). 시스템 스톡 드레인은
      //   꺼져 있다 — 이유는 #110 의 시딩 주석에 있다.
      `UPDATE messages
          SET retired_at = datetime('now')
        WHERE retired_at IS NULL
          AND COALESCE(is_preset, 0) = 1
          AND voice_profile_id IN (
            SELECT id FROM voice_profiles WHERE COALESCE(is_system, 0) = 1
          )
          AND EXISTS (
            SELECT 1
              FROM generated_audio_assets ga
              JOIN voice_profiles vp ON vp.id = messages.voice_profile_id
             WHERE ga.message_id = messages.id
               AND ga.audio_url = messages.audio_url
               AND ga.provider_voice_id <> vp.elevenlabs_voice_id
          )`,
    ],
  },
  {
    // 사용 기록(이벤트) — 앱이 오프라인이면 쌓아 두었다가 연결될 때 모아 보낸다.
    //
    // ⚠ **식별자만 담는다.** 문구 원문 같은 개인 텍스트는 넣지 않는다 — 문구는 이미
    //   `messages` 에 있고, 여기 사본을 만들면 목소리 삭제·동의 철회 때 지워야 할 곳이
    //   하나 더 늘어난다. 자유 문자열은 `detail` 하나뿐이고 앱·서버 양쪽에서 짧게 자른다.
    //
    // ⚠ **`id` 는 클라가 만든 UUID 를 그대로 PK 로 쓴다** — `INSERT OR IGNORE` 와 짝이 되어
    //   재전송을 멱등으로 만든다. 서버가 새 id 를 발급하면 "받았는지 확신 못 한 배치" 를
    //   다시 보낼 때마다 같은 사건이 여러 줄이 된다.
    //
    // `message_library` 의 두 컬럼은 **폰에 그 오디오가 남아 있는가**(사용중/비사용중)를
    // 기록한다. 판정은 폰이 하고(참조 카운트), 서버는 그 결과를 받아 적을 뿐이다 —
    // 서버가 추측하면 기기마다 다른 사실을 서로 덮어쓴다.
    id: 112,
    name: 'usage-events-and-message-in-use',
    statements: [
      `CREATE TABLE IF NOT EXISTS usage_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        type TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        received_at TEXT DEFAULT (datetime('now')),
        alarm_id TEXT,
        voice_profile_id TEXT,
        message_id TEXT,
        detail TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_usage_events_user_time
         ON usage_events(user_id, occurred_at)`,
      `CREATE INDEX IF NOT EXISTS idx_usage_events_type
         ON usage_events(type, occurred_at)`,
      // 기존 행은 '사용중' 으로 시작한다 — 지금까지는 알람이 쓰는 것만 남아 있었다.
      `ALTER TABLE message_library ADD COLUMN in_use INTEGER DEFAULT 1`,
      `ALTER TABLE message_library ADD COLUMN in_use_updated_at TEXT`,
      `ALTER TABLE message_library ADD COLUMN last_used_at TEXT`,
    ],
  },
  {
    // 탈퇴 뒤에도 남는 결제 기록에 **스토어 증빙**을 담는다(코덱스 #731).
    //
    // 지금까지 `retained_billing_records` 는 요금제·기간·금액만 들고 있었는데, 원본
    // `store_transactions` 는 파기에서 지워진다. 그러면 남은 기록을 App Store/Play 주문에
    // **되짚을 수 없어** 결제 분쟁에서 증빙 구실을 못 한다(`docs/legal/compliance-notes.ko.md`).
    //
    // ⚠ **ADD COLUMN 만 쓴다** — 테이블 재작성 금지(CLAUDE.md 의 append-only 규약).
    id: 113,
    name: 'retained-billing-store-evidence',
    statements: [
      `ALTER TABLE retained_billing_records ADD COLUMN provider TEXT`,
      `ALTER TABLE retained_billing_records ADD COLUMN provider_transaction_id TEXT`,
      `ALTER TABLE retained_billing_records ADD COLUMN product_id TEXT`,
      `ALTER TABLE retained_billing_records ADD COLUMN raw_payload TEXT`,
      // 금액은 통화가 없으면 뜻이 없다. 스토어 가격은 지역별이라 원화 표시가와 다르다.
      `ALTER TABLE retained_billing_records ADD COLUMN amount_currency TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_retained_billing_provider_txn
        ON retained_billing_records(provider, provider_transaction_id)`,
    ],
  },
  {
    id: 114,
    name: 'store-transactions-last-paid-at',
    statements: [
      // **마지막으로 결제가 확인된 시각.**
      //
      // ⚠ `created_at` 으로는 이걸 알 수 없다 — 애플의 originalTransactionId·Play 의
      //   purchaseToken 은 갱신돼도 그대로라 그 행은 **체인이 처음 들어온 시각**을 들고 있고,
      //   같은-플랜 갱신은 `expires_at` 만 민다. 탈퇴 시 결제기록 보존 기한을 '거래일' 부터
      //   세야 하는데(전자상거래법 5년, 처리방침), 그 기준일이 없었다.
      //
      // ⚠ **`expires_at - period_days` 로 추정하지 않는다**(코덱스 #734 5차). 애플 상품은
      //   달력 기준(P1M)인데 `plans.period_days` 는 30 고정이라 며칠씩 어긋난다 — 2월이면
      //   이르게, 31일 달이면 늦게 잡힌다. 며칠이라도 이르면 **증빙을 잃고**, 늦으면
      //   처리방침이 밝힌 최대 5년을 넘긴다. 확정 시점에 그냥 적어 두는 편이 정확하다.
      //
      // 옛 행은 NULL 이다 — 읽는 쪽이 예전 추정으로 폴백한다.
      `ALTER TABLE store_transactions ADD COLUMN last_paid_at TEXT`,
    ],
  },
  {
    id: 115,
    name: 'alarm-monotonic-creation-cursor',
    atomic: true,
    statements: [
      // UUID/시각은 삽입 순서가 아니다. 최대 행을 삭제해도 재사용하지 않는 순번을 DB가 발급한다.
      `CREATE TABLE IF NOT EXISTS alarm_creation_order (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        alarm_id TEXT NOT NULL UNIQUE REFERENCES alarms(id) ON DELETE CASCADE
      )`,
      `INSERT INTO alarm_creation_order (alarm_id)
        SELECT a.id FROM alarms a
        WHERE NOT EXISTS (SELECT 1 FROM alarm_creation_order o WHERE o.alarm_id = a.id)
        ORDER BY a.created_at, a.id`,
      `CREATE TRIGGER IF NOT EXISTS alarm_creation_order_insert AFTER INSERT ON alarms
        BEGIN
          INSERT OR REPLACE INTO alarm_creation_order (alarm_id) VALUES (NEW.id);
        END`,
      // 외래 키 설정에 의존하지 않고 ACK/삭제 시 식별자도 함께 지운다.
      `CREATE TRIGGER IF NOT EXISTS alarm_creation_order_delete AFTER DELETE ON alarms
        BEGIN
          DELETE FROM alarm_creation_order WHERE alarm_id = OLD.id;
        END`,
    ],
  },
  {
    id: 116,
    name: 'alarm-delivery-generation-cursor',
    atomic: true,
    statements: [
      // 같은 id의 재전송과 슬롯 교체에 따른 비활성화도 새 전달이다. 생성 때뿐 아니라
      // 전달 버전이 실제 바뀔 때 새 순번을 발급한다. 내용/순번은 같은 쓰기로 커밋·롤백된다.
      `CREATE TRIGGER IF NOT EXISTS alarm_creation_order_delivery_update
        AFTER UPDATE OF delivery_version ON alarms
        WHEN NEW.target_user_id IS NOT NULL AND OLD.delivery_version IS NOT NEW.delivery_version
        BEGIN
          INSERT OR REPLACE INTO alarm_creation_order (alarm_id) VALUES (NEW.id);
        END`,
    ],
  },
  {
    id: 117,
    name: 'apple-gift-delivery-refunds',
    atomic: true,
    statements: [
      `CREATE TABLE IF NOT EXISTS apple_gift_deliveries (
        transaction_id TEXT PRIMARY KEY,
        voucher_id TEXT UNIQUE REFERENCES voucher_codes(id) ON DELETE SET NULL,
        revoked_at TEXT
      )`,
      // 기존 선물은 양방향 유일 매칭만 복구한다. 이름/시각이 비슷하다는 이유로 추측하지 않는다.
      `INSERT OR IGNORE INTO apple_gift_deliveries (transaction_id, voucher_id)
        SELECT st.provider_transaction_id, v.id
        FROM store_transactions st
        JOIN plans p ON p.key = st.plan_key
        JOIN voucher_codes v ON v.issuer_user_id = st.user_id AND v.plan_id = p.id
          AND v.issued_at = st.last_paid_at AND v.issuer_subscription_id IS NULL
        WHERE st.provider = 'apple' AND st.product_id = 'com.alarmtalk.app.personal_gift_1m'
          AND st.subscription_id IS NULL
          AND (SELECT COUNT(*) FROM voucher_codes candidate
            WHERE candidate.issuer_user_id = st.user_id AND candidate.plan_id = p.id
              AND candidate.issued_at = st.last_paid_at AND candidate.issuer_subscription_id IS NULL) = 1
          AND (SELECT COUNT(*) FROM store_transactions receipt
            WHERE receipt.provider = 'apple' AND receipt.product_id = st.product_id
              AND receipt.user_id = st.user_id AND receipt.plan_key = st.plan_key
              AND receipt.last_paid_at = st.last_paid_at AND receipt.subscription_id IS NULL) = 1`,
    ],
  },
  {
    id: 118,
    name: 'persist-subscription-entitlement-state',
    atomic: true,
    statements: [
      `ALTER TABLE subscriptions ADD COLUMN entitlement_state TEXT NOT NULL DEFAULT 'entitled'
        CHECK (entitlement_state IN ('entitled', 'suspended', 'unverified'))`,
      // 기존 active 행만으로는 정상 결제와 보류를 구분할 수 없다. 스토어 근거가 있는 행과
      // 그 그룹의 멤버는 재검증 전까지 권한 재계산에서 제외한다. users.plan은 건드리지 않는다.
      `UPDATE subscriptions SET entitlement_state = 'unverified'
        WHERE status = 'active' AND (
          EXISTS (SELECT 1 FROM store_transactions t
            WHERE t.subscription_id = subscriptions.id AND t.provider IN ('apple', 'google'))
          OR EXISTS (SELECT 1 FROM plan_groups g
            JOIN subscriptions owner ON owner.plan_group_id = g.id AND owner.user_id = g.owner_user_id
            JOIN store_transactions t ON t.subscription_id = owner.id
            WHERE g.id = subscriptions.plan_group_id AND owner.status = 'active'
              AND t.provider IN ('apple', 'google'))
        )`,
    ],
  },
  {
    id: 119,
    name: 'event-likes',
    atomic: true,
    statements: [
      // 랜딩 이벤트 페이지의 좋아요 수. 인증 없이 세는 공개 카운터라 사용자와 묶지 않고
      // (event_id, subject_id) 한 행에 누른 횟수만 더한다. 행은 시드하지 않는다 — 대상 id 는
      // `packages/shared/src/event-voices.json` 의 목소리 목록이 정하고, 라우트가 그 목록에 있는
      // id 만 첫 좋아요 때 만든다(`routes/event.ts`). 목록 밖 id 로는 행이 생기지 않는다.
      `CREATE TABLE IF NOT EXISTS event_likes (
        event_id TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (event_id, subject_id)
      )`,
    ],
  },
  {
    id: 120,
    name: 'event-slot-cursor',
    atomic: true,
    statements: [
      // 랜딩 이벤트 메시지 클립(routes/event.ts)이 Perso 슬롯(더빙 프로젝트의 문장)을 돌려 쓰는
      // 순번. 워커는 상태가 없어 "다음 문장" 을 여기서 센다 — 같은 문장에 두 요청이 겹쳐 서로
      // 글자를 덮어쓰는 일을 줄인다. 만든 소리는 어디에도 두지 않으므로 표는 이것뿐이다.
      `CREATE TABLE IF NOT EXISTS event_slot_cursor (
        project INTEGER PRIMARY KEY,
        position INTEGER NOT NULL DEFAULT 0
      )`,
    ],
  },
  {
    id: 121,
    name: 'promo-welcome-group-deactivate',
    atomic: true,
    statements: [
      // 웰컴 코드 안내를 폐지하면서(2026-09-27, `docs/spec/plan-gates.md` 「웰컴 코드 안내 —
      // 폐지」) 운영자가 /admin/promo 로 발급해 둔 웰컴 그룹 코드를 **끈다.**
      // - ⚠ **DELETE 하지 않는다.** `promo_code_redemptions` 가 이 행을 참조한다 — 지우면 받은
      //   사람의 사용 기록이 고아가 된다. 꺼진 코드를 넣으면 CODE_INACTIVE 였다(2026-10-12 에 프로모 코드를
      //   통째로 없앴다 — 지금은 켜져 있어도 CODE_NOT_FOUND).
      // - 코드명을 여기 적지 않는다(공개 저장소 — #78 과 같은 규칙). 그룹으로만 고른다.
      // - 이미 받은 웰컴 구독은 건드리지 않는다 — 자기 만료일까지 간다.
      // - 그룹명이 정확히 'welcome' 이 아닌 변형(대소문자·다른 이름)은 잡지 않는다 — 배포 전에
      //   운영자가 관리자 화면에서 확인해 토글로 끈다.
      // 새 코드는 이 결과에 기대지 않는다(데이터 UPDATE) — 배포→마이그레이션 창 문제가 없다.
      `UPDATE promo_codes
          SET is_active = 0, updated_at = datetime('now')
        WHERE redemption_group = 'welcome' AND is_active = 1`,
    ],
  },
  {
    // 121(웰컴 코드 비활성)보다 먼저 dev 에 적용됐다 — 실행기는 id 집합으로 적용 여부를 보므로
    // 순서가 바뀌어 적용돼도 된다.
    id: 122,
    name: 'voice-profiles-voice-energy',
    atomic: true,
    statements: [
      // 등록할 때 사용자가 고른 목소리의 결('lively'|'calm', NULL/'' = 자동). 알람 문구 생성이 이 결에
      // 맞춰 문장 에너지와 딜리버리 태그를 고른다(그때의 `withVoiceEnergy` — 2026-12-06 에 Gemini 와 함께 지웠다).
      // 관계·호칭처럼 초안 단계에서만 바뀐다(routes/voice-profile.ts PATCH /:id/relationship).
      `ALTER TABLE voice_profiles ADD COLUMN voice_energy TEXT`,
    ],
  },
  {
    id: 123,
    name: 'weather-region-daily',
    atomic: true,
    statements: [
      // 지역별 날씨를 서버가 미리 계산해 두는 표(`lib/weather-region-daily.ts`,
      // `docs/spec/voice-and-message.md` 5-1 「서버가 미리 계산해 둔다」). 날씨 클립의 자리는
      // **지역 × 날짜** 로만 갈리므로 사람마다 따로 묻지 않는다.
      // - region_key: 목록 키(`packages/shared/src/weather-regions.json`). 나간 키는 바꾸지 않는다.
      // - target_date: **그 지역 시간대의 달력 날짜**(YYYY-MM-DD).
      // - variant_index: 클립 자리(`resolvePrerenderWeatherIndex`). 나머지는 그 근거 표본.
      // - dust_level: 'bad'|'ok'(`isDustyDay`). computed_at: ISO 문자열 — 읽기는 12시간, cron 은
      //   3시간 기준으로 새로 계산한다.
      // 사용자 데이터가 없는 파생 캐시다. 새 코드는 표가 없을 때(배포 → 마이그레이션 창) 저장 없이
      // 계산만 하고, cron 은 건너뛴다 — 창 동안 잃는 것이 없다.
      `CREATE TABLE IF NOT EXISTS weather_region_daily (
        region_key TEXT NOT NULL,
        target_date TEXT NOT NULL,
        variant_index INTEGER,
        weather_code INTEGER,
        temp_max REAL,
        temp_min REAL,
        precip_prob INTEGER,
        precip_sum REAL,
        dust_level TEXT,
        computed_at TEXT NOT NULL,
        PRIMARY KEY (region_key, target_date)
      )`,
    ],
  },
  {
    // ElevenLabs 합성 모델을 eleven_v3 → eleven_v4_turbo 로 바꾸고(`lib/tts-model.ts`) 태그를 뺐다(2026-09-30).
    // 이름 끝의 지문은 태그를 뺀 STOCK_CLIP_PRESETS 의 것이다(`STOCK_FINGERPRINT_IN_NAME`).
    //
    // ⚠ **시스템 스톡 프리셋은 여기서 은퇴시키지 않는다.** #110 처럼 은퇴시키면 모든 앱이 새 id 로 다시 묶을
    //   때까지 차단 화면을 띄운다. 이번에는 문구(화면 글자)가 그대로이고 소리만 바뀌므로 **같은 message_id 에
    //   소리만 갈아 끼운다** — `npm run publish:stock` 의 교체 갈래가 원장 `request_hash` 로 낡은 행을 찾아
    //   바꾼다(`scripts/publish-stock-clips.ts`). 앱은 audio_url 이 바뀐 것을 보고 다시 받고, 받기 전까지는
    //   옛 파일로 울린다(무음 없음).
    //
    // 여기서 하는 일은 **클론 사전렌더 재적재**다 — 클론 클립은 서버 cron 이 굽으므로 큐에 다시 넣으면 된다.
    // 말투 재렌더(routes/voice-profile.ts)와 같은 모양이다: `refresh_existing = 1` 에 `requested_at` 을 지금으로
    // 올려 '이 요청 뒤에 게시된 클립만 최신' 으로 센다(`findMissingStockTargets` — 같은 provider 보이스라
    // 보이스 대조만으로는 옛 클립이 '있다' 로 세어진다). 게시는 같은 message_id 로 덮어쓴다(`generateStockClip`
    // 의 교체 갈래). 문구는 Gemini 가 태그 없이 **새로 만든다** — 잠금화면 문구도 바뀐다.
    // - 대상은 굽혀 있는 클립이 있는 준비된 클론뿐이다. 클립이 하나도 없는 행(대기·실패)은 건드리지 않는다.
    // - 밀려난 클론(`elevenlabs_voice_id` NULL)은 굽지 못하므로 빼고, 복구 때 새 보이스로 다시 굽힌다.
    // - 새 등록이 이 대기열 뒤에 서지 않게 claim 이 `refresh_existing = 0` 을 먼저 잡는다
    //   (`claimPendingPrerenderVoices`).
    // 코드가 이 결과에 기대지 않는다(데이터 UPDATE) — 배포→마이그레이션 창 문제가 없다.
    id: 124,
    name: 'refresh-stock-clips-v4-turbo-c0e0f678c172a871',
    atomic: true,
    statements: [
      `UPDATE voice_prerender_queue
          SET status = 'pending', attempts = 0, refresh_existing = 1,
              requested_at = strftime('%Y-%m-%d %H:%M:%f', 'now'),
              claimed_at = NULL, claim_token = NULL, updated_at = datetime('now')
        WHERE voice_profile_id IN (
          SELECT vp.id FROM voice_profiles vp
           WHERE COALESCE(vp.is_system, 0) = 0
             AND COALESCE(vp.is_draft, 0) = 0
             AND vp.deleted_at IS NULL
             AND vp.status = 'ready'
             AND vp.elevenlabs_voice_id IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM messages m
                WHERE m.voice_profile_id = vp.id
                  AND COALESCE(m.is_preset, 0) = 1
                  AND m.retired_at IS NULL
                  AND m.audio_url IS NOT NULL
             )
        )`,
    ],
  },
  {
    // 등록 미리듣기의 톤 태그(#65 가 `preview_text` 와 함께 더한 칸)를 지운다. #840(2026-09-30)에서 태그를
    // 통째로 없앤 뒤로 이 칸은 **읽지도 쓰지도 않는다** — `tts.ts`·`voice-profile.ts` 에 SQL·행 접근이 0건이고,
    // `SELECT *` 로 행을 읽는 곳(`findUsableVoiceProfile`·목소리 삭제)도 이 칸을 꺼내 쓰거나 응답에 싣지 않는다.
    // 배포가 이 마이그레이션보다 먼저 돌아도 새 코드는 칸이 있든 없든 같은 SQL 이라 창 문제가 없다.
    // - 칸에 값이 남은 행이 있어도 지운다(CLAUDE.md 「안 쓰는 컬럼·인덱스는 실데이터가 있어도 DROP」) —
    //   그 칸 값만 사라지고 목소리 행·다른 칸은 그대로다(`test/migration-125-drop-preview-tag.test.ts`).
    // - 이 칸을 **이름으로** 참조하는 인덱스·트리거·뷰는 없다. 그래서 DROP INDEX 같은 선행 문장이 필요 없다.
    //   libSQL 의 DROP COLUMN 은 DROP 뒤 스키마를 다시 풀어 보는데, 막히는 것은 지운 칸을 이름으로 부르는 객체뿐이다.
    //   `SELECT *` 뷰(#81 이 지운 `voice_profiles_kst` 같은 것)는 막지 않고 그 칸만 빠진 채 남는다.
    //   ⚠ 누가 손으로 그 칸에 인덱스·트리거·이름 지정 뷰를 걸어 둔 DB 라면 libSQL 이 `... after drop column` 으로
    //   실패하고, 러너는 그걸 '이미 적용됨' 으로 삼키지 않는다(`isIdempotentDDLError`) — 워크플로가 빨간불로 죽는다.
    //   조용히 넘어가지 않는다.
    // - `atomic` 이 아니다(#108 과 같다): 문장 하나라 묶을 것이 없고, 칸이 이미 없는 DB 의 재실행은
    //   'no such column' 관용으로 통과해야 한다.
    id: 125,
    name: 'drop-voice-profiles-preview-tag',
    statements: [`ALTER TABLE voice_profiles DROP COLUMN preview_tag`],
  },
  {
    // 탈퇴 파기로 등급·그룹이 바뀐 멤버에게 보낼 통지의 대기열(`lib/pending-plan-notifications.ts`).
    // 파기와 **같은 트랜잭션**에서 받을 사람을 적고, 커밋 뒤 발송이 끝난 다음에만 지운다 — 발송이
    // subrequest 예산에 잘려도 다음 크론 틱이 잇는다(코덱스 #841). 탈퇴자 행은 이미 사라져 다시
    // 고를 근거가 없고, 실리는 목소리 삭제 예고는 되돌릴 수 없는 일의 예고다.
    // - 125 는 #843(`preview_tag` DROP)이다. 러너는 id 마다 적용 여부를 본다.
    // - 배포가 이 마이그레이션보다 먼저 돌면 파기 묶음의 INSERT 가 'no such table' 로 실패해
    //   파기 트랜잭션이 **통째로 롤백된다**(fail-closed) — 즉시 삭제는 500 으로 재시도하고, 유예 파기는
    //   다음 틱이 다시 한다. 통지 없이 파기만 커밋되는 창은 없다.
    id: 126,
    name: 'pending-plan-notifications',
    statements: [
      `CREATE TABLE IF NOT EXISTS pending_plan_notifications (
        user_id TEXT PRIMARY KEY,
        attempts INTEGER NOT NULL DEFAULT 0,
        claimed_until TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
      )`,
    ],
  },
  {
    // 공식 원천 전환과 롤백 모두 출처가 섞이지 않게 캐시를 나눈다. 옛 표는 복사·삭제하지 않는다.
    // 배포→마이그레이션 창에는 공식 원천을 저장 없이 읽고, cron은 다음 틱에 다시 시도한다.
    id: 127,
    name: 'weather-region-daily-official',
    statements: [
      `CREATE TABLE IF NOT EXISTS weather_region_daily_official (
        region_key TEXT NOT NULL,
        target_date TEXT NOT NULL,
        variant_index INTEGER,
        weather_code INTEGER,
        temp_max REAL,
        temp_min REAL,
        precip_prob INTEGER,
        precip_sum REAL,
        dust_level TEXT,
        computed_at TEXT NOT NULL,
        PRIMARY KEY (region_key, target_date)
      )`,
    ],
  },
  {
    // 목소리 높이(반음) — 등록 미리듣기에서 사용자가 고르고, 서버가 그 목소리로 만드는 모든 알람 소리(프리셋·
    // 직접 입력)에 굽는다(`lib/voice-pitch.ts`, 스펙 voice-and-message §4-3). NULL·0 = 원래 소리 — 이 기능 이전에
    // 등록한 목소리는 그대로다(채우지 않는다, 2026-10-07 사용자). `pitch_model_id` 는 그 높이를 고른 합성 모델이다 —
    // 높이는 그 모델이 낸 높이를 바로잡는 상대값이라 모델이 바뀌면 굽지 않는다.
    id: 128,
    name: 'voice-profile-pitch',
    statements: [
      `ALTER TABLE voice_profiles ADD COLUMN pitch_semitones REAL`,
      `ALTER TABLE voice_profiles ADD COLUMN pitch_model_id TEXT`,
    ],
  },
  {
    // **이미 탈퇴 유예인 계정에 '모든 기기 로그아웃' 을 소급한다**(2026-10-15, 코덱스 #904). 이 배포부터 탈퇴 신청은 한
    // 트랜잭션에서 `token_epoch + 1`·그 계정의 `push_tokens` 삭제를 하고(`POST /user/me/deletion`), 다시 로그인하면 철회된다
    // (`cancelPendingDeletionOnSignIn`). 그 전에 신청해 유예 중인 행은 세대가 그대로라, 한 기기가 로그인해 철회하는 순간
    // 신청 전의 토큰을 든 다른 기기가 다시 통과하고 옛 푸시 등록도 남는다. 배포 때 한 번 같은 정리를 해 둔다.
    // ⚠ **두 번 돌면 안 된다 — atomic**(코덱스 #902). 세대가 한 번 더 오르면 옛 앱의 유예 화면 호환(`token_epoch - 1`
    //   세대만 받는다 — `isRevokedByDeletionRequest`)이 깨진다. 문장과 `_migrations` 기록을 한 트랜잭션에 넣어, 응답을
    //   잃은 재시도도 기록을 보고 건너뛴다.
    id: 129,
    name: 'pending-deletion-revoke-sessions-backfill',
    atomic: true,
    statements: [
      `DELETE FROM push_tokens
        WHERE user_id IN (SELECT id FROM users WHERE deletion_status = 'pending_deletion')`,
      `UPDATE users SET token_epoch = token_epoch + 1, updated_at = datetime('now')
        WHERE deletion_status = 'pending_deletion'`,
    ],
  },
  {
    // **광고 보상**(2026-10-19, `docs/spec/ad-rewards.md`). 무료 사용자가 보상형 광고를 끝까지 보면 AdMob 의
    // 서버 콜백이 한 행을 적립하고, 기본 목소리 직접 입력 생성이 한 행을 쓴다. PK 가 AdMob `transaction_id` 라 같은
    // 콜백을 다시 받아도 한 번만 적립된다. `grant_month`(KST)는 월 적립 상한을 세는 키다.
    id: 130,
    name: 'ad-reward-credits',
    statements: [
      `CREATE TABLE IF NOT EXISTS ad_reward_credits (
        transaction_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        ad_unit TEXT NOT NULL,
        grant_month TEXT NOT NULL,
        granted_at TEXT NOT NULL DEFAULT (datetime('now')),
        consumed_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ad_reward_credits_user_month
        ON ad_reward_credits (user_id, grant_month)`,
    ],
  },
  {
    // **커플·가족 이용권을 지운다**(2026-10-20 오너 결정 — 무료와 개인만 남긴다). 그룹·초대 코드·공유 목소리·가족 알람의
    // 표와 칸, 판매를 내린 두 상품과 그 (전부 해지된) 구독 행을 지운다. 새 코드는 여기서 지우는 것을 읽지도 쓰지도 않는다.
    // atomic 이다 — 데이터 삭제와 DROP 이 섞여 있어 반쯤 돈 상태는 되돌릴 수 없다. FK 자식·트리거·인덱스를 먼저 지운다.
    // CHECK 의 'family' 글자(`plans.plan_type`·`users.plan`)는 둔다 — FK 를 강제한 채로는 부모 표를 다시 만들 수 없다(#88).
    id: 131,
    name: 'drop-couple-family-plans',
    atomic: true,
    statements: [
      // 가족 녹음 문구가 가리키던 업로드 원본 → 삭제 큐(문구 행이 그 키를 아는 마지막 곳일 수 있다).
      `INSERT INTO pending_external_deletions (id, kind, ref)
        SELECT lower(hex(randomblob(16))), 'r2_object', audio_url FROM messages
         WHERE category IN ('family', 'family-voice')
           AND audio_url IS NOT NULL AND substr(audio_url, 1, 7) = 'voices/'
        ON CONFLICT(kind, ref) DO UPDATE SET id = excluded.id`,
      // 보낸 가족 알람(서버의 전달 행). 받은 사람 기기의 사본은 앱이 내 알람으로 바꾼다.
      `DELETE FROM alarms WHERE target_user_id IS NOT NULL`,
      // 가족 알람 문구 — 보관함(FK 자식) 먼저. 알람 강등은 안전장치다(가리키는 알람이 없어야 한다).
      `DELETE FROM message_library
        WHERE message_id IN (SELECT id FROM messages WHERE category IN ('family', 'family-voice'))`,
      `UPDATE alarms
          SET mode = 'sound-only', wake_mode = 'sound_then_voice', message_id = NULL, voice_profile_id = NULL
        WHERE message_id IN (SELECT id FROM messages WHERE category IN ('family', 'family-voice'))`,
      `DELETE FROM messages WHERE category IN ('family', 'family-voice')`,
      // 그룹 공유 풀의 직접 입력 장부 — plan_groups 를 지우기 전에 읽는다.
      `DELETE FROM manual_tts_usage WHERE pool_key IN (SELECT id FROM plan_groups)`,
      // 받은 알람 순번(#115·#116) — 트리거 먼저.
      `DROP TRIGGER IF EXISTS alarm_creation_order_delivery_update`,
      `DROP TRIGGER IF EXISTS alarm_creation_order_insert`,
      `DROP TRIGGER IF EXISTS alarm_creation_order_delete`,
      `DROP TABLE IF EXISTS alarm_creation_order`,
      // 그룹 전용 표 — FK 자식이 부모보다 먼저.
      `DROP TABLE IF EXISTS alarm_recipient_state`,
      `DROP TABLE IF EXISTS targeted_alarm_slots`,
      `DROP TABLE IF EXISTS pending_plan_notifications`,
      `DROP TABLE IF EXISTS voice_profile_relationships`,
      `DROP TABLE IF EXISTS plan_group_members`,
      `DROP TABLE IF EXISTS plan_groups`,
      `DROP TABLE IF EXISTS apple_gift_deliveries`,
      `DROP TABLE IF EXISTS voucher_redemptions`,
      `DROP TABLE IF EXISTS voucher_codes`,
      // 판매를 내린 상품과 그 구독 행. 예약 플랜 참조는 안전장치다.
      `UPDATE subscriptions SET next_plan_id = NULL
        WHERE next_plan_id IN (SELECT id FROM plans WHERE key IN ('couple', 'family'))`,
      `DELETE FROM subscriptions WHERE plan_id IN (SELECT id FROM plans WHERE key IN ('couple', 'family'))`,
      `DELETE FROM plans WHERE key IN ('couple', 'family')`,
      // 그룹 등급 'family' → 코드의 재계산과 같은 규칙(`strongestPaidSubscription` → `planTypeToUserPlan`): 권한 있는
      // 개인 구독이 남았으면 'plus', 아니면 'free'. 무료 강등의 클론 반납·보관 기한은 여기서 하지 않는다 — 원시 free·활성
      // 구독 없음·클론 있음인 계정은 개인 플랜 종료 전환의 대상(`PROMO_END_TARGET`)에 그대로 든다. 운영 0명, dev 1명.
      `UPDATE users
          SET plan = CASE WHEN EXISTS (
                SELECT 1 FROM subscriptions s JOIN plans p ON p.id = s.plan_id
                 WHERE s.user_id = users.id AND s.status = 'active'
                   AND s.entitlement_state = 'entitled' AND p.plan_type = 'personal'
              ) THEN 'plus' ELSE 'free' END,
              updated_at = datetime('now')
        WHERE plan = 'family'`,
      // 칸을 부르는 인덱스, 그다음 칸.
      `DROP INDEX IF EXISTS idx_alarms_target_active`,
      `DROP INDEX IF EXISTS idx_alarms_target`,
      `DROP INDEX IF EXISTS idx_voice_profiles_family_shared`,
      `DROP INDEX IF EXISTS idx_subscriptions_plan_group`,
      `ALTER TABLE alarms DROP COLUMN target_user_id`,
      `ALTER TABLE alarms DROP COLUMN delivery_version`,
      `ALTER TABLE voice_profiles DROP COLUMN is_shared`,
      `ALTER TABLE subscriptions DROP COLUMN plan_group_id`,
      `ALTER TABLE users DROP COLUMN allow_family_alarms`,
      `ALTER TABLE users DROP COLUMN family_alarm_quiet_windows`,
      `ALTER TABLE plans DROP COLUMN max_members`,
    ],
  },
  {
    // 유료 이용권이 하나만 남아 이름을 '개인' 에서 **'플러스'** 로 바꾼다(2026-10-21 오너 결정 — 커플·가족과 나누던 이름이라
    // 하나뿐인 지금은 뜻이 없다). 앱 화면은 자기 문자열을 쓰고, 이 값은 구독 응답(`plan.name`)과 관리자 화면이 쓴다.
    // 상품 id(`personal_monthly`)와 키(`personal`)는 그대로다.
    id: 132,
    name: 'rename-personal-plan-to-plus',
    statements: [`UPDATE plans SET name = '플러스' WHERE key = 'personal'`],
  },
  {
    // **관리자 콘솔**(2026-10-23, `docs/spec/admin-console.md`).
    //  - `user_app_presence`: 사람 × 플랫폼의 마지막 앱 빌드와 접속 시각. 두 앱이 요청마다 보내던 `X-App-Version`
    //    을 서버가 처음으로 적는다 — 버전으로 알림 대상을 고르고 사용 현황을 보려고. 탈퇴 파기가 지우고, 90일 동안
    //    접속이 없으면 cron 이 지운다(처리방침 3장 '접속 로그 3개월'). 처음 본 시각은 일부러 적지 않는다 — 덮어쓰지
    //    않는 시각은 3개월을 넘겨 남는다.
    //  - `admin_push_jobs`: 콘솔에서 보낸 알림의 기록. **대상 토큰을 적지 않는다** — 대상 조건과 커서만 두고
    //    보낼 때마다 다시 고른다. 그래서 이 표에는 사람을 가리키는 값이 없다(시험 발송도 받는 사람을 적지 않는다).
    //    `claim_*` 는 지금 보내는 걸음이 맡은 구간이다 — 응답이 끊겨도 그 구간을 다시 보낼 수 있게(`runJobStep`).
    id: 133,
    name: 'admin-console',
    statements: [
      `CREATE TABLE IF NOT EXISTS user_app_presence (
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
        app_version INTEGER NOT NULL,
        last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, platform)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_user_app_presence_version
        ON user_app_presence (platform, app_version)`,
      `CREATE TABLE IF NOT EXISTS admin_push_jobs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('notice', 'ad')),
        is_test INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        audience_json TEXT NOT NULL,
        estimated_total INTEGER NOT NULL DEFAULT 0,
        cursor TEXT NOT NULL DEFAULT '',
        claim_from TEXT,
        claim_to TEXT,
        claim_at TEXT,
        claim_finishes INTEGER NOT NULL DEFAULT 0,
        sent INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done', 'canceled')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        finished_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_admin_push_jobs_created ON admin_push_jobs (created_at)`,
    ],
  },
  {
    // **관리자 기간 지급**(2026-10-26 오너 승인 — CLAUDE.md 「유료 기능은 스토어 결제로만」의 유일한 운영 예외,
    // `docs/spec/billing-lifecycle.md` 「관리자 기간 지급」). 원시 `users.plan` 은 건드리지 않고, 읽을 때 유효한 지급이
    // 있으면 플러스로 계산한다(`lib/plan-grants.ts`). 결제 행·영수증과 섞지 않으려고 따로 둔다.
    //  - `request_key`: 같은 확인 화면을 두 번 보내도 한 번만 지급한다(멱등).
    //  - `settled_at`: 끝났거나 회수된 지급의 뒷정리(클론 반납·3일 보관 예약)를 마친 시각 — 크론이 한 번만 한다.
    //  - 회수는 행을 지우지 않는다(`revoked_at`) — 누가 언제 무엇을 줬는지 남긴다. 탈퇴 파기는 행을 지운다.
    id: 134,
    name: 'plan-grants',
    statements: [
      `CREATE TABLE IF NOT EXISTS plan_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        reason TEXT NOT NULL CHECK (reason IN ('support', 'compensation', 'test', 'transition')),
        note TEXT NOT NULL DEFAULT '',
        granted_by TEXT NOT NULL,
        request_key TEXT NOT NULL UNIQUE,
        revoked_at TEXT,
        revoked_by TEXT,
        settled_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_plan_grants_user ON plan_grants (user_id, ends_at)`,
      `CREATE INDEX IF NOT EXISTS idx_plan_grants_unsettled ON plan_grants (settled_at, ends_at)`,
    ],
  },
  {
    // **직접 입력의 같은 요청 표식**(2026-10-26, `lib/manual-tts-requests.ts`). 앱이 '음성 만들기' 한 번마다 만든
    // `request_id` 로 재시도·중복 탭이 두 번 합성·차감되지 않게 한다. 문구 원문은 적지 않는다(입력 지문만). 이틀 지나면
    // 크론이 지우고, 탈퇴 파기가 지운다.
    id: 135,
    name: 'manual-tts-requests',
    statements: [
      `CREATE TABLE IF NOT EXISTS manual_tts_requests (
        user_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'done')),
        claimed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, request_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_manual_tts_requests_claimed ON manual_tts_requests (claimed_at)`,
    ],
  },
  {
    // **애플 서버 알림 V2 수신 기록**(2026-10-26, `docs/spec/billing-lifecycle.md` 「애플 서버 알림 V2」).
    // `notificationUUID` 로 중복을 거른다 — 응답 전에 `received` 로 적고, 처리가 끝나면 `processed`·`ignored`,
    // 실패하면 `failed`(애플이 재전송하면 다시 처리한다). 알림 본문은 적지 않는다 — 처리는 언제나 스토어 재조회라
    // 본문이 필요 없다. `user_id` 는 거래의 주인을 찾았을 때만 적고 탈퇴 파기가 지운다. 90일 뒤 cron 이 지운다
    // (`APPLE_NOTIFICATION_RETENTION_DAYS`).
    id: 136,
    name: 'apple-server-notifications',
    statements: [
      `CREATE TABLE IF NOT EXISTS apple_server_notifications (
        notification_uuid TEXT PRIMARY KEY,
        notification_type TEXT NOT NULL,
        subtype TEXT,
        environment TEXT NOT NULL CHECK (environment IN ('Production', 'Sandbox')),
        original_transaction_id TEXT,
        user_id TEXT,
        signed_at TEXT,
        status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
        outcome TEXT,
        last_error TEXT,
        attempts INTEGER NOT NULL DEFAULT 1,
        received_at TEXT NOT NULL DEFAULT (datetime('now')),
        processed_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_apple_server_notifications_user ON apple_server_notifications (user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_apple_server_notifications_received ON apple_server_notifications (received_at)`,
    ],
  },
  {
    // **아침 소식**(관심 기업 공시 + 정책브리핑 정책뉴스, `docs/spec/morning-briefing.md`). 새 표만 만든다 — 읽는 코드는
    // 같은 배포의 `routes/briefing.ts` 뿐이고, 표가 없는 창(배포 → 마이그레이션)에서는 그 라우트가 500 으로 끝난다
    // (fail-closed — 쓰다 만 행이 없다).
    //  - `briefing_corp_codes`: OpenDART 고유번호 **공용** 캐시(상장사만). 사람과 묶지 않는다. 하루 한 번 이하로 바꾼다.
    //  - `briefing_interests`: 사람 × 관심 기업(최대 3 — 라우트가 통째 교체로 지킨다). **탈퇴 파기가 지운다.**
    //  - `briefing_items`: 받아 둔 공시·정책뉴스(공용). `content_hash` 가 같으면 다시 쓰지 않는다. 30일 지나면 크론이 지운다.
    //  - `briefing_fetch_state`: 원천·기업마다 마지막 성공·시도·오류, 요청 한도 대기(`retry_after`), 고유번호 받기 잠금.
    // ⚠ 기능은 2026-10-27 에 제거됐다 — 위 스펙·라우트는 이제 없고, 이 표 넷은 #145 가 지운다. 이 항목은 append-only 라 그대로 둔다.
    id: 137,
    name: 'morning-briefing',
    statements: [
      `CREATE TABLE IF NOT EXISTS briefing_corp_codes (
        corp_code TEXT PRIMARY KEY,
        corp_name TEXT NOT NULL,
        stock_code TEXT,
        modify_date TEXT NOT NULL,
        refreshed_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_briefing_corp_codes_stock ON briefing_corp_codes (stock_code)`,
      `CREATE TABLE IF NOT EXISTS briefing_interests (
        user_id TEXT NOT NULL,
        corp_code TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, corp_code)
      )`,
      `CREATE TABLE IF NOT EXISTS briefing_items (
        source_kind TEXT NOT NULL CHECK (source_kind IN ('opendart', 'policy_news')),
        source_id TEXT NOT NULL,
        corp_code TEXT,
        title TEXT NOT NULL,
        org_name TEXT,
        summary TEXT NOT NULL DEFAULT '',
        remarks TEXT NOT NULL DEFAULT '',
        flags_json TEXT NOT NULL DEFAULT '{}',
        published_date TEXT NOT NULL,
        published_at TEXT,
        source_url TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (source_kind, source_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_briefing_items_corp
        ON briefing_items (source_kind, corp_code, published_date)`,
      `CREATE INDEX IF NOT EXISTS idx_briefing_items_published
        ON briefing_items (source_kind, published_date)`,
      `CREATE TABLE IF NOT EXISTS briefing_fetch_state (
        scope_key TEXT PRIMARY KEY,
        last_success_at TEXT,
        last_attempt_at TEXT,
        last_error_code TEXT,
        window_end TEXT,
        complete INTEGER NOT NULL DEFAULT 0,
        retry_after TEXT,
        lock_until TEXT
      )`,
    ],
  },
  {
    // **스토어 다운로드 수**(2026-10-26, 관리자 콘솔 2단계 — `docs/spec/admin-console.md` 「스토어 다운로드」).
    // 크론이 Play 콘솔 통계 보고서와 App Store Connect 분석 보고서를 하루 여러 번 받아 적는다(`lib/admin/store-downloads.ts`).
    //  - `store_download_daily`: 플랫폼 × 보고서 날짜 × 지표. 다시 받으면 덮는다(멱등). 날짜는 스토어가 하루로 묶어 준
    //    날짜라 한국 시각으로 다시 자르지 않는다.
    //  - `store_download_sync`: 플랫폼마다 마지막 시도·성공·오류·안내 — 화면이 '연결은 됐는데 왜 비었는지' 를 말한다.
    //  - `store_report_instances`: 이미 받은 App Store 하루치 보고서 — 같은 것을 다시 받지 않게.
    // 세 표 모두 사람을 가리키는 값이 없다(스토어가 모아 준 숫자뿐) — 탈퇴 파기 대상이 아니다.
    id: 138,
    name: 'store-downloads',
    statements: [
      `CREATE TABLE IF NOT EXISTS store_download_daily (
        platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
        day TEXT NOT NULL,
        metric TEXT NOT NULL,
        value INTEGER NOT NULL,
        fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
        source_date TEXT,
        PRIMARY KEY (platform, day, metric)
      )`,
      `CREATE TABLE IF NOT EXISTS store_download_sync (
        platform TEXT PRIMARY KEY CHECK (platform IN ('android', 'ios')),
        last_attempt_at TEXT,
        last_success_at TEXT,
        last_error TEXT,
        note TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS store_report_instances (
        instance_id TEXT PRIMARY KEY,
        report TEXT NOT NULL,
        processing_date TEXT NOT NULL,
        ingested_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_store_report_instances_date ON store_report_instances (processing_date)`,
    ],
  },
  {
    // **렌더 지문과 합성 사용량 장부**(2026-10-26, `docs/spec/tts-render-and-budget.md`).
    //  - `generated_audio_assets.render_fingerprint`·`render_revision`: 그 소리를 만든 설정 전부의 지문과 전역 세대
    //    (`lib/render-fingerprint.ts`). 이 마이그레이션 전에 만든 행은 NULL(설정 미상)이다 — 채워 넣지 않는다(무엇으로
    //    만들었는지 행만 보고는 알 수 없다). 다시 구울 목록은 NULL 을 '지문 이전' 으로 따로 센다.
    //  - `generated_audio_assets.logical_key`: 직접 입력의 **논리 결과**(누구의·어느 목소리 세대·언어·문구). 같은 논리
    //    결과를 서비스가 새 설정으로 다시 구우면 세지 않는다. 옛 행은 NULL 이고, 그 행이 캐시로 다시 쓰일 때 채운다.
    //  - `tts_synthesis_usage`: 요청 종류 × 결과 × KST 날짜의 합성 횟수·글자·지연. 사람을 가리키는 값이 없다.
    // 새 칸을 쓰는 쓰기(원장 INSERT)는 칸이 없으면 트랜잭션째 롤백된다(배포 창 fail-closed — CLAUDE.md).
    id: 139,
    name: 'render-fingerprint-and-tts-usage',
    statements: [
      `ALTER TABLE generated_audio_assets ADD COLUMN render_fingerprint TEXT`,
      `ALTER TABLE generated_audio_assets ADD COLUMN render_revision TEXT`,
      `ALTER TABLE generated_audio_assets ADD COLUMN logical_key TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_generated_audio_assets_logical
        ON generated_audio_assets (user_id, logical_key)`,
      `CREATE INDEX IF NOT EXISTS idx_generated_audio_assets_revision
        ON generated_audio_assets (render_revision)`,
      `CREATE TABLE IF NOT EXISTS tts_synthesis_usage (
        usage_day TEXT NOT NULL,
        request_kind TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
        request_count INTEGER NOT NULL DEFAULT 0,
        retry_count INTEGER NOT NULL DEFAULT 0,
        character_count INTEGER NOT NULL DEFAULT 0,
        latency_ms_total INTEGER NOT NULL DEFAULT 0,
        latency_ms_max INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (usage_day, request_kind, outcome)
      )`,
      // dev 월 예산에서 합성 직전에 잡아 두는 몫(`lib/tts-budget.ts` 의 `holdDevBudget`). 사람과 묶지 않는다.
      `CREATE TABLE IF NOT EXISTS tts_dev_budget_holds (
        id TEXT PRIMARY KEY,
        usage_month TEXT NOT NULL,
        characters INTEGER NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_tts_dev_budget_holds_month ON tts_dev_budget_holds (usage_month, created_at)`,
    ],
  },
  {
    // **날짜 지정 알람(한 번)**(2026-10-26, `docs/spec/alarm-lifecycle.md` §4). 기기가 올린 알람 사본에 그 날짜
    // (`YYYY-MM-DD`)를 적는다. 시간대는 이미 있는 `timezone` 칸에 사용자가 확인한 값이 실린다. NULL = 날짜 없는 알람
    // (지금까지의 모든 행). 136~139 는 다른 작업이 쓰고 있어 건너뛴다 — 러너는 id 순서가 아니라 기록으로 판정한다.
    // ⚠ 기능은 2026-11-09 에 제거됐다(오너 결정) — 이 칸이 있던 `alarms` 표는 #147 이 이미 지웠다. 이 항목은 append-only 라 그대로 둔다.
    id: 140,
    name: 'alarm-target-date',
    statements: [`ALTER TABLE alarms ADD COLUMN target_date TEXT`],
  },
  {
    // **광고 시청 승인 세션**(2026-10-26, `docs/spec/ad-rewards.md` §3). 광고를 띄우기 전에 서버가 승인 id 를 만들고 그 달의
    // 획득 자리 하나를 잡아 둔다 — 한 계정에 열린 세션(준비·시작)은 하나뿐이라 두 기기가 마지막 자리를 함께 쓰지 못한다
    // (부분 고유 인덱스). 앱은 그 id 를 SSV 의 `custom_data` 로 싣고, 콜백은 계정·광고 단위·승인 id 를 대조해 승인 하나에
    // 보상 한 번만 적립한다(`ad_reward_credits.session_id` 고유). 콜백은 정산 전에 `ad_reward_callbacks` 에 먼저 적는다
    // — 적은 뒤에만 200 을 돌려주고, 정산이 실패하면 cron 이 다시 한다. 문구·광고 내용은 적지 않는다(식별자만).
    // 사람과 묶이는 표라 탈퇴 파기가 지운다(`lib/account-deletion.ts`).
    id: 141,
    name: 'ad-reward-sessions',
    statements: [
      `CREATE TABLE IF NOT EXISTS ad_reward_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
        ad_unit TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('prepared', 'started', 'pending', 'unknown', 'closed', 'released', 'granted')),
        reserved_month TEXT NOT NULL,
        release_reason TEXT,
        client_outcome TEXT,
        transaction_id TEXT UNIQUE,
        granted_month TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        started_at TEXT,
        closed_at TEXT,
        settled_at TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_reward_sessions_one_open
        ON ad_reward_sessions (user_id) WHERE status IN ('prepared', 'started')`,
      `CREATE INDEX IF NOT EXISTS idx_ad_reward_sessions_user_month
        ON ad_reward_sessions (user_id, reserved_month, status)`,
      `CREATE INDEX IF NOT EXISTS idx_ad_reward_sessions_status_created
        ON ad_reward_sessions (status, created_at)`,
      `CREATE TABLE IF NOT EXISTS ad_reward_callbacks (
        transaction_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        ad_unit TEXT NOT NULL,
        session_id TEXT,
        rewarded_at TEXT,
        reward_month TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'settled')),
        outcome TEXT,
        attempts INTEGER NOT NULL DEFAULT 1,
        received_at TEXT NOT NULL,
        settled_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ad_reward_callbacks_user ON ad_reward_callbacks (user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_ad_reward_callbacks_status ON ad_reward_callbacks (status, received_at)`,
      `ALTER TABLE ad_reward_credits ADD COLUMN session_id TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_reward_credits_session
        ON ad_reward_credits (session_id) WHERE session_id IS NOT NULL`,
    ],
  },
  {
    // **사용 기록 2판의 정해진 칸**(2026-10-26, `docs/spec/usage-events.md` §7). 지시서 10장 — 준비시간·첫 경험·
    // 저장·직접 입력·광고·결제 계측. 큰 JSON 을 `detail` 에 끼우지 않고 칸마다 열을 하나씩 둔다(`UsageEventPropsSchema`
    // 와 한 쌍 — 칸을 늘리면 둘 다). 옛 행(1판)은 전부 NULL 이고 `schema_version` NULL 은 1판이다.
    // `entitlement_source` 는 앱이 아니라 서버가 **받는 순간** 계정 상태로 찍는다(paid/trial/admin/promo/free).
    // 문구 원문·관심기업·기사 원문을 담을 칸은 없다. 보관은 기존 행과 같이 1년(`USAGE_EVENT_RETENTION_DAYS`).
    //
    // ⚠ 배포 직후 창: 새 쓰기 경로(`routes/events.ts`)는 이 열을 **언제나** 넣으므로 열이 없으면 INSERT 가 던져
    //   500 이다 — 앱은 큐를 지우지 않고 다시 보낸다(fail-closed, 잃는 것 없음). 옛 열만 넣는 갈래를 두지 않는다.
    id: 142,
    name: 'usage-events-v2-fields',
    statements: [
      `ALTER TABLE usage_events ADD COLUMN schema_version INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN platform TEXT`,
      `ALTER TABLE usage_events ADD COLUMN app_version TEXT`,
      `ALTER TABLE usage_events ADD COLUMN feature_version TEXT`,
      `ALTER TABLE usage_events ADD COLUMN attempt_id TEXT`,
      `ALTER TABLE usage_events ADD COLUMN entitlement_source TEXT`,
      `ALTER TABLE usage_events ADD COLUMN scope TEXT`,
      `ALTER TABLE usage_events ADD COLUMN language TEXT`,
      `ALTER TABLE usage_events ADD COLUMN revision TEXT`,
      `ALTER TABLE usage_events ADD COLUMN cache_state TEXT`,
      `ALTER TABLE usage_events ADD COLUMN target_count INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN completed_count INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN bytes INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN duration_ms INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN error_code TEXT`,
      `ALTER TABLE usage_events ADD COLUMN outcome TEXT`,
      `ALTER TABLE usage_events ADD COLUMN reason TEXT`,
      `ALTER TABLE usage_events ADD COLUMN method TEXT`,
      `ALTER TABLE usage_events ADD COLUMN step TEXT`,
      `ALTER TABLE usage_events ADD COLUMN pack_id TEXT`,
      `ALTER TABLE usage_events ADD COLUMN is_first INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN prepared INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN reuse_location TEXT`,
      `ALTER TABLE usage_events ADD COLUMN charged_source TEXT`,
      `ALTER TABLE usage_events ADD COLUMN usage_month TEXT`,
      `ALTER TABLE usage_events ADD COLUMN result_id TEXT`,
      `ALTER TABLE usage_events ADD COLUMN request_id TEXT`,
      `ALTER TABLE usage_events ADD COLUMN char_count INTEGER`,
      `ALTER TABLE usage_events ADD COLUMN content_mode TEXT`,
      `ALTER TABLE usage_events ADD COLUMN surface TEXT`,
      `ALTER TABLE usage_events ADD COLUMN product_id TEXT`,
      `ALTER TABLE usage_events ADD COLUMN store_offer TEXT`,
      `ALTER TABLE usage_events ADD COLUMN from_plan TEXT`,
      `ALTER TABLE usage_events ADD COLUMN to_plan TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_usage_events_attempt ON usage_events (attempt_id) WHERE attempt_id IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_usage_events_user_type_time ON usage_events (user_id, type, occurred_at)`,
    ],
  },
  {
    // **응원 변주·짧은 기상 인사**(2026-10-26, v1.3 W09 — `docs/spec/voice-and-message.md` §5-4).
    //  - `stock_content_releases`: 환경마다 공개한 문구 묶음(`cheer_v2`·`wake_v1`). 게시 스크립트가 4목소리 × 3언어가 다
    //    올라간 것을 확인한 뒤 적고(`publish:stock -- --release`), 매니페스트·`expected_variants`·클론 보충이 한 요청에서
    //    같이 읽는다. 사람과 묶이지 않는 운영 표라 탈퇴 파기 대상이 아니다. 되돌리지 않는다.
    //  - `alarms.cheer_mode`·`cheer_pinned_content_id`: 응원 테마의 '다양하게 / 이 문구로 고정' 저장값(서버 사본).
    //    값이 왔을 때만 쓴다 — 없는 요청은 지금과 같은 행을 남긴다.
    //  - `voice_prerender_queue.content_sets`: 그 클론에 요청된 보충 묶음(JSON 배열, 남긴다 — 교체 회차가 같이 굽는다).
    //    `supplement`: 이번 pending 회차가 보충인가 — 우선순위 맨 뒤, `prerender-status` 는 done 으로 답한다.
    id: 143,
    name: 'cheer-variants-and-stock-content-releases',
    statements: [
      `CREATE TABLE IF NOT EXISTS stock_content_releases (
        content_set TEXT PRIMARY KEY,
        released_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `ALTER TABLE alarms ADD COLUMN cheer_mode TEXT`,
      `ALTER TABLE alarms ADD COLUMN cheer_pinned_content_id TEXT`,
      `ALTER TABLE voice_prerender_queue ADD COLUMN content_sets TEXT`,
      `ALTER TABLE voice_prerender_queue ADD COLUMN supplement INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    // **추가 음성팩**(2026-10-26, v1.3 W13 — `docs/spec/voice-packs.md`). 권리를 확인한 고정 클립 묶음이다.
    //  - 팩 목소리는 `voice_profiles` 행이 **아니다** — `voice_id`(…-9100- 대역)를 따로 둔다. 그래야 직접 입력 합성·
    //    목소리 등록·접근권 대조가 그 목소리를 모른다(스펙 §1).
    //  - `rights_*`·`existing_*` 는 **내부 값**이다. 앱 API 는 `toPublicPack` 화이트리스트로만 내려간다. 계약서 원문은
    //    올리지 않고 위치(`rights_evidence_ref`)만 적는다.
    //  - 클립은 draft 에서만 바뀐다. 같은 자리를 바꾸면 새 id 가 나고 `content_revision` 이 오른다.
    //  - `voice_pack_events` 는 감사 기록이다 — 사람을 가리키는 값이 없다(콘솔은 비밀번호 하나라 행위자를 가르지 못한다).
    //  - 사람과 묶이는 표가 아니라 탈퇴 파기 대상이 아니다(받은 팩 목록은 기기에만 있다).
    //  - **행을 심지 않는다** — 첫 팩은 외부 권리/음원 대기다(스펙 §0).
    id: 144,
    name: 'voice-packs',
    statements: [
      `CREATE TABLE IF NOT EXISTS voice_packs (
        id TEXT PRIMARY KEY,
        voice_id TEXT NOT NULL UNIQUE,
        content_revision INTEGER NOT NULL DEFAULT 1,
        speaker_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        usage_note TEXT NOT NULL DEFAULT '',
        language TEXT NOT NULL CHECK (language IN ('ko', 'en', 'ja')),
        min_android_build INTEGER NOT NULL DEFAULT 0,
        min_ios_build INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'published', 'suspended')),
        rights_status TEXT NOT NULL DEFAULT 'pending' CHECK (rights_status IN ('pending', 'verified', 'expired', 'revoked')),
        rights_evidence_ref TEXT NOT NULL DEFAULT '',
        rights_valid_from TEXT,
        rights_valid_until TEXT,
        rights_allowed_text TEXT NOT NULL DEFAULT '',
        rights_allowed_regions TEXT NOT NULL DEFAULT '[]',
        existing_file_terms TEXT NOT NULL DEFAULT 'stop_on_suspend'
          CHECK (existing_file_terms IN ('stop_on_suspend', 'until_rights_end', 'until_date')),
        existing_playback_until TEXT,
        published_at TEXT,
        suspended_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS voice_pack_clips (
        id TEXT PRIMARY KEY,
        pack_id TEXT NOT NULL,
        category TEXT NOT NULL,
        variant INTEGER NOT NULL,
        text TEXT NOT NULL,
        audio_key TEXT NOT NULL,
        audio_format TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (pack_id, category, variant)
      )`,
      `CREATE TABLE IF NOT EXISTS voice_pack_events (
        id TEXT PRIMARY KEY,
        pack_id TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        actor TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_voice_pack_events_pack ON voice_pack_events (pack_id, created_at)`,
    ],
  },  {
    // **아침 소식 제거**(2026-10-27, 오너 결정 — "당장 할 생각은 없으니 코드도 제거"). #137 이 만든 표 넷을 지운다.
    // 운영·스토어에 나간 적 없는 기능이라(develop 에만 있었다) 표를 읽고 쓰는 코드는 같은 배포에서 이미 사라졌다 —
    // 배포 → 마이그레이션 창에 옛 표를 부르는 경로가 없다. 탈퇴 파기의 `briefing_interests` 줄도 함께 지웠다.
    // 인덱스는 표와 함께 지워진다. `IF EXISTS` 라 #137 이 돈 적 없는 DB 에서도 그대로 지나간다.
    id: 145,
    name: 'drop-morning-briefing',
    statements: [
      `DROP TABLE IF EXISTS briefing_interests`,
      `DROP TABLE IF EXISTS briefing_items`,
      `DROP TABLE IF EXISTS briefing_fetch_state`,
      `DROP TABLE IF EXISTS briefing_corp_codes`,
    ],
  },
  {
    // **닉네임 칸을 지운다**(2026-10-29 오너 — "가입 때도 안 받아도 돼, 테이블에서 그거 자체를 삭제"). 혼자 쓰는 앱이라 부를
    // 이름이 필요 없다. 같은 배포에서 이 칸을 읽고 쓰는 코드가 모두 빠졌다 — 배포 → 마이그레이션 창에 새 코드는 이 칸을 부르지
    // 않고, 칸이 nullable 이라 이름 없는 INSERT 도 옛 스키마에서 그대로 통과한다. 옛 앱(1.2.16)에는 응답의 `name` 을 빈 문자열로
    // 싣는다(`routes/auth.ts` 의 `LEGACY_EMPTY_NAME`). 이 칸을 참조하는 색인·뷰·트리거는 없다(_kst 뷰는 이미 모두 지웠다).
    // 이미 지운 DB 에서 다시 돌면 'no such column' 이라 그대로 지나간다(`isIdempotentDDLError`).
    id: 146,
    name: 'drop-users-name',
    statements: [`ALTER TABLE users DROP COLUMN name`],
  },
  {
    // **서버 알람 사본을 지운다**(2026-10-29 오너 — "서버 사본은 필요 없다, 이번에 같이 지워"). 알람의 원본은 언제나 기기였고
    // 서버 행은 사본이었다. 사본을 읽던 곳은 같은 배포에서 모두 걷었다 — 목소리 회수 대상(계정 단위 신호만 남았다), 직접 입력
    // 음원 보존 예외(직접 입력 음성은 이제 목소리를 지울 때까지 둔다), 응원 보충 신호(앱이 `POST /voice/:id/content-supplement`
    // 로 알린다), 스톡 클립 삭제·은퇴 힌트, 관리자 테마 표(사용 기록에서 센다), 탈퇴·이용권 정리의 행 삭제. 옛 앱의 올리기
    // (`POST/PATCH/DELETE /alarm`)는 저장 없이 되돌려 준다 — 배포 → 마이그레이션 창에 이 표를 부르는 코드가 없다.
    // 이 표를 가리키는 외래 키·트리거는 없다(`alarm_creation_order` 와 그 트리거는 #131 에서 지웠다). 색인은 표와 함께 지워진다.
    id: 147,
    name: 'drop-alarms',
    statements: [`DROP TABLE IF EXISTS alarms`],
  },
  {
    // **관리자 비밀번호를 맞춰 본 횟수**(2026-11-02 — `lib/admin/password-attempts.ts`). 워커 메모리에 세면 연결마다 다른 서버로 가서
    // 실제로는 막히지 않았다(dev 실측). key_hash 는 IP 의 HMAC 이라 IP 를 그대로 적지 않는다. 배포 → 마이그레이션 창에는 이 표가 없어
    // 관리자 로그인이 500 이다(fail-closed) — 다시 시도하면 되고 앱 사용자와 무관하다.
    id: 148,
    name: 'admin-password-attempts',
    statements: [
      `CREATE TABLE IF NOT EXISTS admin_password_attempts (
        key_hash TEXT PRIMARY KEY,
        attempts INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      )`,
    ],
  },  {
    // **안 쓰는 칸·표를 지운다**(2026-11-09 오너 "정리해도 되는 것들은 지워 봐" — 안 쓰는 DB·코드 감사에서 '안 읽힌다'·'지워도
    // 안전하다' 두 갈래 검증을 모두 통과한 것만). 지우지 않은 것과 그 이유는 그때의 감사 문서에 있었다(2026-12-17 에 지웠다 — git 이력).
    //  - `weather_region_daily`: 공식 예보로 바꾼 #127 뒤로 읽고 쓰는 코드가 없다(새 원천은 `weather_region_daily_official`).
    //  - 쓰기만 하고 아무도 읽지 않는 칸 — 같은 배포에서 쓰기를 뺐다: `event_likes.updated_at`, `tts_synthesis_usage.updated_at`,
    //    `manual_tts_usage.updated_at`, `voice_profile_change_ledger.updated_at`, `retained_billing_records.amount_currency`(늘 NULL),
    //    `voice_uploads.duration_ms`(길이는 R2 원본 메타에만 남긴다), `voice_packs.updated_at`.
    //  - 기본값으로만 채워지고 읽히지 않는 칸 — 코드를 바꿀 것이 없다: `stock_content_releases.released_at`, `plans.created_at`,
    //    `paid_voice_retention.created_at`, `voice_profile_change_ledger.created_at`.
    // 배포 → 마이그레이션 창: 새 코드는 이 칸들을 부르지 않고, 빠진 칸은 모두 nullable 이거나 기본값이 있어 옛 스키마에서도 INSERT 가
    // 그대로 통과한다. 이 칸들을 부르는 색인·뷰·트리거·CHECK·외래 키는 없다(있으면 'after drop column' 으로 빨간불이 된다).
    // **non-atomic** 이다 — 다시 돌 때 이미 지운 칸은 'no such column' 관용(`isIdempotentDDLError`)으로 지나가야 한다.
    id: 149,
    name: 'drop-unused-columns-and-weather-region-daily',
    statements: [
      `DROP TABLE IF EXISTS weather_region_daily`,
      `ALTER TABLE event_likes DROP COLUMN updated_at`,
      `ALTER TABLE tts_synthesis_usage DROP COLUMN updated_at`,
      `ALTER TABLE manual_tts_usage DROP COLUMN updated_at`,
      `ALTER TABLE voice_profile_change_ledger DROP COLUMN updated_at`,
      `ALTER TABLE voice_profile_change_ledger DROP COLUMN created_at`,
      `ALTER TABLE retained_billing_records DROP COLUMN amount_currency`,
      `ALTER TABLE voice_uploads DROP COLUMN duration_ms`,
      `ALTER TABLE voice_packs DROP COLUMN updated_at`,
      `ALTER TABLE stock_content_releases DROP COLUMN released_at`,
      `ALTER TABLE plans DROP COLUMN created_at`,
      `ALTER TABLE paid_voice_retention DROP COLUMN created_at`,
    ],
  },
  {
    // **겹치는 색인을 지운다**(2026-11-09, 같은 감사). `idx_generated_audio_assets_user(user_id, created_at DESC)` 는 #139 의
    // `idx_generated_audio_assets_logical` 이 user_id 로 시작해 같은 조회를 받는다. 칸 DROP 과 섞지 않는다(#89/#90 선례 — 롤백
    // 단위를 가른다). **#139 보다 뒤 번호여야 한다** — prod 는 1.3 릴리스에서 #139 가 먼저 대신할 색인을 만든다. IF EXISTS 라 멱등이다.
    id: 150,
    name: 'drop-redundant-generated-audio-user-index',
    statements: [`DROP INDEX IF EXISTS idx_generated_audio_assets_user`],
  },
  {
    // **카카오 로그인**(2026-11-14). 회원번호를 `kakao_id` 에 둔다 — 구글 `google_id`·애플 `apple_id` 와 같은 자리다.
    // 회원번호는 앱마다 고정이라 한 카카오계정은 한 행에만 붙는다(부분 유니크 색인).
    // 배포 → 마이그레이션 창(CLAUDE.md 「배포가 마이그레이션보다 먼저 돈다」)에는 `POST /auth/kakao` 가 이 칸을 찾다가
    // 500 으로 끝난다(fail-closed) — 아직 카카오 로그인을 싣는 앱이 없고, 있어도 다시 누르면 된다.
    id: 151,
    name: 'users-kakao-id',
    statements: [
      `ALTER TABLE users ADD COLUMN kakao_id TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_kakao_id
        ON users(kakao_id)
        WHERE kakao_id IS NOT NULL`,
    ],
  },
  {
    // **쓰기만 하고 아무도 읽지 않는 칸을 지운다**(2026-11-23, #149 의 다음 회차).
    //  - `users.updated_at`·`push_tokens.updated_at`: 고칠 때마다 적기만 했다.
    //  - 표 `voice_draft_attempt_usage`: 목소리 초안 시도를 세기만 했다(아무것도 막지 않고, 두 앱 모두 그 수를 읽지 않는다 —
    //    `GET /voice/draft-quota` 는 옛 iOS 디코딩 호환으로 `limit/used/remaining` 을 0 으로 싣는다). ⚠ **이 표를 부르는 코드
    //    (탈퇴 파기의 DELETE 포함)를 먼저 걷어낸 배포 뒤에 돈다** — 표가 사라진 뒤에 그 DELETE 가 남아 있으면 파기 트랜잭션이 통째로
    //    실패한다. 그래서 같은 회차의 코드에서 모두 뺐다.
    //  - `message_library.in_use`·`in_use_updated_at`·`last_used_at`: 사용 기록(`manual_message_attached`·`released`)을 받아
    //    적던 '사용중' 표시. 읽는 곳이 없고(지우는 문은 목소리 삭제 하나다 — `docs/spec/usage-events.md` §5), 같은 사실은
    //    `usage_events` 에 그대로 남는다.
    //  - `weather_region_daily_official.dust_level`(먼지 원천을 쓰지 않아 늘 NULL), `store_download_sync.last_success_at`(관리자 화면이
    //    읽지 않는다), `store_report_instances.ingested_at`(중복 거르기는 `instance_id`, 정리는 `processing_date` 로 한다).
    // 배포 → 마이그레이션 창: 새 코드는 이 칸들을 부르지 않고, 남은 칸은 nullable 이거나 기본값이 있어 옛 스키마에서도 INSERT·
    // UPDATE 가 그대로 통과한다. 이 칸들을 부르는 색인·뷰·트리거·CHECK·외래 키는 없다.
    // **non-atomic** 이다 — 다시 돌 때 이미 지운 칸은 'no such column' 관용(`isIdempotentDDLError`)으로 지나간다(#149 와 같다).
    id: 152,
    name: 'drop-write-only-columns',
    statements: [
      `ALTER TABLE users DROP COLUMN updated_at`,
      `ALTER TABLE push_tokens DROP COLUMN updated_at`,
      `DROP TABLE IF EXISTS voice_draft_attempt_usage`,
      `ALTER TABLE message_library DROP COLUMN in_use`,
      `ALTER TABLE message_library DROP COLUMN in_use_updated_at`,
      `ALTER TABLE message_library DROP COLUMN last_used_at`,
      `ALTER TABLE weather_region_daily_official DROP COLUMN dust_level`,
      `ALTER TABLE store_download_sync DROP COLUMN last_success_at`,
      `ALTER TABLE store_report_instances DROP COLUMN ingested_at`,
    ],
  },
  {
    // **아무도 쓰지도 읽지도 않는 애플 구독 칸을 지운다**(2026-11-23, 같은 감사). #96 이 StoreKit 2 를 위해 되살렸지만 애플 결제는
    // `store_transactions`(provider='apple')에 적는 것으로 구현됐다 — 그 뒤 이 칸을 쓰는 코드가 한 번도 없다(이 칸을 쓴 코드는
    // 2026-05-19~20 하루뿐이었고, 그 뒤 #82 가 dev·prod 전부 NULL 을 확인하고 지웠다). 그러니 운영 값도 전부 NULL 이다.
    // 이름으로 부르는 곳이 없고, `SELECT s.*` 한 곳(`billing-reconciliation.ts` 의 `readSubscription`)은 응답으로 나가지 않는다.
    // **색인을 먼저 지운다** — DROP COLUMN 은 그 칸을 부르는 색인이 남아 있으면 실패한다(#82 와 같은 순서). 칸 DROP 과 같은 회차인
    // 것은 색인이 칸을 지우는 선행 조건이라서다. non-atomic — 다시 돌면 'no such index'·'no such column' 관용으로 지나간다.
    id: 153,
    name: 'drop-unused-subscription-apple-columns',
    statements: [
      `DROP INDEX IF EXISTS idx_subscriptions_apple_transaction`,
      `DROP INDEX IF EXISTS idx_subscriptions_apple_original`,
      `ALTER TABLE subscriptions DROP COLUMN apple_transaction_id`,
      `ALTER TABLE subscriptions DROP COLUMN apple_original_transaction_id`,
      `ALTER TABLE subscriptions DROP COLUMN apple_product_id`,
    ],
  },
  {
    // **은퇴한 기능의 표·칸을 지운다**(2026-11-23 오너 — 플러스를 무료로 얻는 길은 스토어의 1개월 무료 체험 하나다).
    //  - `plan_grants`(#134, 관리자 기간 지급): 운영에 나간 적이 없다(prod 는 #132). 지급·회수·뒷정리 크론·응답의 `plan_grant`
    //    칸·탈퇴 파기의 DELETE 를 같은 회차의 코드에서 모두 뺐다.
    //  - `voice_pack_events`·`voice_pack_clips`·`voice_packs`(#144, 추가 음성팩): 스토어 앱에 실린 적이 없고 운영에 게시한 팩도
    //    0개다. 앱 API·관리자 검수 화면·가져오기 스크립트를 같은 회차에서 뺐다. 외래 키는 없지만 자식(사건·클립)부터 지운다.
    //  - `usage_events.pack_id`(#142): 음성팩 칸이다 — 사용 기록 스키마에서 뺐고(옛 큐가 실어 오면 받고 버린다,
    //    `packages/shared` 의 `usage-event.ts`) 쓰는 곳도 읽는 곳도 없다. nullable 이라 옛 스키마에서도 INSERT 가 그대로 통과한다.
    //  ⚠ **남기는 것** — `promo_codes`·`promo_code_redemptions`: 프로모 코드는 2026-10-12 에 없앴지만 처리방침이 그 기록을 적고
    //    있고 전자상거래법상 5년 보존 대상일 수 있어, 오너가 확인하기 전에는 지우지 않는다(탈퇴 파기의 사용 기록 DELETE 도 그대로).
    // 배포 → 마이그레이션 창: 새 코드는 이 표·칸을 부르지 않는다(지운 표를 부르는 문장이 남으면 그 트랜잭션이 통째로 실패한다 —
    // 탈퇴 파기의 `plan_grants` DELETE 를 같은 회차에서 뺀 이유다). 이 칸을 부르는 색인·뷰·트리거·CHECK 는 없고, 표의 색인은
    // 표와 함께 지워진다. **non-atomic** — 다시 돌면 `IF EXISTS` 와 'no such column' 관용(`isIdempotentDDLError`)으로 지나간다.
    id: 154,
    name: 'drop-retired-plan-grants-and-voice-packs',
    statements: [
      `DROP TABLE IF EXISTS plan_grants`,
      `DROP TABLE IF EXISTS voice_pack_events`,
      `DROP TABLE IF EXISTS voice_pack_clips`,
      `DROP TABLE IF EXISTS voice_packs`,
      `ALTER TABLE usage_events DROP COLUMN pack_id`,
    ],
  },
  {
    // **겹친 구글 로그인 색인을 지운다**(2026-11-29, 안 쓰는 스키마 감사의 남은 한 줄). #2 가 users 를 다시 만들며 칸 정의를
    // `google_id TEXT UNIQUE` 로 두었고, 같은 회차에 부분 고유 색인 `idx_users_google_id`(… WHERE google_id IS NOT NULL)도 만들었다.
    // SQLite 의 UNIQUE 는 NULL 을 여럿 허용하므로 둘은 **같은 제약**이고, 조회도 자동 색인(`sqlite_autoindex_users_2`)이 받는다.
    // 운영·dev DB 를 2026-11-29 에 읽기 전용으로 읽어 두 DB 모두 그 자동 색인이 google_id 의 고유 색인으로 있는 것을 확인했다 —
    // 이 색인을 지워도 중복 가입을 막는 장치는 남는다. 코드는 이 색인을 이름으로 부르지 않는다(배포 → 마이그레이션 창 무관).
    id: 155,
    name: 'drop-duplicate-users-google-id-index',
    statements: [`DROP INDEX IF EXISTS idx_users_google_id`],
  },
  {
    // **기본 목소리 인사말 문구를 새로 썼다**(2026-11-30 오너 검수 — 목소리 소개). 이름 끝은 바뀐 게시 문구의 지문이다
    // (`STOCK_FINGERPRINT_IN_NAME` — 테스트가 지금 문구와 대조한다).
    //
    // ⚠ **행을 은퇴시키지도 지우지도 않는다** — 하는 일이 없는 것이 맞다. 인사말 클립은 알람이 묻지 않고(목소리 소개라 테마가
    //   아니다 — 스펙 §2), 앱은 자기 번들(`res/raw/voice_greeting_*`)을 튼다. 서버의 인사말 4목소리 × 3언어는
    //   `npm run publish:stock -- --category greeting` 의 교체 갈래가 **같은 message_id** 에 새 문구·새 소리(끝 무음 포함 —
    //   `clipTailSilenceMs`)로 갈아 끼운다(§5-3 「제자리 교체」와 같은 길). 클론의 인사 시드는 그대로라 다시 굽지 않는다.
    // 코드가 이 결과에 기대지 않는다 — 배포→마이그레이션 창 문제가 없다.
    id: 156,
    name: 'refresh-stock-clips-greeting-2026-11-30-221df1b70006a2fe',
    statements: [`SELECT 1`],
  },
  {
    // **말투 분석을 없앴다**(2026-12-06 오너 — Gemini 를 통째로 뺐다. 등록 목소리의 대사는 기본 목소리 대사 그대로다).
    // 분석이 돌다 멈춘 `pending` 과 재시도를 기다리던 `failed` 를 '대상 아님'(NULL)으로 접는다 — 옛 앱(1.3)은 `failed` 인
    // 목소리에 '다시 시도' 줄을 그리는데, 다시 해 줄 분석이 없다. 끝난 분석(`done`)과 그 결과(`speech_style`)는 건드리지
    // 않는다(쓰는 코드는 없다 — 칸은 다음 정리 때 지운다). 코드가 이 결과에 기대지 않는다 — 사전렌더는 이제 이 상태를 보지
    // 않고, 옛 앱의 재시도 라우트는 남은 `failed` 를 스스로 접는다(배포→마이그레이션 창 문제가 없다).
    id: 157,
    name: 'retire-speech-style-analysis-status',
    statements: [
      `UPDATE voice_profiles SET speech_style_status = NULL WHERE speech_style_status IN ('pending', 'failed')`,
    ],
  },  {
    // 랜딩 이벤트 페이지를 지웠다(2026-12-07 오너 — "아예 완전히"). 좋아요 카운터(#… `event_likes`)와 Perso 슬롯 커서
    // (`event_slot_cursor`)는 그 라우트(`routes/event.ts`)만 읽고 썼다. 둘 다 사용자와 묶이지 않는 공개 카운터·작업 상태라
    // 계정·알람 행과 무관하다. 같은 배포에서 라우트를 뺐으니 이 표를 부르는 코드가 없다(배포→마이그레이션 창에도 안전하다).
    id: 158,
    name: 'drop-landing-event-tables',
    statements: [`DROP TABLE IF EXISTS event_likes`, `DROP TABLE IF EXISTS event_slot_cursor`],
  },
  {
    // 말투 분석 결과(JSON)를 담던 칸이다(#66). 2026-12-06 에 말투 분석·문구 생성(Gemini)을 통째로 지워 읽는 코드가 없고,
    // 같은 배포에서 초안 → 등록 승격의 복사도 뺐다(`routes/voice-profile.ts`). 녹음을 받아쓴 글에서 뽑은 값이라 남겨 둘
    // 이유도 없다. 계정·목소리 행은 그대로다. 옛 앱이 읽는 `speech_style_status` 는 남긴다.
    id: 159,
    name: 'drop-voice-speech-style',
    statements: [`ALTER TABLE voice_profiles DROP COLUMN speech_style`],
  },
  {
    // 프로모 코드 이력을 지운다(2026-12-07 오너 — "지워"). 코드는 2026-10-12(#890)에 없앴고 표만 이력으로 남겨 두었다(#154 때
    // 보존 여부 확인 전이라 남김). 읽고 쓰는 코드가 없다 — 탈퇴 파기의 `DELETE FROM promo_code_redemptions` 도 같은 배포에서
    // 뺐다. 자식(사용 내역)을 먼저 지운다. 계정·구독·결제 기록(`store_transactions`·`retained_billing_records`)은 그대로다.
    id: 160,
    name: 'drop-promo-code-tables',
    statements: [`DROP TABLE IF EXISTS promo_code_redemptions`, `DROP TABLE IF EXISTS promo_codes`],
  },
  {
    // 목소리의 관계·호칭·결·말투 분석 상태 칸을 지운다(2026-12-07 오너 — "싹 지워"). 넷 다 Gemini 가 문구를 쓰던 시절의
    // 재료였고, 2026-12-06 부터 등록 목소리는 기본 목소리 대사를 그대로 읽는다. 같은 배포에서 읽고 쓰는 코드를 뺐다 —
    // 옛 앱(1.3)이 보내는 값은 받고 버리고, 응답에서 빠진 칸은 그 앱의 모델이 전부 선택 칸이라 없어도 읽힌다.
    // `voice_energy` 는 1.2.10 만 보내던 값이다(최소 지원 39·15 아래). 목소리 행 자체는 그대로다.
    id: 161,
    name: 'drop-voice-persona-columns',
    statements: [
      `ALTER TABLE voice_profiles DROP COLUMN relationship_label`,
      `ALTER TABLE voice_profiles DROP COLUMN listener_title`,
      `ALTER TABLE voice_profiles DROP COLUMN voice_energy`,
      `ALTER TABLE voice_profiles DROP COLUMN speech_style_status`,
    ],
  },
  {
    // 관리자 콘솔의 광고 수익(AdMob 보고서 — `lib/admin/ad-revenue.ts`, 스펙 admin-console 「광고 수익」, 2026-12-15 오너).
    // 날짜 × 플랫폼 × 형식마다 한 줄이고 다시 받으면 덮는다. 수익은 마이크로 단위(1원 = 1,000,000)다. 상태 표는 한 줄뿐이다
    // (받아 본 날짜 범위 — 그 안에서 줄이 없는 날은 0 이다). 사람을 가리키는 값이 없다.
    id: 162,
    name: 'ad-revenue-daily',
    statements: [
      `CREATE TABLE IF NOT EXISTS ad_revenue_daily (
        day TEXT NOT NULL,
        platform TEXT NOT NULL,
        format TEXT NOT NULL,
        earnings_micros INTEGER NOT NULL DEFAULT 0,
        impressions INTEGER NOT NULL DEFAULT 0,
        clicks INTEGER NOT NULL DEFAULT 0,
        ad_requests INTEGER NOT NULL DEFAULT 0,
        matched_requests INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL,
        fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (day, platform, format)
      )`,
      `CREATE TABLE IF NOT EXISTS ad_revenue_sync (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_attempt_at TEXT,
        last_success_at TEXT,
        last_error TEXT,
        covered_from TEXT,
        covered_to TEXT
      )`,
    ],
  },
  {
    // 운영·dev 에만 남은 `voice_profiles.perso_voice_id` 를 지운다(2026-12-17 DDL 점검). 커밋 6f092a0c 가 #1 의 본문에서
    // 이 칸을 뺐지만 원장은 id 만 보고 재실행하지 않아, 이미 적용된 DB 에는 칸이 남아 있었다(`test/schema-fresh.test.ts` 머리 주석).
    // Perso 는 2026-12-07 에 키까지 지웠고 운영 11행 전부 NULL 이다. 새 DB 에는 칸이 없으므로 여기서는 'no such column' 이
    // 나고, 그건 `isIdempotentDDLError` 가 이미 적용된 것으로 받는다.
    id: 163,
    name: 'drop-voice-profiles-perso-voice-id',
    statements: [`ALTER TABLE voice_profiles DROP COLUMN perso_voice_id`],
  },
  {
    // 설치 식별자 계정(2026-12-30 오너, 1.5 — `docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」).
    // 앱이 처음 열릴 때 만드는 무작위 UUID 의 **SHA-256(hex)** 한 줄이 계정 하나를 가리킨다 — 원문은 저장하지 않는다.
    // 한 계정에 설치가 여럿 붙을 수 있다(옛 로그인 계정을 여러 기기에서 바꾼 경우·구매 복원으로 옮긴 경우). 사람 행의 FK
    // 자식이라 탈퇴 신청(`requestAccountDeletion`)과 파기(`purgeUserAccount`)가 사람 행보다 먼저 지운다.
    id: 164,
    name: 'app-installs',
    statements: [
      `CREATE TABLE IF NOT EXISTS app_installs (
        install_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_app_installs_user_id ON app_installs(user_id)`,
    ],
  },
  {
    // 앱을 지운 사람의 계정 정리(`lib/abandoned-accounts.ts`, 2026-12-30 오너). 오래 연결이 없는 무료 계정의 기기에 보이지
    // 않는 확인 신호를 보낸 시각이다 — 같은 기기에 7일에 한 번만 보내려고. 이 칸을 읽는 것은 cron 하나뿐이라 배포 직후
    // 칸이 없으면 그 틱만 실패하고(기록만 남는다) 다음 틱이 다시 한다.
    id: 165,
    name: 'push-tokens-probed-at',
    statements: [`ALTER TABLE push_tokens ADD COLUMN probed_at TEXT`],
  },
];
// Errors that mean the statement was already applied — safe to ignore so
// we can recover databases whose `_migrations` ledger is out of sync with
// reality (e.g. partial historical migration runs before the ledger existed).
function isIdempotentDDLError(message: string): boolean {
  const lower = message.toLowerCase();
  // ⚠ 'no such column' 관용보다 **먼저** 걸러야 하는 진짜 실패가 하나 있다.
  // 인덱스가 참조하는 컬럼을 DROP 하면 libSQL 이
  //   `error in index ix after drop column: no such column: prof`
  // 를 던지는데, 이건 "이미 적용됨"이 아니라 "DROP 이 실패했다"는 뜻이다. 아래 관용에
  // 삼켜지면 컬럼은 그대로인데 _migrations 에는 성공으로 찍혀 **다시는 재시도되지 않고**
  // 배포는 초록불이라 dev/prod 스키마가 조용히 갈라진다. 실패 메시지에만 이 조각이
  // 들어가므로 한 줄로 두 경우를 정확히 가른다.
  if (lower.includes('after drop column')) return false;
  return (
    lower.includes('duplicate column name') ||
    lower.includes('already exists') ||
    lower.includes('no such index') ||
    // DROP COLUMN/VIEW 재실행 시(이미 제거된 컬럼/뷰) — 마이그레이션 #50.
    lower.includes('no such column') ||
    lower.includes('no such view')
  );
}

/**
 * 이 번들이 아는 마이그레이션 최대 id.
 *
 * 배포 전파 확인용이다 — 워커가 아직 옛 번들이면 새 id 를 '모르는 id' 로 건너뛰고 빈 결과를
 * 돌려주는데, 호출자는 그걸 '이미 적용됨' 과 구분할 수 없다. 이 값을 함께 내려 주면 호출자가
 * "내가 올리려는 마이그레이션을 저쪽이 아는가" 를 먼저 물어볼 수 있다.
 */
export function migrationMaxId(): number {
  return migrations.reduce((max, migration) => Math.max(max, migration.id), 0);
}

/** 테스트가 러너의 관용 판정을 직접 고정할 수 있게 노출한다(프로덕션 호출부 없음). */
export const __isIdempotentDDLErrorForTest = isIdempotentDDLError;

/**
 * 한 마이그레이션의 문장들을 적용한다. 두 진입점(runMigrations·runMigrationsRange)이
 * 같은 규칙으로 돌도록 여기 한 곳에 모은다.
 *  - `atomic`: 한 트랜잭션(batch)으로 묶어 실패 시 통째로 롤백한다.
 *  - 그 외: 문장별 autocommit + idempotent DDL 에러 관용(#5·#17 처럼 같은 컬럼을 중복
 *    ALTER 하는 과거 마이그레이션이 있다).
 */
async function applyMigrationStatements(db: Client, migration: Migration): Promise<void> {
  if (migration.atomic) {
    // 기록까지 한 batch — 커밋되면 둘 다, 아니면 둘 다 없다. 응답만 잃어도 다음 실행은 기록을 보고 건너뛴다.
    await db.batch(
      [...migration.statements, { sql: 'INSERT INTO _migrations (id, name) VALUES (?, ?)', args: [migration.id, migration.name] }],
      'write',
    );
    return;
  }
  for (const stmt of migration.statements) {
    try {
      await db.execute(stmt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isIdempotentDDLError(msg)) throw err;
    }
  }
}

/**
 * Run only migrations whose id falls inside [fromId, toId] (inclusive).
 * Useful for batched init under Workers' subrequest cap. Idempotent —
 * skips DDL errors that imply the statement is already applied.
 */
export async function runMigrationsRange(
  db: Client,
  fromId: number,
  toId: number,
): Promise<string[]> {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    )`,
  );
  const applied = await db.execute('SELECT id FROM _migrations ORDER BY id');
  const appliedIds = new Set(applied.rows.map((r) => Number(r.id)));
  const ran: string[] = [];
  for (const migration of migrations) {
    if (migration.id < fromId || migration.id > toId) continue;
    if (appliedIds.has(migration.id)) continue;
    await applyMigrationStatements(db, migration);
    // atomic 은 위 batch 가 이미 적었다.
    if (!migration.atomic) {
      await db.execute({
        sql: 'INSERT INTO _migrations (id, name) VALUES (?, ?)',
        args: [migration.id, migration.name],
      });
    }
    ran.push(`${migration.id}_${migration.name}`);
  }
  return ran;
}

export function runMigrations(db: Client): Promise<string[]> {
  return runMigrationsRange(db, -Infinity, Infinity);
}
