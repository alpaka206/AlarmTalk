import { describe, it, expect, beforeEach, afterEach, vi, afterAll } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv, Env } from '../src/types';
import { createMockDB } from './helpers';
import {
  needsConsent,
  missingConsentType,
  missingConsentTypes,
  GENERAL_REQUIRED_CONSENTS,
  SENSITIVE_REQUIRED_CONSENTS,
  REQUIRED_CONSENT_TYPES,
  FEATURE_CONSENT_TYPES,
  ALLOWED_CONSENT_TYPES,
  CONSENT_MIN_POLICY_VERSION,
  USAGE_EVENT_MIN_PRIVACY_VERSION,
  CURRENT_POLICY_VERSION,
  ACCEPTED_POLICY_VERSIONS,
  loadLatestConsents,
  usageEventConsentSince,
  usageEventDetailConsentSince,
  USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION,
  consentAnswerIsCurrent,
  missingConsentTypesFrom,
} from '../src/lib/consent';
import { createClient } from '@libsql/client';
import { runMigrations } from '../src/lib/migrations';

// consentMiddleware 가 getDB 로 user_consents 를 조회한다. 게이트 테스트에서 동의 상태를
// 제어하기 위해 mock 한다. vi.mock 은 파일 상단으로 호이스트되며 factory 는 'mock' 으로
// 시작하는 변수만 참조할 수 있어 mockConsentRows 로 명명한다.
let mockConsentRows: Array<{ consent_type: string; policy_version: string; agreed: number }> = [];
// POST /user/consents 가 실제로 INSERT 한 값 — 저장되는 정책 버전을 직접 들여다보기 위해
// 기록해 둔다(요청 바디의 version 이 아니라 서버 값이 들어가야 한다).
let mockConsentInserts: Array<{ type: string; version: string; agreed: number }> = [];
vi.mock('../src/lib/db', () => {
  const execute = async (q: { sql: string; args?: unknown[] }) => {
    if (/INSERT INTO user_consents/i.test(q.sql)) {
      const args = (q.args ?? []) as unknown[];
      // (id, user_id, consent_type, policy_version, agreed)
      mockConsentInserts.push({
        type: String(args[2]),
        version: String(args[3]),
        agreed: Number(args[4]),
      });
      return { rows: [], rowsAffected: 1 };
    }
    if (/FROM user_consents/i.test(q.sql)) {
      return { rows: mockConsentRows, rowsAffected: 0 };
    }
    return { rows: [], rowsAffected: 0 };
  };
  const transaction = async () => {
    const tx = {
      closed: false,
      execute,
      batch: async () => {},
      executeMultiple: async () => {},
      commit: async () => {
        tx.closed = true;
      },
      rollback: async () => {
        tx.closed = true;
      },
      close: () => {
        tx.closed = true;
      },
    };
    return tx;
  };
  return { getDB: () => ({ execute, transaction }) };
});

const ENV: Env = {
  ELEVENLABS_API_KEY: 'x',
  TURSO_DATABASE_URL: 'x',
  TURSO_AUTH_TOKEN: 'x',
  GOOGLE_CLIENT_ID: 'x',
  JWT_SECRET: 'test-secret-32-chars-or-longer!',
  PASSWORD_PEPPER: 'pepper',
  ENVIRONMENT: 'test',
};

function consentRow(type: string, agreed = 1, version = CURRENT_POLICY_VERSION) {
  return { consent_type: type, policy_version: version, agreed };
}

/**
 * '가입 필수 동의를 다 갖춘 사용자' 의 행 목록. 목록을 손으로 나열하지 않고 소스의
 * REQUIRED_CONSENT_TYPES 에서 만들어, 필수 목록이 또 바뀌어도 픽스처가 따라오게 한다.
 * overrides 로 특정 유형만 미동의/다른 버전으로 비틀어 시나리오를 만든다.
 */
/**
 * 그 유형이 **지금 유효한 최소 버전**. 픽스처에 숫자를 박지 않기 위한 것이다 —
 * 박아 두면 최소 버전을 올릴 때마다 무관한 테스트가 무더기로 깨진다(2026-09-09 실제로
 * 19개가 깨졌다). 시나리오가 '유효한 기존 동의' 를 뜻하면 이 값을 쓴다.
 */
const SHIPPED_MIN_VERSION: Record<string, number> = { ...CONSENT_MIN_POLICY_VERSION };
/**
 * ⚠ 아래 시나리오 대부분은 **8판 재동의(2026-11-30) 전 최소 버전**으로 짠 판정 논리 회귀다(v3 기록 유효·처리방침만 재동의·
 * 마케팅 재유도·사용 기록 시각 경계). 값이 아니라 논리를 보므로 그 값으로 고정해 돌린다 — 지금 값은
 * '최소 버전은 …' 테스트가 [SHIPPED_MIN_VERSION] 으로 고정하고, 8판 재동의 자체는 '8판 재동의' 묶음이 본다.
 */
const PRE_RECONSENT_MIN_VERSION: Record<string, number> = {
  terms: 3, privacy: 5, age14: 3, marketing: 3, voice_biometric: 3, overseas_transfer: 3,
};
const BASELINE_MIN_VERSION: Record<string, number> = { ...PRE_RECONSENT_MIN_VERSION };
beforeEach(() => {
  Object.assign(CONSENT_MIN_POLICY_VERSION, PRE_RECONSENT_MIN_VERSION);
});
afterAll(() => {
  Object.assign(CONSENT_MIN_POLICY_VERSION, SHIPPED_MIN_VERSION);
});

function minVersionOf(type: string): string {
  // ⚠ **기준선 스냅샷을 읽는다.** 일부 테스트는 `CONSENT_MIN_POLICY_VERSION` 을 직접
  //   올려 '최소 버전이 오르면 그 유형만 다시 뜬다' 를 검사한다. 여기서 살아 있는 상수를
  //   읽으면 픽스처가 그 인상분을 따라 올라가 **시나리오가 스스로 무효가 된다.**
  return String(BASELINE_MIN_VERSION[type] ?? 3);
}

