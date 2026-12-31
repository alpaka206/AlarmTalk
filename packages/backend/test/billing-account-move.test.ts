// **구매 복원 — 결제가 계정을 데려온다**(2026-12-30, 1.5 — `docs/spec/session-and-auth.md` 「구매 복원」).
//
// 로그인이 없어 다시 깐 앱·바꾼 폰은 새 익명 계정이다. '구매 복원' 을 누르면 결제 확정이 `allow_account_move: true` 를
// 싣고, 결제의 주인이 다른 살아 있는 계정이면 403 대신 이 설치를 그 계정으로 옮기고 그 계정의 토큰을 준다.
//  - 플래그가 없으면 예전 그대로 403 `TRANSACTION_ACCOUNT_MISMATCH`,
//  - 애플 가족 공유(`FAMILY_SHARED`)는 옮기지 않는다,
//  - 호출자 계정이 비어 있지 않으면(활성 구독·저장한 목소리) 옮기지 않는다,
//  - 옮긴 호출자 계정은 파기 기한 = 지금인 탈퇴 유예가 되고 다음 파기 크론이 지운다.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { AppEnv } from '../src/types';
import { runMigrations } from '../src/lib/migrations';

const directory = mkdtempSync(join(tmpdir(), 'alarmtalk-account-move-'));
const db = createClient({ url: `file:${join(directory, 'test.db')}` });
const purchasedAt = Date.now();
let appleInfo: Record<string, unknown>;
let playSubscription: Record<string, unknown>;
vi.mock('../src/lib/db', () => ({ getDB: () => db }));
vi.mock('../src/lib/apple-storekit', async (original) => ({
  ...(await original<typeof import('../src/lib/apple-storekit')>()),
  appleStoreKitConfigFromEnv: () => ({ issuerId: 't', keyId: 't', privateKeyPem: 't', bundleId: 'com.alarmtalk.app' }),
  fetchAppleTransaction: vi.fn(async () => appleInfo),
  fetchAppleSubscriptionStatus: vi.fn(async () => ({
    status: 1, expiresDate: purchasedAt + 30 * 86_400_000, latest: appleInfo,
  })),
}));
vi.mock('../src/lib/google-oauth', async (original) => ({
  ...(await original<typeof import('../src/lib/google-oauth')>()),
  parseServiceAccountJson: () => ({ client_email: 'sa@example.test', private_key: 'k' }),
  getGoogleAccessToken: vi.fn(async () => 'play-access-token'),
}));
vi.mock('../src/lib/play-subscriptions', async (original) => ({
  ...(await original<typeof import('../src/lib/play-subscriptions')>()),
  fetchPlaySubscriptionV2: vi.fn(async () => new Response(JSON.stringify(playSubscription), { status: 200 })),
  googlePaymentAnchor: vi.fn(async () => new Date(purchasedAt)),
}));
vi.mock('../src/lib/billing-cancel', async (original) => ({
  ...(await original<typeof import('../src/lib/billing-cancel')>()),
  refreshCompetingAppleRenewalState: vi.fn(async () => undefined),
}));
import billingApple from '../src/routes/billing-apple';
import billingGoogle from '../src/routes/billing-google';
import { verifyAppJwt } from '../src/lib/jwt';

const SECRET = 'test-jwt-secret';
const OWNER = '11111111-1111-4111-8111-111111111111';
const CALLER = '33333333-3333-4333-8333-333333333333';
const PERSONAL_PLAN_ID = '70000000-0000-4000-8000-000000000002';
const PURCHASE_TOKEN = 'play-token-owner';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function confirm(route: 'apple' | 'google', body: Record<string, unknown>) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('userId', CALLER);
    c.set('userIdPK', CALLER);
    c.set('userLoginId', CALLER);
    await next();
  });
  app.route('/billing', route === 'apple' ? billingApple : billingGoogle);
  return app.request(
    `/billing/${route}/confirm`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    {
      JWT_SECRET: SECRET,
      ANDROID_PACKAGE_NAME: 'com.alarmtalk.app',
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: '{}',
    },
  );
}

const appleBody = (extra: Record<string, unknown> = {}) => ({ transaction_id: 'tx-1', ...extra });
const googleBody = (extra: Record<string, unknown> = {}) => ({
  purchase_token: PURCHASE_TOKEN,
  product_id: 'personal_monthly',
  package_name: 'com.alarmtalk.app',
  ...extra,
});

