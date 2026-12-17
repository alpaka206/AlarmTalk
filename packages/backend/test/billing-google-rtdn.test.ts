import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv } from '../src/types';
import { createMockDB } from './helpers';

const mockDB = createMockDB();
vi.mock('../src/lib/play-subscriptions', async (original) => ({
  ...(await original<typeof import('../src/lib/play-subscriptions')>()),
  googlePaymentAnchor: vi.fn().mockResolvedValue(new Date('2026-09-01T00:00:00.000Z')),
}));

vi.mock('../src/lib/db', () => ({
  getDB: () => mockDB.client,
}));

// Play 검증은 글로벌 fetch 로만 스텁한다 — OAuth(JWT 서명)는 실 키가 필요하므로 모듈 목.
vi.mock('../src/lib/google-oauth', () => ({
  parseServiceAccountJson: (raw?: string) => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { client_email?: string; private_key?: string };
      return parsed.client_email && parsed.private_key ? parsed : null;
    } catch {
      return null;
    }
  },
  getGoogleAccessToken: vi.fn().mockResolvedValue('play-access-token'),
}));

import billingGoogleRtdn, {
  parseDeveloperNotification,
  decideSubscriptionAction,
} from '../src/routes/billing-google-rtdn';
import { selectAuthoritativeLineItem } from '../src/lib/play-subscriptions';

function pubsubEnvelope(notification: unknown): { message: { data: string } } {
  const json = JSON.stringify(notification);
  const b64 = Buffer.from(json, 'utf-8').toString('base64');
  return { message: { data: b64 } };
}