function requiredRows(
  overrides: Record<string, { agreed?: number; version?: string }> = {},
  version?: string,
) {
  return REQUIRED_CONSENT_TYPES.map((type) =>
    consentRow(
      type,
      overrides[type]?.agreed ?? 1,
      overrides[type]?.version ?? version ?? minVersionOf(type),
    ),
  );
}

/**
 * 가입 화면에서 묻는 것을 **전부** 답한 사용자의 행(필수 + 기능 동의). 기능 동의
 * (voice_biometric)는 거절해도 가입이 통과하지만, '더 물어볼 게 없는 상태' 를 만들려면
 * 답 자체는 있어야 한다 — 그 구분이 이 픽스처의 존재 이유다.
 */
function answeredRows(
  overrides: Record<string, { agreed?: number; version?: string }> = {},
  version?: string,
) {
  return [
    ...requiredRows(overrides, version),
    ...FEATURE_CONSENT_TYPES.map((type) =>
      consentRow(
        type,
        overrides[type]?.agreed ?? 1,
        overrides[type]?.version ?? version ?? minVersionOf(type),
      ),
    ),
  ];
}

describe('lib/consent — config', () => {
  it('새 민감 동의 유형(voice_biometric/overseas_transfer)이 ALLOWED 에 포함', () => {
    expect(ALLOWED_CONSENT_TYPES.has('voice_biometric')).toBe(true);
    expect(ALLOWED_CONSENT_TYPES.has('overseas_transfer')).toBe(true);
  });
  it('일반/민감 필수 목록이 분리돼 있다', () => {
    expect([...GENERAL_REQUIRED_CONSENTS]).toEqual(['terms', 'privacy', 'age14']);
    expect([...SENSITIVE_REQUIRED_CONSENTS]).toEqual(['voice_biometric', 'overseas_transfer']);
  });
  it('가입 필수는 일반 3종 + 국외 이전 = 4종이고, 음성 생체정보는 빠져 있다', () => {
    // 국외 이전은 무료 플랜의 기본 목소리 알람도 타는 경로라 거부하면 서비스가 성립하지
    // 않는다 — 계약 이행에 필요한 동의라서 필수다.
    expect([...REQUIRED_CONSENT_TYPES]).toEqual([
      ...GENERAL_REQUIRED_CONSENTS,
      'overseas_transfer',
    ]);
    // 음성 생체정보는 내 목소리를 등록할 때만 필요하다. 가입 조건으로 강제하면
    // 개인정보보호법 제22조제5항(선택 동의 거부를 이유로 한 서비스 제공 거부 금지)에 걸린다.
    expect(REQUIRED_CONSENT_TYPES).not.toContain('voice_biometric');
    expect([...FEATURE_CONSENT_TYPES]).toEqual(['voice_biometric']);
  });
  // 이 단언은 정책버전이 **실수로** 올라가는 것을 막는 가드다. 값을 바꿀 때는 반드시
  // docs/legal/*.ko.md 의 '정책 버전' 머리말과 함께 바꾸고, 왜 올렸는지 남길 것.
  // (두 앱이 privacy-policy.ko.md / terms-of-service.ko.md 의 '정책 버전: N' 을 빌드 때 읽는다 — 서버와 어긋나면 동의
  //  기록이 409 된다. 어긋남은 policy-version-matches-legal-docs.test.ts 가 잡는다.)
  // ⚠ **본문이 바뀌면 버전을 올린다 — 단, 그 버전이 이미 배포된 경우에만**(2026-08-26).
  // 번호를 태우는 이유는 앞 버전 **본문에 동의한 사람**을 보호하기 위해서다. 버전 5 는
  // 그때(8-24) prod(`main` = '4')에 없어 동의자가 0명이었으므로, 8-24 보완분은 5 본문을
  // 제자리에서 고쳤다. 5 는 2026-09-14 에 `main` 에 올라갔다 — 이후의 개정은 **반드시** 새
  // 번호(6)를 태워야 한다.
  //
  // ⚠ **최소 버전은 「그 유형의 동의 내용이 실제로 바뀔 때만」 올린다** — 문서 버전이
  // 올랐다는 이유로 올리지 말 것(docs/spec/consent.md).
  //
  // ⚠ **privacy 만 5 다**(2026-10-16 오너 결정). 버전 5 본문에 사용 기록 수집이 새로 들어간 확대 개정이라
  // 그 전(기록 3·4)에 동의한 사람은 앱에 들어오면 처리방침만 다시 동의한다. 나머지 유형은 내용이 바뀌지 않아 3 그대로다.
  it('최소 버전은 privacy 만 5 이고 나머지는 3, 사용 기록 수집도 5 를 요구한다', () => {
    // 6(2026-10-16)은 탈퇴 철회 방법·결제 기록 문구 정정, 7(2026-10-20)은 커플·가족 이용권 내용을 걷어낸 축소 개정 —
    // 둘 다 수집 범위가 그대로이거나 줄기만 해 5 로 동의한 사람은 다시 묻지 않는다.
    // 8(2026-10-26)은 확대 개정이지만 재동의는 8판 앱 게재·옛 앱 차단 뒤에 정한다 — 아직 어느 최소 버전도 올리지 않는다.
    // 9(2026-12-07)는 Vertex 삭제·미리듣기 1시간 삭제의 축소 개정 — 어느 최소 버전도 올리지 않는다.
    // 10(2026-12-30)은 로그인 없음 개정(1.5) — 로그인·탈퇴 철회 문구를 걷어냈다. 어느 최소 버전도 올리지 않는다.
    expect(CURRENT_POLICY_VERSION).toBe('10');
    // 서버 먼저 — 스토어의 앱(1.3·1.4)은 8·9 를 싣고 있어 둘 다 받는다. 9판 앱(1.4)을 minSupported 로 강제한 뒤 8 을,
    // 10판 앱(1.5)을 강제한 뒤 9 를 지운다. 7 은 8판 앱(안드로이드 39·iOS 15)을 minSupported 로 강제하며 지웠다(2026-11-30).
    expect([...ACCEPTED_POLICY_VERSIONS]).toEqual(['10', '9', '8']);
    // 8판 재동의(2026-10-27 오너 결정, 2026-11-30 냄) — terms·privacy·overseas_transfer 만 8. 나머지는 내용이 그대로다.
    expect(SHIPPED_MIN_VERSION).toEqual({
      terms: 8,
      privacy: 8,
      age14: 3,
      marketing: 3,
      voice_biometric: 3,
      overseas_transfer: 8,
    });
    expect(USAGE_EVENT_MIN_PRIVACY_VERSION).toBe(5);
  });
});

