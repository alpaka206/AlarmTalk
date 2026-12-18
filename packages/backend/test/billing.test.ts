import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv } from '../src/types';
import { createMockDB, fakeAuthMiddleware, jsonReq } from './helpers';

const mockDB = createMockDB();

vi.mock('../src/lib/db', () => ({
  getDB: () => mockDB.client,
}));

import billingQuery from '../src/routes/billing-query';
import billingMutation from '../src/routes/billing-mutation';
import billingGoogle from '../src/routes/billing-google';

const PLAN_PLUS = {
  id: '70000000-0000-4000-8000-000000000002',
  key: 'personal',
  name: '개인',
  plan_type: 'personal',
  period_days: 30,
  price_krw: 4900,
  is_active: 1,
};

// 인증 미들웨어는 users.id 를 PK·userId 로 심고, 토큰의 로그인 식별자(구글 sub)를 따로 둔다.
function buildApp(userId = 'user-pk-1', loginId = 'google-1') {
  const app = new Hono<AppEnv>();
  app.use('*', fakeAuthMiddleware(userId, 'user@test.com', loginId));
  app.route('/billing', billingQuery);
  app.route('/billing', billingMutation);
  app.route('/billing', billingGoogle);
  return app;
}

beforeEach(() => {
  mockDB.reset();
});

describe('GET /billing/subscription', () => {
  it('활성 구독 있을 때 subscription + plan 반환', async () => {
    mockDB.pushResult([
      {
        sub_id: 'sub-1',
        entitlement_state: 'entitled',
        user_id: 'user-pk-1',
        plan_id: PLAN_PLUS.id,
        status: 'active',
        starts_at: '2026-04-21T00:00:00.000Z',
        expires_at: '2026-05-21T00:00:00.000Z',
        plan_key: 'personal',
        plan_name: '개인',
        plan_type: 'personal',
        period_days: 30,
        price_krw: 4900,
      },
    ]);
    const app = buildApp();
    const res = await app.request(jsonReq('GET', '/billing/subscription'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.subscription.id).toBe('sub-1');
    expect(body.subscription.status).toBe('active');
    expect(body.plan.key).toBe('personal');
    expect(body.plan).not.toHaveProperty('max_members');
  });

  it('활성 구독 없을 때 { subscription: null, plan: null }', async () => {
    mockDB.pushResult([]);
    const app = buildApp();
    const res = await app.request(jsonReq('GET', '/billing/subscription'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.subscription).toBeNull();
    expect(body.plan).toBeNull();
  });

  it('SQL 에 expires_at > datetime(now) 와 status active 조건 포함', async () => {
    mockDB.pushResult([]);
    const app = buildApp();
    await app.request(jsonReq('GET', '/billing/subscription'));
    const sql = mockDB.calls[0].sql;
    expect(sql).toContain("s.status = 'active'");
    expect(sql).toContain("datetime(s.expires_at) > datetime('now')");
  });

  it('DB 에러 → 500', async () => {
    const app = buildApp();
    const origExecute = mockDB.client.execute;
    mockDB.client.execute = async () => {
      throw new Error('DB read failed');
    };
    const res = await app.request(jsonReq('GET', '/billing/subscription'));
    expect(res.status).toBe(500);
    mockDB.client.execute = origExecute;
  });
});