describe('billing google RTDN', () => {
  describe('parseDeveloperNotification', () => {
    it('Pub/Sub 엔벨로프의 base64 data 를 DeveloperNotification 으로 디코드한다', () => {
      const env = pubsubEnvelope({
        version: '1.0',
        packageName: 'com.alarmtalk.app',
        subscriptionNotification: {
          notificationType: 2,
          purchaseToken: 'tok_123',
          subscriptionId: 'personal_monthly',
        },
      });
      const parsed = parseDeveloperNotification(env);
      expect(parsed?.packageName).toBe('com.alarmtalk.app');
      expect(parsed?.subscriptionNotification?.purchaseToken).toBe('tok_123');
      expect(parsed?.subscriptionNotification?.subscriptionId).toBe('personal_monthly');
    });

    it('UTF-8(한글) 페이로드도 깨지지 않는다', () => {
      const parsed = parseDeveloperNotification(pubsubEnvelope({ packageName: '한글앱' }));
      expect(parsed?.packageName).toBe('한글앱');
    });

    it('testNotification 도 파싱된다', () => {
      const parsed = parseDeveloperNotification(
        pubsubEnvelope({ testNotification: { version: '1.0' } }),
      );
      expect(parsed?.testNotification).toBeDefined();
    });

    it('data 가 없거나 형식이 잘못되면 null', () => {
      expect(parseDeveloperNotification(null)).toBeNull();
      expect(parseDeveloperNotification({})).toBeNull();
      expect(parseDeveloperNotification({ message: {} })).toBeNull();
      expect(parseDeveloperNotification({ message: { data: 'not-base64-json!' } })).toBeNull();
    });
  });

  describe('decideSubscriptionAction', () => {
    const now = 1_000_000_000_000;
    const future = now + 86_400_000;
    const past = now - 86_400_000;

    it('ACTIVE + 만료 미래 → entitle', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_ACTIVE', future, now)).toBe('entitle');
    });

    it('GRACE_PERIOD + 만료 미래 → entitle', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_IN_GRACE_PERIOD', future, now)).toBe(
        'entitle',
      );
    });

    it('CANCELED + 만료 미래 → cancel_at_period_end (기간까지 유지)', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_CANCELED', future, now)).toBe(
        'cancel_at_period_end',
      );
    });

    it('CANCELED + 만료 지남 → deactivate', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_CANCELED', past, now)).toBe('deactivate');
    });

    it('EXPIRED(만료 또는 REVOKED 알림 후 조회 상태) → deactivate', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_EXPIRED', past, now)).toBe('deactivate');
    });

    it('ON_HOLD / PAUSED → deactivate', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_ON_HOLD', future, now)).toBe(
        'deactivate',
      );
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_PAUSED', future, now)).toBe('deactivate');
    });

    it('ACTIVE 라도 만료가 지났으면 deactivate (방어적)', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_ACTIVE', past, now)).toBe('deactivate');
    });

    it('만료시각이 NaN 이면 deactivate', () => {
      expect(decideSubscriptionAction('SUBSCRIPTION_STATE_ACTIVE', NaN, now)).toBe('deactivate');
    });
  });

  // 위조 RTDN 등급상승 방어: 등급 결정용 productId 는 알림 본문(위조 가능)이 아니라
  // 재조회한 lineItems(권위)에서 와야 한다.
  describe('selectAuthoritativeLineItem (위조 productId 등급상승 차단)', () => {
    it('위조된 상위 productId 알림이 와도 실제 구독 lineItem(저가) 을 고른다', () => {
      const lineItems = [{ productId: 'personal_monthly', expiryTime: '2999-01-01T00:00:00Z' }];
      // 공격자가 family_monthly 로 위조해도 → 실제 personal lineItem 이 선택됨
      const picked = selectAuthoritativeLineItem(lineItems, 'family_monthly');
      expect(picked?.productId).toBe('personal_monthly');
    });

    it('알림 productId 가 실제 lineItem 과 일치하면 그 항목을 고른다', () => {
      const lineItems = [{ productId: 'personal_monthly' }, { productId: 'family_monthly' }];
      expect(selectAuthoritativeLineItem(lineItems, 'family_monthly')?.productId).toBe(
        'family_monthly',
      );
    });

    it('lineItems 가 없으면 undefined (등급 부여 불가)', () => {
      expect(selectAuthoritativeLineItem(undefined, 'family_monthly')).toBeUndefined();
      expect(selectAuthoritativeLineItem([], 'family_monthly')).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // 라우트 통합: 스테일 토큰 게이트 + 구독 단위 스코프 (C3)
  //
  // 재가입/플랜변경 직후 옛 purchaseToken 의 늦은 EXPIRED 알림이 사용자 전체 구독에
  // 작용하면 방금 결제한 신규 구독까지 취소된다 — 토큰에 매핑된 구독이 활성일 때만
  // 그 구독 한 건에 작용해야 한다.
  // -------------------------------------------------------------------------
  describe('POST /rtdn — 스테일 토큰 게이트 + 구독 단위 스코프', () => {
    const RTDN_ENV = {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
        client_email: 'svc@play.test',
        private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n',
      }),
      ANDROID_PACKAGE_NAME: 'com.alarmtalk.app',
      GOOGLE_RTDN_VERIFICATION_TOKEN: 'rtdn-secret',
    };
    const FUTURE = '2999-01-01T00:00:00.000Z';
    const PAST = '2020-01-01T00:00:00.000Z';

    function buildApp() {
      const app = new Hono<AppEnv>();
      app.route('/billing/google', billingGoogleRtdn);
      return app;
    }

    function rtdnRequest(notificationType: number) {
      return new Request('http://localhost/billing/google/rtdn?token=rtdn-secret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          pubsubEnvelope({
            packageName: 'com.alarmtalk.app',
            subscriptionNotification: {
              notificationType,
              purchaseToken: 'play-token-old',
              subscriptionId: 'personal_monthly',
            },
          }),
        ),
      });
    }

    function stubPlayLookup(state: string, expiryTime: string) {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionState: state,
            lineItems: [{ productId: 'personal_monthly', expiryTime }],
          }),
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    }

    function findCall(sqlFragment: string) {
      return mockDB.calls.find((c) => c.sql.includes(sqlFragment));
    }

    const TXN_ROW = { user_id: 'user-pk-1', subscription_id: 'sub-old' };
    const ACTIVE_MAPPED_ROW = { plan_id: 'plan-1', plan_type: 'personal' };

    beforeEach(() => {
      mockDB.reset();
      mockDB.pushResultFor('SELECT DISTINCT s.id FROM subscriptions s', []);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // ⚠ **전환(업/다운그레이드)은 새 purchaseToken 으로 온다.** 그 토큰은 클라 confirm
    // 전까지 store_transactions 에 없으므로, 예전에는 `unmapped_token` 으로 통째로
    // 버려졌다 — 전환 반영이 클라 confirm 하나에만 매달렸다(2026-08-11 확인).
    // 이제 권위 응답의 `linkedPurchaseToken` 으로 옛 구독의 주인을 찾아 잇는다.
    /** 계정 바인딩 대조용 해시 — 클라가 setObfuscatedAccountId 로 싣는 값과 같은 계산. */
    async function sha256hex(value: string): Promise<string> {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }

    function stubLinkedLookup(obfuscatedId: string | null) {
      const payload: Record<string, unknown> = {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        linkedPurchaseToken: 'play-token-previous',
        lineItems: [{ productId: 'personal_monthly', expiryTime: FUTURE }],
      };
      if (obfuscatedId) {
        payload.externalAccountIdentifiers = { obfuscatedExternalAccountId: obfuscatedId };
      }
      const fetchMock = vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    }

    it('전환: 매핑 없는 새 토큰이어도 linkedPurchaseToken 으로 주인을 찾는다', async () => {
      stubLinkedLookup(await sha256hex('user-pk-1')); // 결제 계정 == 옛 구독의 주인
      mockDB.pushResult([]); // 새 토큰 매핑 없음
      mockDB.pushResult([TXN_ROW]); // linkedPurchaseToken 으로 재조회 → 주인 후보
      mockDB.pushResult([{ google_id: 'google-user-1' }]); // 바인딩 대조용 로그인 id

      // ⚠ 여기서 상태 코드를 단언하지 않는다. 주인을 찾은 뒤에는 entitle 경로가 이어져
      // 플랜 조회 등 DB 결과가 더 필요한데, 이 테스트가 보려는 것은 **그 앞 단계**다 —
      // "매핑 없는 새 토큰을 버리지 않고 linked 로 이어 붙였는가".
      const res = await buildApp().request(rtdnRequest(4), undefined, RTDN_ENV);

      // 옛 토큰으로 store_transactions 를 한 번 더 뒤졌다는 게 핵심 증거다.
      const lookups = mockDB.calls.filter((c) => c.sql.includes('FROM store_transactions'));
      expect(lookups.length).toBe(2);
      expect(lookups[1]!.args).toContain('play-token-previous');
      // ⚠ **채택 여부를 직접 단언한다.** 예전에는 "DB 를 더 읽었는가" 로 대신 봤는데,
      // 그건 뒤 단계 쿼리 개수에 딸린 값이라 무엇을 재는지 불분명했다(디버그 줄 하나만
      // 넣어도 결과가 뒤집혔다). 채택하면 계정 바인딩 대조를 위해 users 를 읽는다 —
      // 못 하면 그 전에 `unmapped_token` 으로 빠져나가 이 쿼리가 아예 없다.
      expect(mockDB.calls.some((c) => c.sql.includes('FROM users'))).toBe(true);
      // 이 테스트는 채택 단계까지만 본다. 그 뒤 entitle 경로는 여기서 스텁하지 않으므로
      // 응답 코드는 단언하지 않는다(200 이 아니어도 이 테스트의 관심사가 아니다).
      expect(res.status).toBeDefined();
    });

    // ⚠ **`linkedPurchaseToken` 은 '같은 사람' 을 뜻하지 않는다.**
    // 업/다운그레이드뿐 아니라 **해지했지만 만료 전인 구독의 재가입**에도 실려 오는데,
    // 그건 같은 **구글 계정**이면 되고 같은 **AlarmTalk 계정**이라는 보장이 없다.
    // 검증 없이 옛 주인을 물려받으면: 계정 A 해지 → 계정 B 로 재구매 → RTDN 이 confirm 을
    // 앞질러 도착 → **A 가 이용권을 받고** 새 토큰이 A 에게 영구 바인딩된다.
    // 돈 낸 B 의 confirm 은 그 뒤로 영영 409(TRANSACTION_OWNED_BY_OTHER_USER)다.
    it('linked 주인이 결제 계정과 다르면 채택하지 않는다(unmapped_token)', async () => {
      stubLinkedLookup(await sha256hex('somebody-else')); // 다른 사람이 결제했다
      mockDB.pushResult([]); // 새 토큰 매핑 없음
      mockDB.pushResult([TXN_ROW]); // 옛 토큰의 주인 후보 = user-pk-1
      mockDB.pushResult([{ google_id: 'google-user-1' }]);

      const res = await buildApp().request(rtdnRequest(4), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('unmapped_token');
      // **아무것도 쓰지 않는다** — 틀린 주인에게 붙이면 되돌릴 길이 없다.
      expect(mockDB.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
    });

    // 식별자가 아예 없는 응답도 채택하지 않는다(fail-closed). confirm 은 호출자가 있어
    // 403 으로 되돌려 줄 수 있지만, RTDN 은 알려 줄 사람이 없다.
    it('linked 응답에 계정 식별자가 없으면 채택하지 않는다', async () => {
      stubLinkedLookup(null);
      mockDB.pushResult([]);
      mockDB.pushResult([TXN_ROW]);

      const res = await buildApp().request(rtdnRequest(4), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('unmapped_token');
      expect(mockDB.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
    });

    // 커플·가족 상품은 판매를 내렸다(2026-10-20) — 남은 구독의 갱신 알림이 와도 매핑이 없는 상품이라 등급을
    // 주지 않고 ack 한다(재시도해도 같다).
    it('권위 lineItem 이 없앤 커플·가족 상품이면 plan_not_found 로 ack — 아무것도 쓰지 않는다', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            lineItems: [{ productId: 'family_monthly', expiryTime: FUTURE }],
          }),
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);
      mockDB.pushResult([TXN_ROW]); // store_transactions 매핑

      const res = await buildApp().request(rtdnRequest(2), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('plan_not_found');
      expect(mockDB.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
    });

    // linkedPurchaseToken 이 없거나 그 토큰도 모르면 예전처럼 조용히 흘려보낸다 —
    // 최초 구매(confirm 전)가 여기로 온다.
    it('전환이 아니면(linked 없음) 여전히 unmapped_token 으로 ack', async () => {
      stubPlayLookup('SUBSCRIPTION_STATE_ACTIVE', FUTURE);
      mockDB.pushResult([]); // 매핑 없음

      const res = await buildApp().request(rtdnRequest(4), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('unmapped_token');
      expect(mockDB.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
    });

    it('스테일 토큰(비활성 구독 매핑) EXPIRED → 아무 것도 안 건드리고 200 ack', async () => {
      stubPlayLookup('SUBSCRIPTION_STATE_EXPIRED', PAST);
      mockDB.pushResult([TXN_ROW]); // store_transactions 매핑
      mockDB.pushResult([]); // 매핑 구독 활성 조회 미스 (이미 취소/교체된 옛 구독)

      const res = await buildApp().request(rtdnRequest(13), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('stale_token');
      // 신규 활성 구독 무손상: 어떤 쓰기도 없어야 한다.
      expect(mockDB.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
      expect(findCall('INSERT INTO paid_voice_retention')).toBeUndefined();
      expect(mockDB.transactions.commits).toBe(0);
    });

    it('매핑에 subscription_id 가 없어도(NULL) 스코프 불가로 무시한다', async () => {
      stubPlayLookup('SUBSCRIPTION_STATE_EXPIRED', PAST);
      mockDB.pushResult([{ user_id: 'user-pk-1', subscription_id: null }]);

      const res = await buildApp().request(rtdnRequest(13), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('stale_token');
      expect(mockDB.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
    });

    // 이 상태의 파생 쓰기는 billing-reconciliation.test.ts 에서 실제 DB 로 검증한다.

    // 이 상태의 파생 쓰기는 billing-reconciliation.test.ts 에서 실제 DB 로 검증한다.

    it('스테일 토큰 CANCELED 도 무시한다 (신규 구독 예약취소 오염 방지)', async () => {
      stubPlayLookup('SUBSCRIPTION_STATE_CANCELED', FUTURE);
      mockDB.pushResult([TXN_ROW]);
      mockDB.pushResult([]); // 매핑 구독 비활성

      const res = await buildApp().request(rtdnRequest(3), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('stale_token');
      expect(findCall('cancel_at_period_end = 1')).toBeUndefined();
    });

    it('스테일 토큰 ON_HOLD 도 무시한다 (신규 구독 사용자의 plan 강등 방지)', async () => {
      stubPlayLookup('SUBSCRIPTION_STATE_ON_HOLD', FUTURE);
      mockDB.pushResult([TXN_ROW]);
      mockDB.pushResult([]); // 매핑 구독 비활성

      const res = await buildApp().request(rtdnRequest(5), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toBe('stale_token');
      // 무료 강등은 문장 안의 리터럴이든 바인딩 값이든 없어야 한다(강등은 `plan = ?` + 'free' 로도 나간다).
    expect(
      mockDB.calls.some(
        (c) => c.sql.includes('UPDATE users SET plan') && (c.sql.includes("plan = 'free'") || c.args[0] === 'free'),
      ),
    ).toBe(false);
    });

    it('entitle(RENEWED)은 게이트 제외 — 매핑 구독이 비활성이어도 부활시킨다', async () => {
      stubPlayLookup('SUBSCRIPTION_STATE_ACTIVE', FUTURE);
      mockDB.pushResult([TXN_ROW]); // store_transactions 매핑 (라우트)
      mockDB.pushResult([
        {
          id: 'plan-1',
          key: 'personal',
          name: '개인',
          plan_type: 'personal',
          period_days: 30,
          price_krw: 4900,
        },
      ]); // loadPlanByKey
      mockDB.pushResult([TXN_ROW]); // applyStoreEntitlement 내부 기존 트랜잭션 조회
      mockDB.pushResult([{ plan_id: 'plan-1' }]); // currentSubscriptionPlanId — 동일 plan → 갱신 분기

      const res = await buildApp().request(rtdnRequest(2), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).action).toBe('entitled');
      // 갱신도 토큰에 매핑된 구독 스코프로만 작용한다 (store-billing 경로).
      const renewCall = findCall('SET expires_at = CASE');
      expect(renewCall).toBeDefined();
      expect(renewCall!.args).toContain('sub-old');
    });

    // -------------------------------------------------------------------------
    // D: RTDN entitle 경로 서버측 ack — 앱 미실행으로 confirm 이 안 와도 RTDN 이
    //    ack 재시도 경로가 되게 한다 (미ack → 3일 후 Play 자동 환불 방지).
    // -------------------------------------------------------------------------
    const PLAN_ROW = {
      id: 'plan-1',
      key: 'personal',
      name: '개인',
      plan_type: 'personal',
      period_days: 30,
      price_krw: 4900,
    };

    it('entitle 시 acknowledgement 이 PENDING 이면 서버가 :acknowledge 를 호출한다 (D)', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
              acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
              lineItems: [{ productId: 'personal_monthly', expiryTime: FUTURE }],
            }),
            { status: 200 },
          ),
        ) // 권위 재조회
        .mockResolvedValueOnce(new Response('{}', { status: 200 })); // :acknowledge 성공
      vi.stubGlobal('fetch', fetchMock);
      mockDB.pushResult([TXN_ROW]); // store_transactions 매핑
      mockDB.pushResult([PLAN_ROW]); // loadPlanByKey
      mockDB.pushResult([TXN_ROW]); // applyStoreEntitlement 기존 트랜잭션
      mockDB.pushResult([{ plan_id: 'plan-1' }]); // currentSubscriptionPlanId — 동일 plan → 갱신 분기

      const res = await buildApp().request(rtdnRequest(2), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      expect((await res.json()).action).toBe('entitled');
      // 권위 lookup 다음 두 번째 fetch 가 :acknowledge 여야 한다.
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1]![0])).toContain(
        '/purchases/subscriptions/personal_monthly/tokens/play-token-old:acknowledge',
      );
    });

    it('교차 스토어로 거절되면 ack 하지 않는다 — Play 3일 자동 환불로 돌려준다', async () => {
      // ⚠ `applyStoreEntitlement` 가 거절하면 **아무것도 쓰이지 않는다.** 그런데 ack 는
      //   `ok` 를 보지 않아서, 예전에는 **권한 없는 결제를 확인 처리**했다 — 확인된 구매는
      //   Play 의 3일 자동 환불 대상에서 빠지므로 사용자는 돈만 내고 되돌릴 길까지 잃는다
      //   (코덱스 #733 7차).
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
            lineItems: [{ productId: 'personal_monthly', expiryTime: FUTURE }],
          }),
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);
      mockDB.pushResult([TXN_ROW]); // store_transactions 매핑
      mockDB.pushResult([PLAN_ROW]); // loadPlanByKey
      mockDB.pushResult([]); // applyStoreEntitlement — 새 트랜잭션(기존 매핑 없음)
      mockDB.pushResult([{ provider: 'apple' }]); // 교차 스토어: 애플이 아직 갱신 중

      const res = await buildApp().request(rtdnRequest(4), undefined, RTDN_ENV);

      expect(res.status).toBe(200); // Pub/Sub 재시도를 부르지 않는다
      expect((await res.json()).ignored).toBe('entitle_rejected');
      // 권위 재조회 한 번뿐 — ack 는 나가지 않았다.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('entitle 시 이미 ACKNOWLEDGED 면 ack 를 호출하지 않는다 (D)', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            lineItems: [{ productId: 'personal_monthly', expiryTime: FUTURE }],
          }),
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);
      mockDB.pushResult([TXN_ROW]);
      mockDB.pushResult([PLAN_ROW]);
      mockDB.pushResult([TXN_ROW]);
      mockDB.pushResult([{ plan_id: 'plan-1' }]);

      const res = await buildApp().request(rtdnRequest(2), undefined, RTDN_ENV);

      expect(res.status).toBe(200);
      // lookup 한 번뿐 — ack 호출 없음.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // -------------------------------------------------------------------------
    // E: suspend(ON_HOLD/PAUSED)도 잔여 활성 유료 구독을 존중 (deactivate E2 와 대칭).
    //    매핑(정지된) 구독을 제외한 다른 활성 유료 구독이 있으면 free 로 내리지 않는다.
    // -------------------------------------------------------------------------
    // 이 상태의 파생 쓰기는 billing-reconciliation.test.ts 에서 실제 DB 로 검증한다.
  });
});