describe('lib/consent — needsConsent', () => {
  let mockDB: ReturnType<typeof createMockDB>;
  beforeEach(() => {
    mockDB = createMockDB();
    // needsConsent 가 user_consents 를 조회하므로 missing 모드로 두고 직접 결과를 push 한다.
    mockDB.setConsentMissing(true);
  });

  it('필수 동의가 모두 기록·동의·최신버전이면 false', async () => {
    mockDB.pushResult([consentRow('terms'), consentRow('privacy'), consentRow('age14')]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      false,
    );
  });

  it('한 유형이라도 미기록이면 true', async () => {
    mockDB.pushResult([consentRow('terms'), consentRow('privacy')]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      true,
    );
  });

  it('미동의(agreed=0)이면 true', async () => {
    mockDB.pushResult([consentRow('terms'), consentRow('privacy'), consentRow('age14', 0)]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      true,
    );
  });

  it('정책 버전이 그 유형의 최소 버전보다 낮으면 true', async () => {
    mockDB.pushResult([consentRow('terms'), consentRow('privacy'), consentRow('age14', 1, '0')]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      true,
    );
  });

  it('동일 유형 최신 1건만 본다 (가장 먼저 온 행이 최신)', async () => {
    // ORDER BY created_at DESC, rowid DESC → 첫 행이 최신. 최신이 동의면 통과.
    mockDB.pushResult([
      consentRow('terms', 1),
      consentRow('terms', 0), // 과거 미동의 이력 — 무시돼야 함
      consentRow('privacy'),
      consentRow('age14'),
    ]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      false,
    );
  });

  it('빈 requiredTypes 는 항상 false (쿼리 없이)', async () => {
    expect(await needsConsent(mockDB.client as never, 'pk-1', [])).toBe(false);
  });

  // 하드 게이트 범위 고정. 이게 깨지면 '음성 동의를 철회한 사용자가 앱 전체에서 잠긴다' 는
  // 회귀가 조용히 들어온다 — 가입 화면이 5종을 받는 것과 게이트가 3종만 보는 것은 별개다.
  it('민감 동의가 없어도 GENERAL 3종 기준이면 false (가입 필수 기준으로는 국외 이전이 missing)', async () => {
    const generalOnly = [consentRow('terms'), consentRow('privacy'), consentRow('age14')];
    mockDB.pushResult(generalOnly);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      false,
    );
    // 같은 기록을 가입 필수 기준으로 보면 국외 이전만 빠져 있다(생체정보는 필수가 아니다).
    mockDB.pushResult(generalOnly);
    expect(
      await missingConsentTypes(mockDB.client as never, 'pk-1', REQUIRED_CONSENT_TYPES),
    ).toEqual(['overseas_transfer']);
  });

  it('민감 동의를 철회(agreed=0)해도 GENERAL 3종 기준이면 false', async () => {
    mockDB.pushResult([
      ...requiredRows({ voice_biometric: { agreed: 0 }, overseas_transfer: { agreed: 0 } }),
    ]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      false,
    );
  });
});

// ---- 유형별 최소 정책 버전 (문서 버전이 올라도 축소 개정이면 재동의 없음) ----
describe('lib/consent — CONSENT_MIN_POLICY_VERSION', () => {
  let mockDB: ReturnType<typeof createMockDB>;
  const originalMin = { ...CONSENT_MIN_POLICY_VERSION };

  beforeEach(() => {
    mockDB = createMockDB();
    mockDB.setConsentMissing(true);
  });
  afterEach(() => {
    Object.assign(CONSENT_MIN_POLICY_VERSION, originalMin);
  });

  it('문서 버전이 4 여도 v3 기록은 그대로 유효하다 (v4 축소 개정 회귀 방지 — privacy 는 5 부터)', async () => {
    mockDB.pushResult([
      consentRow('terms', 1, '3'),
      consentRow('privacy', 1, minVersionOf('privacy')),
      consentRow('age14', 1, '3'),
    ]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      false,
    );
  });

  // 최소 버전과 현재 문서 버전 **사이**의 기록은 유효하다. 예전엔 '9' 처럼 현재 문서 버전보다
  // 큰 값도 유효하다고 단언했는데, 그건 우리가 발급한 적 없는 값이라 이후 재동의를 영구히
  // 무력화한다 — 그 동작은 아래 '저장된 미래 버전' 블록이 무효로 고정한다.
  it('기록 버전이 최소 버전보다 높아도(현재 문서 버전 이하면) 유효하다', async () => {
    mockDB.pushResult([
      consentRow('terms', 1, CURRENT_POLICY_VERSION),
      consentRow('privacy', 1, CURRENT_POLICY_VERSION),
      consentRow('age14', 1, CURRENT_POLICY_VERSION),
    ]);
    expect(await needsConsent(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS)).toBe(
      false,
    );
  });

  it('한 유형의 최소 버전만 올리면 그 유형만 missing 이 된다', async () => {
    CONSENT_MIN_POLICY_VERSION.privacy = Number(minVersionOf('privacy')) + 1;
    mockDB.pushResult([
      consentRow('terms', 1, '3'),
      consentRow('privacy', 1, minVersionOf('privacy')),
      consentRow('age14', 1, '3'),
    ]);
    expect(
      await missingConsentTypes(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS),
    ).toEqual(['privacy']);
  });

  it.each([
    ['', '빈 값'],
    ['x', '숫자 아님'],
    ['v3', '접두사'],
    ['3.1', '소수점'],
  ])("정책 버전 '%s'(%s)은 파싱 불가 → 0 으로 보고 재동의를 요구한다", async (version) => {
    mockDB.pushResult([
      consentRow('terms', 1, version),
      consentRow('privacy', 1, minVersionOf('privacy')),
      consentRow('age14', 1, '3'),
    ]);
    expect(
      await missingConsentTypes(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS),
    ).toEqual(['terms']);
  });

  it('복수형은 미충족 전부를, 단수형은 그 첫 원소를 돌려준다', async () => {
    mockDB.pushResult([consentRow('privacy', 1, minVersionOf('privacy'))]);
    expect(
      await missingConsentTypes(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS),
    ).toEqual(['terms', 'age14']);
    mockDB.pushResult([consentRow('privacy', 1, minVersionOf('privacy'))]);
    expect(
      await missingConsentType(mockDB.client as never, 'pk-1', GENERAL_REQUIRED_CONSENTS),
    ).toBe('terms');
  });
});

