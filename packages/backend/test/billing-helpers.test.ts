import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../src/types';
import { createMockDB, fakeAuthMiddleware } from './helpers';

const mockDB = createMockDB();

vi.mock('../src/lib/db', () => ({
  getDB: () => mockDB.client,
}));

import {
  planTypeToUserPlan,
  PAID_PLAN_TYPES,
  resolveUserPk,
  paidUserPlanSql,
  loadHasPersonalVoiceAccess,
} from '../src/lib/billing-helpers';
import { hasActivePaidEntitlement } from '../src/lib/billing-cancel';

const ENV: Env = {
  ELEVENLABS_API_KEY: 'x',
  TURSO_DATABASE_URL: 'x',
  TURSO_AUTH_TOKEN: 'x',
  GOOGLE_CLIENT_ID: 'x',
  JWT_SECRET: 'test-secret-32-chars-or-longer-pls!',
  PASSWORD_PEPPER: 'pepper-test',
  ENVIRONMENT: 'test',
};

function buildApp(userId = 'user-1') {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', fakeAuthMiddleware(userId));
  app.get('/resolve', async (c) => {
    const pk = await resolveUserPk(c as never);
    return c.json({ pk });
  });
  return app;
}

beforeEach(() => {
  mockDB.reset();
});

describe('PAID_PLAN_TYPES', () => {
  it('contains personal', () => {
    expect(PAID_PLAN_TYPES.has('personal')).toBe(true);
  });

  it('does not contain free', () => {
    expect(PAID_PLAN_TYPES.has('free')).toBe(false);
  });

  it('커플·가족은 유료가 아니다 — 2026-10-20 에 없앤 이용권이다', () => {
    expect(PAID_PLAN_TYPES.has('family')).toBe(false);
    expect(PAID_PLAN_TYPES.has('couple')).toBe(false);
  });

  it('has exactly 1 entry', () => {
    expect(PAID_PLAN_TYPES.size).toBe(1);
  });
});

describe('planTypeToUserPlan', () => {
  it('maps personal to plus', () => {
    expect(planTypeToUserPlan('personal')).toBe('plus');
  });

  it('없앤 커플·가족은 무료로 읽는다 — 그룹 등급(family)을 다시 쓰지 않는다', () => {
    expect(planTypeToUserPlan('family')).toBe('free');
    expect(planTypeToUserPlan('couple')).toBe('free');
  });

  it('maps unknown types to free', () => {
    expect(planTypeToUserPlan('free')).toBe('free');
    expect(planTypeToUserPlan('enterprise')).toBe('free');
    expect(planTypeToUserPlan('')).toBe('free');
  });

  it('maps capitalized variants to free (case-sensitive)', () => {
    expect(planTypeToUserPlan('Personal')).toBe('free');
    expect(planTypeToUserPlan('PERSONAL')).toBe('free');
  });

  it('maps whitespace-padded strings to free', () => {
    expect(planTypeToUserPlan(' personal')).toBe('free');
    expect(planTypeToUserPlan('personal ')).toBe('free');
  });
});

describe('resolveUserPk', () => {
  it('returns user PK when user exists', async () => {
    mockDB.pushResult([{ id: 'pk-42' }]);

    const app = buildApp('google-abc');
    const res = await app.request('/resolve', undefined, ENV);
    const body = await res.json();

    expect(body.pk).toBe('pk-42');
    expect(mockDB.calls[0]!.sql).toContain('SELECT id FROM users');
    expect(mockDB.calls[0]!.args).toEqual(['google-abc']);
  });

  it('returns null when user not found', async () => {
    mockDB.pushResult([]);

    const app = buildApp('nonexistent');
    const res = await app.request('/resolve', undefined, ENV);
    const body = await res.json();

    expect(body.pk).toBeNull();
  });

  it('converts numeric id to string', async () => {
    mockDB.pushResult([{ id: 12345 }]);

    const app = buildApp('user-num');
    const res = await app.request('/resolve', undefined, ENV);
    const body = await res.json();

    expect(body.pk).toBe('12345');
    expect(typeof body.pk).toBe('string');
  });

  it('passes the context userId as google_id query arg', async () => {
    mockDB.pushResult([{ id: 'pk-1' }]);

    const app = buildApp('specific-google-id-999');
    await app.request('/resolve', undefined, ENV);

    expect(mockDB.calls).toHaveLength(1);
    expect(mockDB.calls[0]!.args[0]).toBe('specific-google-id-999');
  });

  it('returns first row when multiple rows exist', async () => {
    mockDB.pushResult([{ id: 'first' }, { id: 'second' }]);

    const app = buildApp('dup-user');
    const res = await app.request('/resolve', undefined, ENV);
    const body = await res.json();

    expect(body.pk).toBe('first');
  });
});

