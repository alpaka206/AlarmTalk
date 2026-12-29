// **App Store 오퍼 코드로 시작한 구독은 표식 없이도 첫 연결을 받는다**(2026-12-29).
//
// 사용자가 App Store 에서 코드를 넣으면 구독이 앱 밖에서 생겨 `appAccountToken` 이 없다. 표식 없는 첫 청구를
// 모두 막으면 코드를 쓴 사람이 스토어에서는 체험 중인데 앱은 무료로 남는다. 오퍼 코드(`offerType` 3)가 붙은
// 트랜잭션만 예외이고, 그 밖의 표식 없는 첫 청구는 그대로 막는다. 규칙: `docs/spec/plan-gates.md` 「스토어 오퍼 코드」.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { AppEnv } from '../src/types';
import { runMigrations } from '../src/lib/migrations';

const directory = mkdtempSync(join(tmpdir(), 'alarmtalk-offer-code-claim-'));
const db = createClient({ url: `file:${join(directory, 'test.db')}` });
const purchasedAt = Date.now();
let info: Record<string, unknown>;
let latest: Record<string, unknown>;
vi.mock('../src/lib/db', () => ({ getDB: () => db }));
vi.mock('../src/lib/apple-storekit', async (original) => ({
  ...(await original<typeof import('../src/lib/apple-storekit')>()),
  appleStoreKitConfigFromEnv: () => ({ issuerId: 't', keyId: 't', privateKeyPem: 't', bundleId: 'com.alarmtalk.app' }),
  fetchAppleTransaction: vi.fn(async () => info),
  fetchAppleSubscriptionStatus: vi.fn(async () => ({
    status: 1, expiresDate: purchasedAt + 60 * 86_400_000, latest,
  })),
}));
import billingApple from '../src/routes/billing-apple';

const CALLER = '44444444-4444-4444-8444-444444444444';

async function confirm() {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => { c.set('userId', CALLER); c.set('userIdPK', CALLER); await next(); });
  app.route('/billing', billingApple);
  return app.request('/billing/apple/confirm', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction_id: 'tx-1' }),
  }, {});
}

beforeAll(async () => { await runMigrations(db); });
beforeEach(async () => {
  vi.clearAllMocks();
  for (const table of ['store_transactions', 'subscriptions']) await db.execute(`DELETE FROM ${table}`);
  await db.execute(`DELETE FROM users WHERE id = '${CALLER}'`);
  await db.execute(`INSERT INTO users (id,email) VALUES ('${CALLER}','caller@example.test')`);
  info = {
    transactionId: 'tx-1', originalTransactionId: 'orig-1',
    productId: 'com.alarmtalk.app.personal_monthly', purchaseDate: purchasedAt,
    expiresDate: purchasedAt + 60 * 86_400_000, bundleId: 'com.alarmtalk.app', offerType: 3,
  };
  latest = info;
});
afterAll(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });

describe('App Store 오퍼 코드로 시작한 구독', () => {
  it('표식이 없어도 올린 계정에 묶인다', async () => {
    const res = await confirm();
    expect(res.status).toBe(200);
    const owners = await db.execute('SELECT user_id FROM store_transactions');
    expect(owners.rows.map((r) => String(r.user_id))).toEqual([CALLER]);
  });

  it('체인의 최신 트랜잭션에 오퍼 코드가 있어도 받는다', async () => {
    info = { ...info, offerType: undefined };
    latest = { ...info, offerType: 3 };
    expect((await confirm()).status).toBe(200);
  });

  it('오퍼 코드가 아닌 표식 없는 첫 청구는 그대로 막는다', async () => {
    info = { ...info, offerType: 1 };
    latest = info;
    const res = await confirm();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error_code: 'TRANSACTION_ACCOUNT_UNVERIFIED' });
    expect((await db.execute('SELECT * FROM store_transactions')).rows).toEqual([]);
  });
});