async function installsOf(userId: string): Promise<string[]> {
  const res = await db.execute({ sql: `SELECT install_hash FROM app_installs WHERE user_id = ? ORDER BY install_hash`, args: [userId] });
  return res.rows.map((r) => String(r.install_hash));
}

async function userState(userId: string) {
  const res = await db.execute({
    sql: `SELECT deletion_status, deletion_requested_at, deletion_purge_at, token_epoch FROM users WHERE id = ?`,
    args: [userId],
  });
  return { ...res.rows[0] };
}

beforeAll(async () => {
  await runMigrations(db);
});

beforeEach(async () => {
  vi.clearAllMocks();
  for (const table of ['store_transactions', 'subscriptions', 'app_installs', 'push_tokens']) {
    await db.execute(`DELETE FROM ${table}`);
  }
  await db.execute({ sql: `DELETE FROM voice_profiles WHERE user_id IN (?, ?)`, args: [OWNER, CALLER] });
  await db.execute({ sql: `DELETE FROM users WHERE id IN (?, ?)`, args: [OWNER, CALLER] });
  await db.batch([
    { sql: `INSERT INTO users (id, email) VALUES (?, ?)`, args: [OWNER, `${OWNER}@anonymous.invalid`] },
    { sql: `INSERT INTO users (id, email) VALUES (?, ?)`, args: [CALLER, `${CALLER}@anonymous.invalid`] },
    { sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES ('install-owner-old', ?, 'ios')`, args: [OWNER] },
    { sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES ('install-caller', ?, 'ios')`, args: [CALLER] },
    { sql: `INSERT INTO push_tokens (id, user_id, token, platform) VALUES ('pt-caller', ?, 'push-caller', 'ios')`, args: [CALLER] },
  ]);
  appleInfo = {
    transactionId: 'tx-1', originalTransactionId: 'orig-1',
    productId: 'com.alarmtalk.app.personal_monthly', purchaseDate: purchasedAt,
    expiresDate: purchasedAt + 30 * 86_400_000,
    bundleId: 'com.alarmtalk.app', appAccountToken: OWNER, inAppOwnershipType: 'PURCHASED',
  };
  playSubscription = {
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    latestOrderId: 'GPA.1',
    lineItems: [{
      productId: 'personal_monthly',
      expiryTime: new Date(purchasedAt + 30 * 86_400_000).toISOString(),
      latestSuccessfulOrderId: 'GPA.1',
    }],
    externalAccountIdentifiers: { obfuscatedExternalAccountId: sha256(OWNER) },
  };
});

