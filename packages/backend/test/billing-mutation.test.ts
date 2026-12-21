import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv } from '../src/types';
import { createMockDB, fakeAuthMiddleware, jsonReq } from './helpers';

const mockDB = createMockDB();

vi.mock('../src/lib/db', () => ({
  getDB: () => mockDB.client,
}));

import billingMutation from '../src/routes/billing-mutation';

function buildApp(userId = 'google-1') {
  const app = new Hono<AppEnv>();
  app.use('*', fakeAuthMiddleware(userId));
  app.route('/billing', billingMutation);
  return app;
}

beforeEach(() => {
  mockDB.reset();
});

// 결제 변경 라우트는 `/cancel`(billing-cancel-play.test.ts) 하나뿐이다. 코드를 발급·사용하던 라우트와 dev 스텁
// 결제(`/checkout` — 2026-12-18, 테스트 계정 이용권은 `scripts/apply-dev-plan.ts`)는 남아 있지 않다 — 되살리지 말 것
// (App Store 심사 지침 3.1.1, `docs/spec/plan-gates.md` 「선물 코드 — 폐지」).
describe('코드를 발급·사용하던 결제 라우트는 없다', () => {
  it.each([
    '/billing/vouchers/family-share',
    '/billing/vouchers/family-share/regenerate',
    '/billing/redeem',
    '/billing/test-codes',
    '/billing/checkout',
  ])('POST %s → 404, DB 를 보지 않는다', async (path) => {
    const res = await buildApp().request(
      jsonReq('POST', path, { code: 'INV-AAAA-BBBB-CCCC', plan_key: 'personal', gift: true }),
      undefined,
      { ENVIRONMENT: 'development' } as AppEnv['Bindings'],
    );
    expect(res.status).toBe(404);
    expect(mockDB.calls).toHaveLength(0);
  });
});