// ---- consentMiddleware (라우트 게이트) ----
import { consentMiddleware } from '../src/middleware/consent';

function buildApp() {
  const app = new Hono<AppEnv>();
  // authMiddleware 대체: userIdPK 를 심는다.
  app.use('*', async (c, next) => {
    c.set('userId', 'user-1');
    c.set('userIdPK', 'pk-1');
    await next();
  });
  app.use('*', consentMiddleware);
  app.get('/api/alarm', (c) => c.json({ ok: 'data-route' }));
  app.post('/api/voice/clone', (c) => c.json({ ok: 'clone' }));
  app.get('/api/user/consents/status', (c) => c.json({ ok: 'status' }));
  app.post('/api/user/consents', (c) => c.json({ ok: 'record' }));
  app.delete('/api/user/me/deletion', (c) => c.json({ ok: 'cancel-deletion' }));
  app.get('/api/app/version', (c) => c.json({ ok: 'version' }));
  app.get('/api/holiday', (c) => c.json({ ok: 'holiday' }));
  app.post('/api/events', (c) => c.json({ ok: 'events' }));
  app.get('/api/events', (c) => c.json({ ok: 'events-get' }));
  return app;
}

function call(method: string, path: string) {
  return buildApp().request(new Request(`http://localhost${path}`, { method }), undefined, ENV);
}

describe('consentMiddleware — 데이터 라우트 게이트 (B4)', () => {
  beforeEach(() => {
    mockConsentRows = [];
  });

  it('필수 동의 없으면 데이터 라우트 403 CONSENT_REQUIRED', async () => {
    mockConsentRows = [];
    const res = await call('GET', '/api/alarm');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error_code: string }).error_code).toBe('CONSENT_REQUIRED');
  });

  it('일반 필수 3종만 기록해도 데이터 라우트 통과 (게이트는 민감 동의를 보지 않는다)', async () => {
    mockConsentRows = [consentRow('terms'), consentRow('privacy'), consentRow('age14')];
    const res = await call('GET', '/api/alarm');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: string }).ok).toBe('data-route');
  });

  // 사용 기록 업로드는 게이트를 지나 라우트가 직접 동의를 본다(2026-10-16, 코덱스). 403 을 주면 앱이 배치를 들고
  // 있다가 재동의 뒤 다시 보내 고지 전 기록이 저장된다. 면제는 POST 하나뿐이다.
  it('동의가 모자라도 POST /events 는 게이트를 지난다 — 다른 메서드는 막힌다', async () => {
    mockConsentRows = [
      consentRow('terms', 1, '3'),
      consentRow('privacy', 1, '3'),
      consentRow('age14', 1, '3'),
    ];
    expect((await call('POST', '/api/events')).status).toBe(200);
    expect((await call('GET', '/api/events')).status).toBe(403);
    expect((await call('GET', '/api/alarm')).status).toBe(403);
  });

  // 가입 시 5종을 다 받더라도, 설정에서 음성 동의를 철회한 사용자는 그 기능만 막혀야 한다.
  // 여기서 403 이 나면 앱 전체가 잠기는 회귀다.
  it('민감 동의를 철회해도 데이터 라우트는 통과한다', async () => {
    mockConsentRows = [
      consentRow('terms'),
      consentRow('privacy'),
      consentRow('age14'),
      consentRow('voice_biometric', 0),
      consentRow('overseas_transfer', 0),
    ];
    const res = await call('GET', '/api/alarm');
    expect(res.status).toBe(200);
  });

  it.each([
    ['GET', '/api/user/consents/status'],
    ['POST', '/api/user/consents'],
    ['DELETE', '/api/user/me/deletion'],
    ['GET', '/api/app/version'],
    ['GET', '/api/holiday'],
  ])('면제 경로 %s %s 는 동의 없이도 통과', async (method, path) => {
    mockConsentRows = [];
    const res = await call(method, path);
    expect(res.status).toBe(200);
  });
});

// ---- GET /user/consents/status — 클라이언트 계약 ----
import userRoutes from '../src/routes/user';

interface StatusBody {
  needs_consent: boolean;
  needs_collection: boolean;
  required: string[];
  missing: string[];
  collect: string[];
  sensitive_missing: string[];
  optional: string[];
  prechecked: string[];
  has_prior_consent: boolean;
  policy_version: string;
}

function buildUserApp() {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('userId', 'user-1');
    c.set('userIdPK', 'pk-1');
    c.set('userLoginId', 'user-1');
    await next();
  });
  app.route('/user', userRoutes);
  return app;
}