afterAll(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

describe('애플 결제 확정 — 구매 복원', () => {
  it('allow_account_move 면 설치를 주인 계정으로 옮기고 그 계정의 토큰을 준다', async () => {
    const res = await confirm('apple', appleBody({ allow_account_move: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean; plan_key: string; token: string; account_moved: boolean;
      user: { id: string; email: string | null };
    };
    expect(body).toMatchObject({ success: true, plan_key: 'personal', account_moved: true, user: { id: OWNER, email: '' } });
    const claims = await verifyAppJwt(body.token, SECRET);
    expect(claims.sub).toBe(OWNER);
    expect(claims.email).toBeUndefined();

    expect(await installsOf(OWNER)).toEqual(['install-caller', 'install-owner-old']);
    expect(await installsOf(CALLER)).toEqual([]);
    // 결제는 주인 계정에 반영된다.
    const owners = await db.execute(`SELECT user_id FROM store_transactions`);
    expect(owners.rows.map((r) => String(r.user_id))).toEqual([OWNER]);
    // 호출자 계정은 파기 기한 = 지금인 탈퇴 유예 — 다음 파기 크론이 지운다. 세션은 끊기고 푸시 등록도 지운다.
    const caller = await userState(CALLER);
    expect(caller.deletion_status).toBe('pending_deletion');
    expect(caller.deletion_purge_at).toBe(caller.deletion_requested_at);
    expect(Date.parse(String(caller.deletion_purge_at))).toBeLessThanOrEqual(Date.now());
    expect(caller.token_epoch).toBe(1);
    expect((await db.execute({ sql: `SELECT 1 FROM push_tokens WHERE user_id = ?`, args: [CALLER] })).rows).toEqual([]);
  });

  it('플래그가 없으면 예전 그대로 403 TRANSACTION_ACCOUNT_MISMATCH — 아무것도 옮기지 않는다', async () => {
    const res = await confirm('apple', appleBody());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error_code: 'TRANSACTION_ACCOUNT_MISMATCH' });
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
    expect((await userState(CALLER)).deletion_status).toBe('active');
  });

  it('가족 공유로 받은 결제는 옮기지 않는다', async () => {
    appleInfo = { ...appleInfo, inAppOwnershipType: 'FAMILY_SHARED' };
    const res = await confirm('apple', appleBody({ allow_account_move: true }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error_code: 'TRANSACTION_ACCOUNT_MISMATCH' });
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
    expect((await db.execute(`SELECT * FROM store_transactions`)).rows).toEqual([]);
  });

  it('주인 계정이 탈퇴 유예면 옮기지 않는다', async () => {
    await db.execute({ sql: `UPDATE users SET deletion_status = 'pending_deletion' WHERE id = ?`, args: [OWNER] });
    const res = await confirm('apple', appleBody({ allow_account_move: true }));
    expect(res.status).toBe(403);
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
  });

  it('호출자 계정에 저장한 목소리가 있으면 옮기지 않는다 — 옮기면 그 계정과 함께 지워진다', async () => {
    await db.execute({
      sql: `INSERT INTO voice_profiles (id, user_id, name, status, is_system, is_draft) VALUES ('vp-caller', ?, '내 목소리', 'ready', 0, 0)`,
      args: [CALLER],
    });
    const res = await confirm('apple', appleBody({ allow_account_move: true }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error_code: 'TRANSACTION_ACCOUNT_MISMATCH' });
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
    expect((await userState(CALLER)).deletion_status).toBe('active');
    expect((await db.execute(`SELECT * FROM store_transactions`)).rows).toEqual([]);
  });

  it('allow_account_move 가 불리언이 아니면 400 INVALID_REQUEST', async () => {
    const res = await confirm('apple', appleBody({ allow_account_move: 'yes' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error_code: 'INVALID_REQUEST' });
  });
});

describe('구글 결제 확정 — 구매 복원', () => {
  beforeEach(async () => {
    // 주인 계정이 한 번 확정해 둔 결제 — Play 표식은 해시라, 우리가 반영한 결제로만 주인을 찾는다.
    await db.batch([
      {
        sql: `INSERT INTO subscriptions (id, user_id, plan_id, status, starts_at, expires_at)
              VALUES ('sub-owner', ?, ?, 'active', ?, ?)`,
        args: [OWNER, PERSONAL_PLAN_ID, new Date(purchasedAt).toISOString(), new Date(purchasedAt + 30 * 86_400_000).toISOString()],
      },
      {
        sql: `INSERT INTO store_transactions (id, user_id, provider, provider_transaction_id, product_id, plan_key,
                                             subscription_id, raw_payload, last_paid_at)
              VALUES ('st-owner', ?, 'google', ?, 'personal_monthly', 'personal', 'sub-owner', '{}', ?)`,
        args: [OWNER, PURCHASE_TOKEN, new Date(purchasedAt).toISOString()],
      },
    ]);
  });

  it('allow_account_move 면 설치를 주인 계정으로 옮기고 그 계정의 토큰을 준다', async () => {
    const res = await confirm('google', googleBody({ allow_account_move: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; account_moved: boolean; user: { id: string } };
    expect(body).toMatchObject({ success: true, plan_key: 'personal', account_moved: true, user: { id: OWNER } });
    expect((await verifyAppJwt(body.token, SECRET)).sub).toBe(OWNER);
    expect(await installsOf(OWNER)).toEqual(['install-caller', 'install-owner-old']);
    expect((await userState(CALLER)).deletion_status).toBe('pending_deletion');
  });

  it('플래그가 없으면 예전 그대로 403', async () => {
    const res = await confirm('google', googleBody());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error_code: 'TRANSACTION_ACCOUNT_MISMATCH' });
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
    expect((await userState(CALLER)).deletion_status).toBe('active');
  });

  it('반영된 결제가 없어 주인을 모르면 옮기지 않는다(403)', async () => {
    await db.execute(`DELETE FROM store_transactions`);
    const res = await confirm('google', googleBody({ allow_account_move: true }));
    expect(res.status).toBe(403);
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
  });

  it('표식이 호출자 본인이면 플래그가 있어도 옮기지 않고 그대로 반영한다', async () => {
    playSubscription = { ...playSubscription, externalAccountIdentifiers: { obfuscatedExternalAccountId: sha256(CALLER) } };
    await db.execute(`DELETE FROM store_transactions`);
    const res = await confirm('google', googleBody({ allow_account_move: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.account_moved).toBeUndefined();
    expect(body.token).toBeUndefined();
    expect(await installsOf(CALLER)).toEqual(['install-caller']);
  });
});
