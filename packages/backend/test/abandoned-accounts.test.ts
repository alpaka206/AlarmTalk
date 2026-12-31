// **앱을 지운 사람의 계정 정리**(2026-12-30 오너 — `lib/abandoned-accounts.ts`).
//
// 실제 SQLite 에 마이그레이션을 전부 돌리고 확인한다:
//  - 확인 신호는 30일 동안 연결이 없는 **무료** 계정의 기기에만, 7일에 한 번만 간다,
//  - 알림 서비스가 등록 해제라고 답한 기기만 지운다(다른 실패로는 지우지 않는다),
//  - 기기 등록이 하나도 없고 90일 동안 연결이 없는 무료 계정만 파기 대상이 된다 — 설치된 채로 둔 계정(등록이 살아 있음)·
//    최근 연결한 계정·유료 계정은 남는다.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../src/lib/migrations';

const sent: Array<{ token: string; data?: Record<string, string> }> = [];
let unregistered = new Set<string>();
vi.mock('../src/lib/fcm', async (original) => ({
  ...(await original<typeof import('../src/lib/fcm')>()),
  sendPushNotifications: vi.fn(async (messages: Array<{ token: string; data?: Record<string, string> }>) =>
    messages.map((m) => {
      sent.push({ token: m.token, data: m.data });
      return unregistered.has(m.token)
        ? { token: m.token, success: false, error: 'UNREGISTERED' }
        : { token: m.token, success: false, error: 'UNAVAILABLE' };
    }),
  ),
}));

import { ABANDONED_MARKING_STARTS_AT, markAbandonedAccounts, probeIdleDevices } from '../src/lib/abandoned-accounts';
import { SYSTEM_VOICE_LIBRARY_USER_ID } from '../src/lib/stock-clips';

const directory = mkdtempSync(join(tmpdir(), 'alarmtalk-abandoned-'));
const db = createClient({ url: `file:${join(directory, 'test.db')}` });
const NOW = new Date('2027-06-01T00:00:00.000Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);

async function account(id: string, opts: { plan?: string; seenDaysAgo?: number; token?: string; createdDaysAgo?: number } = {}) {
  await db.execute({
    sql: `INSERT INTO users (id, email, plan, created_at) VALUES (?, ?, ?, ?)`,
    args: [id, `${id}@anonymous.invalid`, opts.plan ?? 'free', daysAgo(opts.createdDaysAgo ?? 400)],
  });
  if (opts.seenDaysAgo !== undefined) {
    await db.execute({
      sql: `INSERT INTO user_app_presence (user_id, platform, app_version, last_seen_at) VALUES (?, 'android', 45, ?)`,
      args: [id, daysAgo(opts.seenDaysAgo)],
    });
  }
  if (opts.token) {
    await db.execute({
      sql: `INSERT INTO push_tokens (id, user_id, token, platform) VALUES (?, ?, ?, 'android')`,
      args: [`pt-${id}`, id, opts.token],
    });
  }
}

const status = async (id: string) =>
  (await db.execute({ sql: `SELECT deletion_status FROM users WHERE id = ?`, args: [id] })).rows[0]?.deletion_status;
const tokenCount = async (id: string) =>
  Number((await db.execute({ sql: `SELECT COUNT(*) n FROM push_tokens WHERE user_id = ?`, args: [id] })).rows[0]?.n);

beforeAll(async () => {
  await runMigrations(db);
});
afterAll(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  sent.length = 0;
  unregistered = new Set();
  // 마이그레이션이 심어 둔 시스템 계정(기본 목소리 주인)은 남긴다 — 이 테스트가 만든 계정만 지운다.
  for (const t of ['push_tokens', 'user_app_presence', 'subscriptions']) await db.execute(`DELETE FROM ${t}`);
  await db.execute(`DELETE FROM users WHERE email LIKE '%@anonymous.invalid'`);
});

describe('probeIdleDevices', () => {
  it('30일 동안 연결이 없는 무료 계정의 기기에만 보이지 않는 확인 신호를 보낸다', async () => {
    await account('idle', { seenDaysAgo: 40, token: 'tok-idle' });
    await account('recent', { seenDaysAgo: 3, token: 'tok-recent' });
    await account('paid', { plan: 'plus', token: 'tok-paid' });
    await probeIdleDevices(db, {}, NOW);
    expect(sent).toEqual([{ token: 'tok-idle', data: { type: 'presence_probe' } }]);
  });

  it('같은 기기에는 7일에 한 번만 보낸다', async () => {
    await account('idle', { token: 'tok-idle' });
    await probeIdleDevices(db, {}, NOW);
    await probeIdleDevices(db, {}, new Date(NOW.getTime() + 3 * 86_400_000));
    expect(sent).toHaveLength(1);
    await probeIdleDevices(db, {}, new Date(NOW.getTime() + 8 * 86_400_000));
    expect(sent).toHaveLength(2);
  });

  it('등록 해제라고 답한 기기만 지운다 — 일시 오류로는 지우지 않는다', async () => {
    await account('gone', { token: 'tok-gone' });
    await account('flaky', { token: 'tok-flaky' });
    unregistered.add('tok-gone');
    await probeIdleDevices(db, {}, NOW);
    expect(await tokenCount('gone')).toBe(0);
    expect(await tokenCount('flaky')).toBe(1);
  });
});

describe('markAbandonedAccounts', () => {
  it('기기 등록이 없고 90일 동안 연결이 없는 무료 계정만 파기 대상으로 바꾼다', async () => {
    await account('abandoned');
    await account('installed', { token: 'tok-installed' });
    await account('recent', { seenDaysAgo: 30 });
    await account('paid', { plan: 'plus' });
    await account('new', { createdDaysAgo: 10 });
    const { marked } = await markAbandonedAccounts(db, NOW);
    expect(marked).toBe(1);
    expect(await status('abandoned')).toBe('pending_deletion');
    for (const id of ['installed', 'recent', 'paid', 'new']) expect(await status(id)).toBe('active');
    // 기본 목소리의 주인(마이그레이션이 심은 시스템 계정)은 연결도 기기도 없지만 남는다.
    expect(await status(SYSTEM_VOICE_LIBRARY_USER_ID)).toBe('active');
    const row = (await db.execute({ sql: `SELECT deletion_purge_at FROM users WHERE id = 'abandoned'` })).rows[0];
    expect(row?.deletion_purge_at).toBe(NOW.toISOString());
  });

  it('활성 구독이 있으면 무료 칸이어도 남긴다', async () => {
    await account('subscriber');
    await db.execute(`INSERT INTO plans (id, key, name) VALUES ('p-test', 'test_plan', 't') ON CONFLICT DO NOTHING`).catch(() => undefined);
    const plan = (await db.execute(`SELECT id FROM plans LIMIT 1`)).rows[0]?.id;
    await db.execute({
      sql: `INSERT INTO subscriptions (id, user_id, plan_id, status, expires_at) VALUES ('s1', 'subscriber', ?, 'active', ?)`,
      args: [plan as string, '2027-07-01T00:00:00.000Z'],
    });
    await markAbandonedAccounts(db, NOW);
    expect(await status('subscriber')).toBe('active');
  });

  it('정리 시작일 전에는 아무도 바꾸지 않는다 — 배포 직후 접속 기록이 쌓일 시간을 둔다', async () => {
    await account('early');
    expect(await markAbandonedAccounts(db, new Date(ABANDONED_MARKING_STARTS_AT - 1))).toEqual({ marked: 0 });
    expect(await status('early')).toBe('active');
  });
});