describe('paidUserPlanSql', () => {
  it('정규화한 비교 조각과 shared 의 유료 목록을 바인딩 값으로 돌려준다', () => {
    const frag = paidUserPlanSql('u.plan');
    expect(frag.sql).toBe("lower(trim(COALESCE(u.plan, ''))) IN (?, ?)");
    expect(frag.args).toEqual(['personal', 'plus']);
  });
});

describe('hasActivePaidEntitlement', () => {
  function dbWith(row: Record<string, unknown>) {
    return { execute: async () => ({ rows: [row] }) } as never;
  }

  it('활성 구독이 없으면 users.plan 을 hasPersonalVoiceAccess 로 본다 — family·빈 값은 유료가 아니다', async () => {
    expect(await hasActivePaidEntitlement(dbWith({ active_subs: 0, plan: 'family' }), 'u')).toBe(false);
    expect(await hasActivePaidEntitlement(dbWith({ active_subs: 0, plan: '' }), 'u')).toBe(false);
    expect(await hasActivePaidEntitlement(dbWith({ active_subs: 0, plan: null }), 'u')).toBe(false);
    expect(await hasActivePaidEntitlement(dbWith({ active_subs: 0, plan: 'plus' }), 'u')).toBe(true);
  });

  it('활성 구독이 있으면 플랜과 상관없이 유료다', async () => {
    expect(await hasActivePaidEntitlement(dbWith({ active_subs: 1, plan: 'free' }), 'u')).toBe(true);
  });
});

describe('loadHasPersonalVoiceAccess', () => {
  function dbWith(rows: Record<string, unknown>[]) {
    const calls: { sql: string; args: unknown[] }[] = [];
    return {
      calls,
      db: { execute: async (stmt: { sql: string; args: unknown[] }) => (calls.push(stmt), { rows }) } as never,
    };
  }

  it('행이 없으면 false — 유료 등급만 true', async () => {
    expect(await loadHasPersonalVoiceAccess(dbWith([]).db, 'u')).toBe(false);
    expect(await loadHasPersonalVoiceAccess(dbWith([{ plan: 'free' }]).db, 'u')).toBe(false);
    expect(await loadHasPersonalVoiceAccess(dbWith([{ plan: 'family' }]).db, 'u')).toBe(false);
    expect(await loadHasPersonalVoiceAccess(dbWith([{ plan: 'plus' }]).db, 'u')).toBe(true);
  });

  it('로그인 식별자를 넘기면 옛 google_id 행까지 맞춘다', async () => {
    const one = dbWith([{ plan: 'plus' }]);
    await loadHasPersonalVoiceAccess(one.db, 'pk');
    expect(one.calls[0]).toEqual({ sql: 'SELECT plan FROM users WHERE id = ? LIMIT 1', args: ['pk'] });
    const two = dbWith([{ plan: 'plus' }]);
    await loadHasPersonalVoiceAccess(two.db, 'pk', 'google-sub');
    expect(two.calls[0]!.sql).toContain('OR google_id = ?');
    expect(two.calls[0]!.args).toEqual(['pk', 'google-sub']);
  });
});