async function consentStatus(): Promise<StatusBody> {
  const res = await buildUserApp().request(
    new Request('http://localhost/user/consents/status'),
    undefined,
    ENV,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as StatusBody;
}

/**
 * [documentVersion] 은 **클라가 실제로 띄운 법무 문서의 버전**이다(APK 에 실린 원문에서
 * 읽는다). 서버가 게시 중인 버전과 다르면 기록을 거부한다 — 저장되는 값은 여전히 서버
 * 상수이고, 이 필드는 '같은 문서를 보고 있는가' 를 확인하는 용도다.
 */
function postConsents(consents: unknown[], documentVersion: unknown = CURRENT_POLICY_VERSION) {
  const body: Record<string, unknown> = { consents };
  if (documentVersion !== undefined) body.document_version = documentVersion;
  return buildUserApp().request(
    new Request('http://localhost/user/consents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    undefined,
    ENV,
  );
}

// ---- POST /user/consents — 정책 버전은 서버가 정한다 (클라 값 위조 방지) ----
describe('POST /user/consents — 저장되는 정책 버전', () => {
  beforeEach(() => {
    mockConsentRows = [];
    mockConsentInserts = [];
  });

  it("클라가 version:'999' 를 보내도 저장은 현재 문서 버전으로 한다", async () => {
    const res = await postConsents([{ type: 'terms', agreed: true, version: '999' }]);
    expect(res.status).toBe(200);
    expect(mockConsentInserts).toEqual([
      { type: 'terms', version: CURRENT_POLICY_VERSION, agreed: 1 },
    ]);
  });

  it("클라가 아주 낮은 version:'1' 을 보내도 저장은 현재 문서 버전으로 한다", async () => {
    const res = await postConsents([{ type: 'privacy', agreed: true, version: '1' }]);
    expect(res.status).toBe(200);
    expect(mockConsentInserts).toEqual([
      { type: 'privacy', version: CURRENT_POLICY_VERSION, agreed: 1 },
    ]);
  });

  it('받는 문서 버전은 10·9·8 이다 — 7·6·5·4·11·999 는 409, 받은 값은 보낸 그대로 기록한다', async () => {
    // 7 은 2026-11-30 에 지웠다 — 8 을 실은 두 앱(안드로이드 39·iOS 15)을 minSupported 로 강제한 회차다.
    expect((await postConsents([{ type: 'terms', agreed: true }], '8')).status).toBe(200);
    expect((await postConsents([{ type: 'terms', agreed: true }], '9')).status).toBe(200);
    expect((await postConsents([{ type: 'terms', agreed: true }], '10')).status).toBe(200);
    for (const v of ['7', '6', '5', '4', '11', '999']) {
      const res = await postConsents([{ type: 'terms', agreed: true }], v);
      expect(res.status, v).toBe(409);
      expect(((await res.json()) as { error_code: string }).error_code).toBe(
        'POLICY_VERSION_MISMATCH',
      );
    }
    expect(mockConsentInserts.map((r) => r.version)).toEqual(['8', '9', '10']);
  });

  it('version 필드는 호환을 위해 받기만 하고 무시한다 — 400 으로 깨지 않는다', async () => {
    const res = await postConsents([
      { type: 'terms', agreed: true, version: 'v-nonsense' },
      { type: 'marketing', agreed: false },
    ]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, recorded: 2 });
    expect(mockConsentInserts.map((r) => r.version)).toEqual([
      CURRENT_POLICY_VERSION,
      CURRENT_POLICY_VERSION,
    ]);
  });
});

describe('GET /user/consents/status — collect / sensitive_missing', () => {
  const originalMin = { ...CONSENT_MIN_POLICY_VERSION };
  beforeEach(() => {
    mockConsentRows = [];
  });
  afterEach(() => {
    Object.assign(CONSENT_MIN_POLICY_VERSION, originalMin);
  });

  it('v3 로 다 답해 뒀으면 재동의도 재수집도 없다', async () => {
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(false);
    expect(body.needs_collection).toBe(false);
    expect(body.missing).toEqual([]);
    expect(body.collect).toEqual([]);
    expect(body.policy_version).toBe(CURRENT_POLICY_VERSION);
  });

  it('마케팅을 켜 둔 사용자는 collect 에 marketing 이 없다 (덮어쓰기로 인한 소실 방지)', async () => {
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    expect((await consentStatus()).collect).not.toContain('marketing');
  });

  // ⚠ 규칙 본체: **한 번 받은 동의는 다시 묻지 않는다**(docs/spec/consent.md).
  // 앱을 처음 쓸 때 받았든 첫 목소리를 등록할 때 받았든 한 번이면 끝이고, 두 번째·세 번째
  // 목소리를 등록할 때도 묻지 않는다 — 그걸 보장하는 필드가 `sensitive_missing` 이다.
  it('음성 생체정보에 한 번 동의하면 sensitive_missing 이 비어 두 번째 등록에서 안 묻는다', async () => {
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    const body = await consentStatus();
    expect(body.sensitive_missing).toEqual([]);
    expect(body.collect).toEqual([]);
    expect(body.needs_collection).toBe(false);

    // 가입 때 거절해 첫 등록에서 받은 경우도 같다 — 기록이 있으면 그 뒤로는 안 묻는다.
    mockConsentRows = [
      ...answeredRows({ voice_biometric: { agreed: 0 } }),
      consentRow('marketing', 1, '3'),
    ];
    expect((await consentStatus()).sensitive_missing).toEqual(['voice_biometric']);
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    expect((await consentStatus()).sensitive_missing).toEqual([]);
  });

  // ⚠ 문서 버전이 올라가는 것만으로는 아무도 다시 묻지 않는다. 재동의 레버는
  // CONSENT_MIN_POLICY_VERSION 하나이고, 그 유형의 동의 내용이 실제로 바뀔 때만 올린다.
  it('문서 버전이 올라가도 최소 버전을 안 올리면 다시 묻지 않는다', async () => {
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    expect((await consentStatus()).collect).toEqual([]);
    // 최소 버전을 올린 유형만 다시 담긴다(기준선보다 위로 올려야 뜻이 산다).
    CONSENT_MIN_POLICY_VERSION.privacy = Number(minVersionOf('privacy')) + 1;
    expect((await consentStatus()).collect).toEqual(['privacy']);
  });

  // ⚠ 2026-10-16 재동의: 처리방침을 5 미만(3·4)으로 동의한 사람(2026-09-14 전 가입)은 **처리방침 하나만** 다시 받는다.
  //   다른 동의(생체정보·국외 이전·마케팅 동의)는 그대로 남고 화면에도 뜨지 않는다.
  it('처리방침 기록이 3 이면 처리방침만 다시 받는다 — 나머지 동의는 그대로', async () => {
    mockConsentRows = [
      ...answeredRows({ privacy: { version: '3' } }, '3'),
      consentRow('marketing', 1, '3'),
    ];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(true);
    expect(body.missing).toEqual(['privacy']);
    expect(body.collect).toEqual(['privacy']);
    expect(body.prechecked).toEqual([]);
    expect(body.sensitive_missing).toEqual([]);
    expect(body.has_prior_consent).toBe(true);
  });

  it('처리방침 재동의 때 마케팅을 거절했던 사람에게만 마케팅이 선택으로 한 번 붙는다', async () => {
    mockConsentRows = [
      ...answeredRows({ privacy: { version: '3' } }, '3'),
      consentRow('marketing', 0, '3'),
    ];
    const body = await consentStatus();
    expect(body.missing).toEqual(['privacy']);
    expect(body.collect).toEqual(['privacy', 'marketing']);
  });

  it('처리방침을 5 이상으로 동의한 사람은 다시 묻지 않는다', async () => {
    for (const version of ['5', CURRENT_POLICY_VERSION]) {
      mockConsentRows = [
        ...answeredRows({ privacy: { version } }, '3'),
        consentRow('marketing', 1, '3'),
      ];
      const body = await consentStatus();
      expect(body.needs_consent).toBe(false);
      expect(body.collect).toEqual([]);
    }
  });

  it('마케팅 거절 기록도 유효한 응답이라 다시 묻지 않는다', async () => {
    mockConsentRows = [...answeredRows(), consentRow('marketing', 0, '3')];
    expect((await consentStatus()).collect).toEqual([]);
  });

  it('마케팅을 한 번도 안 물었으면 collect 에만 들어가고 needs_consent 는 false', async () => {
    mockConsentRows = answeredRows();
    const body = await consentStatus();
    expect(body.needs_consent).toBe(false);
    expect(body.missing).toEqual([]);
    expect(body.collect).toEqual(['marketing']);
  });

  it('동의 기록이 없으면 필수 4종 + 선택 2종(생체정보·마케팅)을 모두 받는다', async () => {
    const body = await consentStatus();
    expect(body.needs_consent).toBe(true);
    expect(body.missing).toEqual([...REQUIRED_CONSENT_TYPES]);
    expect(body.collect).toEqual([...REQUIRED_CONSENT_TYPES, 'voice_biometric', 'marketing']);
    // 화면이 무엇을 '선택' 으로 그릴지는 서버가 정한다.
    expect(body.optional).toEqual(['voice_biometric', 'marketing']);
  });

  it('한 유형의 최소 버전만 올리면 그 유형만 missing/collect 에 뜬다', async () => {
    CONSENT_MIN_POLICY_VERSION.privacy = Number(minVersionOf('privacy')) + 1;
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(true);
    expect(body.missing).toEqual(['privacy']);
    expect(body.collect).toEqual(['privacy']);
  });

  it('민감 필수(국외 이전)의 최소 버전만 올려도 그 유형만 missing/collect 에 뜬다', async () => {
    CONSENT_MIN_POLICY_VERSION.overseas_transfer = 4;
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(true);
    expect(body.missing).toEqual(['overseas_transfer']);
    expect(body.collect).toEqual(['overseas_transfer']);
  });

  // 기능 동의는 화면에 다시 뜨지만 게이트는 올리지 않는다 — 이게 깨지면 목소리를 등록하지
  // 않는 사용자가 생체정보 동의를 안 했다는 이유로 앱에서 잠긴다.
  it('생체정보의 최소 버전만 올리면 collect 에만 들어가고 needs_consent 는 false', async () => {
    CONSENT_MIN_POLICY_VERSION.voice_biometric = 4;
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(false);
    expect(body.missing).toEqual([]);
    expect(body.needs_collection).toBe(true);
    expect(body.collect).toEqual(['voice_biometric']);
  });

  // 가입 화면에서 생체정보를 '거절' 한 사람의 상태. 다시 묻지 않되(collect 없음),
  // 목소리 등록 화면이 인라인으로 받을 수 있게 sensitive_missing 에는 남아야 한다.
  it('생체정보를 거절하면 재수집은 없고 sensitive_missing 에만 남는다', async () => {
    mockConsentRows = [
      ...answeredRows({ voice_biometric: { agreed: 0 } }),
      consentRow('marketing', 1, '3'),
    ];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(false);
    expect(body.needs_collection).toBe(false);
    expect(body.collect).toEqual([]);
    expect(body.sensitive_missing).toEqual(['voice_biometric']);
  });

  it('정책 버전이 이상한 기록은 재동의 대상이 된다', async () => {
    mockConsentRows = [
      ...answeredRows({ terms: { version: '' } }),
      consentRow('marketing', 1, 'nope'),
    ];
    const body = await consentStatus();
    expect(body.missing).toEqual(['terms']);
    expect(body.collect).toEqual(['terms', 'marketing']);
  });

  // 국외 이전은 가입 필수라 게이트 신호를 올린다. sensitive_missing 은 음성 라우트가
  // 따로 보는 목록으로 그대로 남아, 같은 상태를 두 관점에서 보여준다.
  it('국외 이전이 빠지면 sensitive_missing 에 뜨고 needs_consent 도 true 다', async () => {
    mockConsentRows = [
      ...answeredRows({ overseas_transfer: { agreed: 0 } }),
      consentRow('marketing', 1, '3'),
    ];
    const body = await consentStatus();
    expect(body.sensitive_missing).toEqual(['overseas_transfer']);
    // 국외 이전은 가입 필수라 빠지면 게이트도 화면도 올라간다.
    expect(body.needs_consent).toBe(true);
    expect(body.missing).toEqual(['overseas_transfer']);
    expect(body.collect).toEqual(['overseas_transfer']);
    expect(body.needs_collection).toBe(true);
  });

  it('민감 동의를 철회(agreed=0)하면 sensitive_missing 에 다시 뜬다', async () => {
    mockConsentRows = [
      ...answeredRows({ voice_biometric: { agreed: 0 } }),
      consentRow('marketing', 1, '3'),
    ];
    expect((await consentStatus()).sensitive_missing).toEqual(['voice_biometric']);
  });

  // needs_consent(게이트) 와 needs_collection(화면 노출) 의 의미 분리 — 선택 동의만
  // 다시 받아야 하는 개정에서 화면이 안 뜨던 회귀를 막는다.
  it('marketing 최소 버전만 올리면 needs_consent=false 인데 needs_collection=true 다', async () => {
    CONSENT_MIN_POLICY_VERSION.marketing = 4;
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    const body = await consentStatus();
    expect(body.needs_consent).toBe(false); // 필수는 다 충족 — 앱을 잠그면 안 된다
    expect(body.missing).toEqual([]);
    expect(body.needs_collection).toBe(true); // 그래도 화면은 한 번 띄워야 한다
    expect(body.collect).toEqual(['marketing']);
  });

  it('필수가 빠져 있으면 needs_consent 와 needs_collection 이 모두 true', async () => {
    const body = await consentStatus();
    expect(body.needs_consent).toBe(true);
    expect(body.needs_collection).toBe(true);
    expect(body.collect).toEqual([...REQUIRED_CONSENT_TYPES, 'voice_biometric', 'marketing']);
  });

  it('민감 동의가 모두 유효하면 sensitive_missing 은 빈 배열', async () => {
    mockConsentRows = [...answeredRows(), consentRow('marketing', 1, '3')];
    expect((await consentStatus()).sensitive_missing).toEqual([]);
  });
});

// 서버가 버전을 고정하기 전에는 클라가 보낸 값을 그대로 저장했다. 그래서 위조·버그로 들어온
// '999' 같은 행이 이미 남아 있을 수 있는데, 유효성 판정이 '최소 버전 이상' 한쪽만 보기 때문에
// 그 행 하나가 이후 모든 재동의를 영구히 무력화한다. 쓰기 고정만으로는 과거 행이 안 닫힌다.
describe('저장된 미래 버전 기록은 읽을 때 무효로 떨어뜨린다', () => {
  it('현재 문서 버전보다 큰 기록은 답한 적 없는 것으로 본다', async () => {
    const db = createClient({ url: ':memory:' });
    await runMigrations(db);
    await db.execute({
      sql: `INSERT INTO users (id, google_id, email) VALUES (?, ?, ?)`,
      args: ['u-future', 'g-future', 'future@example.com'],
    });
    for (const type of ['terms', 'privacy', 'age14', 'overseas_transfer']) {
      await db.execute({
        sql: `INSERT INTO user_consents (id, user_id, consent_type, policy_version, agreed)
              VALUES (?, ?, ?, '999', 1)`,
        args: [`c-${type}`, 'u-future', type],
      });
    }

    const latest = await loadLatestConsents(db, 'u-future');
    // 999 는 우리가 발급한 적 없는 값이라 0(미응답)으로 떨어진다.
    expect(latest.get('terms')?.version).toBe(0);
    expect(consentAnswerIsCurrent(latest, 'terms')).toBe(false);
    // 그래서 필수 동의가 다시 '누락'으로 잡혀 재동의를 받게 된다.
    expect(missingConsentTypesFrom(latest, REQUIRED_CONSENT_TYPES)).toEqual(
      expect.arrayContaining(['terms', 'privacy', 'age14']),
    );
  });

  it('정상 버전 기록은 그대로 유효하다', async () => {
    const db = createClient({ url: ':memory:' });
    await runMigrations(db);
    await db.execute({
      sql: `INSERT INTO users (id, google_id, email) VALUES (?, ?, ?)`,
      args: ['u-ok', 'g-ok', 'ok@example.com'],
    });
    await db.execute({
      sql: `INSERT INTO user_consents (id, user_id, consent_type, policy_version, agreed)
            VALUES ('c-ok', 'u-ok', 'terms', ?, 1)`,
      args: [CURRENT_POLICY_VERSION],
    });
    const latest = await loadLatestConsents(db, 'u-ok');
    expect(consentAnswerIsCurrent(latest, 'terms')).toBe(true);
  });
});

describe('사용 기록의 동의 시작 시각', () => {
  it('같은 밀리초의 철회·재동의도 삽입 순서로 읽고 철회 전 기간을 합치지 않는다', async () => {
    const db = createClient({ url: ':memory:' });
    try {
      await runMigrations(db);
      await db.execute(`INSERT INTO users (id, google_id, email) VALUES ('u-time', 'g-time', 'time@example.com')`);
      await db.execute(`INSERT INTO user_consents (id, user_id, consent_type, policy_version, agreed, created_at)
        VALUES ('t', 'u-time', 'terms', '3', 1, '2000-01-01 00:00:00.000'),
               ('a', 'u-time', 'age14', '3', 1, '2000-01-01 00:00:00.000'),
               ('p1', 'u-time', 'privacy', '5', 1, '2026-09-01 00:00:00.000'),
               ('p2', 'u-time', 'privacy', '6', 0, '2026-09-06 21:00:00.500'),
               ('p3', 'u-time', 'privacy', '6', 1, '2026-09-06 21:00:00.500')`);
      const latest = await loadLatestConsents(db, 'u-time');
      expect(latest.get('privacy')?.agreed).toBe(true);
      expect(usageEventConsentSince(latest)).toBe(Date.parse('2026-09-06T21:00:00.500Z'));
    } finally {
      db.close();
    }
  });
});

describe('사용 기록 2판 세부 칸의 고지 경계(usage-events §7.5)', () => {
  it('7판 동의자는 2판 세부 칸을 받지 않고, 8판 동의자는 그 동의 시각부터 받는다', async () => {
    // 8판(2026-10-26)이 §7.5 고지를 처리방침 1.2 에 실었다. 7판 본문은 그 칸을 말하지 않으므로 소급하지 않는다.
    expect(USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION).toBe(8);
    expect(Number(CURRENT_POLICY_VERSION)).toBeGreaterThanOrEqual(USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION);
    const db = createClient({ url: ':memory:' });
    try {
      await runMigrations(db);
      await db.execute(`INSERT INTO users (id, google_id, email) VALUES ('u-d', 'g-d', 'd@example.com')`);
      await db.execute(`INSERT INTO user_consents (id, user_id, consent_type, policy_version, agreed, created_at)
        VALUES ('t', 'u-d', 'terms', '7', 1, '2026-10-20 00:00:00.000'),
               ('a', 'u-d', 'age14', '7', 1, '2026-10-20 00:00:00.000'),
               ('p', 'u-d', 'privacy', '7', 1, '2026-10-20 00:00:00.000')`);
      const before = await loadLatestConsents(db, 'u-d');
      expect(usageEventConsentSince(before)).not.toBeNull();
      expect(usageEventDetailConsentSince(before)).toBeNull();

      await db.execute(`INSERT INTO user_consents (id, user_id, consent_type, policy_version, agreed, created_at)
        VALUES ('p8', 'u-d', 'privacy', '8', 1, '2026-10-27 00:00:00.000')`);
      const after = await loadLatestConsents(db, 'u-d');
      expect(usageEventDetailConsentSince(after)).toBe(Date.parse('2026-10-27T00:00:00.000Z'));
    } finally {
      db.close();
    }
  });
});

// 읽는 쪽 정규화는 '그때그때의' CURRENT_POLICY_VERSION 과 비교하므로, 정책이 나중에 그 버전까지
// 올라가면 미리 찍혀 있던 행이 **다시 유효해진다.** 마이그레이션 #91 이 그 전에 값을 지운다.
describe('#91 — 미래 버전으로 저장된 동의 기록은 영구 격리된다', () => {
  it('현재 문서 버전을 넘는 기록은 버전이 0 으로 지워진다', async () => {
    const db = createClient({ url: ':memory:' });
    await runMigrations(db);
    await db.execute({
      sql: `INSERT INTO users (id, google_id, email) VALUES (?, ?, ?)`,
      args: ['u-q', 'g-q', 'q@example.com'],
    });
    // 마이그레이션이 이미 돈 뒤라 직접 넣고 같은 UPDATE 를 재실행해 효과를 확인한다.
    await db.execute({
      sql: `INSERT INTO user_consents (id, user_id, consent_type, policy_version, agreed)
            VALUES ('c-q1', 'u-q', 'terms', '999', 1),
                   ('c-q2', 'u-q', 'privacy', '4', 1),
                   ('c-q3', 'u-q', 'age14', 'v-nonsense', 1)`,
      args: [],
    });
    await db.execute(
      `UPDATE user_consents SET policy_version = '0'
        WHERE policy_version GLOB '[0-9]*' AND CAST(policy_version AS INTEGER) > 4`,
    );
    const rows = await db.execute({
      sql: `SELECT consent_type, policy_version FROM user_consents WHERE user_id = ? ORDER BY id`,
      args: ['u-q'],
    });
    const byType = new Map(
      rows.rows.map((r) => [String(r.consent_type), String(r.policy_version)]),
    );
    // 위조된 미래 버전만 지워진다.
    expect(byType.get('terms')).toBe('0');
    // 정상 버전과 숫자가 아닌 값(이미 0 으로 읽힌다)은 건드리지 않는다.
    expect(byType.get('privacy')).toBe('4');
    expect(byType.get('age14')).toBe('v-nonsense');
  });
});

// ---- 8판 재동의(2026-10-27 오너 결정, 2026-11-30 냄) — 지금 값으로 본다 ----
describe('lib/consent — 8판 재동의', () => {
  let mockDB: ReturnType<typeof createMockDB>;
  beforeEach(() => {
    Object.assign(CONSENT_MIN_POLICY_VERSION, SHIPPED_MIN_VERSION);
    mockDB = createMockDB();
    mockDB.setConsentMissing(true);
  });

  it('7판까지 동의한 사람은 이용약관·처리방침·국외 이전만 다시 받는다 — 만 14세·생체정보·마케팅은 그대로', async () => {
    mockDB.pushResult([
      consentRow('terms', 1, '7'),
      consentRow('privacy', 1, '7'),
      consentRow('age14', 1, '3'),
      consentRow('overseas_transfer', 1, '5'),
      consentRow('voice_biometric', 1, '3'),
      consentRow('marketing', 1, '3'),
    ]);
    expect(
      await missingConsentTypes(mockDB.client as never, 'pk-1', [
        ...REQUIRED_CONSENT_TYPES,
        'voice_biometric',
        'marketing',
      ]),
    ).toEqual(['terms', 'privacy', 'overseas_transfer']);
  });

  it('8판으로 동의한 사람은 다시 묻지 않는다', async () => {
    mockDB.pushResult([
      consentRow('terms', 1, '8'),
      consentRow('privacy', 1, '8'),
      consentRow('age14', 1, '3'),
      consentRow('overseas_transfer', 1, '8'),
    ]);
    expect(
      await missingConsentTypes(mockDB.client as never, 'pk-1', REQUIRED_CONSENT_TYPES),
    ).toEqual([]);
  });
});
