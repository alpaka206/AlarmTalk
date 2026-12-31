// **로그인 없음 — 설치 식별자로 계정을 만든다**(2026-12-30 오너, 1.5 — `docs/spec/session-and-auth.md`).
//
// 실제 SQLite 에 마이그레이션을 전부 돌리고 라우트를 부른다:
//  - `POST /auth/install` — 만들기·돌려주기·경쟁(같은 식별자의 첫 호출 둘)·탈퇴 유예 계정이면 새 계정,
//  - `POST /auth/install/adopt` — 옛 로그인 칸을 지우고, 커밋 **뒤** 애플·카카오 연결을 끊고, 409·멱등,
//  - 자리표시 이메일은 응답·JWT·`/auth/me` 어디에도 실리지 않는다,
//  - 탈퇴 신청이 설치 행을 지운다.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Env } from '../src/types';
import { runMigrations } from '../src/lib/migrations';

const directory = mkdtempSync(join(tmpdir(), 'alarmtalk-auth-install-'));
const db = createClient({ url: `file:${join(directory, 'test.db')}` });
// 라우트가 보는 DB. 경쟁 테스트는 이것을 감싼 대역으로 바꿔 '읽은 뒤 쓰기 전' 에 다른 요청이 끼어든 상황을 만든다.
let routeDb: typeof db = db;
vi.mock('../src/lib/db', () => ({ getDB: () => routeDb }));

// 끊기가 불린 순간의 DB 상태를 남긴다 — 커밋 뒤에 불렸는지(그때 이미 칸이 비었는지) 보려고.
const revokeCalls: Array<{ token: string; storedRefreshToken: unknown }> = [];
const unlinkCalls: Array<{ adminKey: string; kakaoId: string; storedKakaoId: unknown }> = [];
let revokeFails = false;
vi.mock('../src/lib/apple-revoke', async (original) => ({
  ...(await original<typeof import('../src/lib/apple-revoke')>()),
  appleSignInConfig: () => ({ teamId: 't', keyId: 'k', privateKeyPem: 'p', clientId: 'com.alarmtalk.app' }),
  revokeAppleToken: vi.fn(async (_config: unknown, token: string) => {
    const row = await db.execute({ sql: `SELECT apple_refresh_token FROM users WHERE id = ?`, args: [LEGACY] });
    revokeCalls.push({ token, storedRefreshToken: row.rows[0]?.apple_refresh_token ?? null });
    if (revokeFails) throw new Error('Apple token revoke failed: 500');
  }),
}));
vi.mock('../src/lib/kakao-oauth', async (original) => ({
  ...(await original<typeof import('../src/lib/kakao-oauth')>()),
  unlinkKakaoUser: vi.fn(async (adminKey: string, kakaoId: string) => {
    const row = await db.execute({ sql: `SELECT kakao_id FROM users WHERE id = ?`, args: [LEGACY] });
    unlinkCalls.push({ adminKey, kakaoId, storedKakaoId: row.rows[0]?.kakao_id ?? null });
  }),
}));

import auth from '../src/routes/auth';
import { signAppJwt, verifyAppJwt } from '../src/lib/jwt';
import { requestAccountDeletion } from '../src/lib/account-deletion';

const SECRET = 'test-jwt-secret';
const env = { JWT_SECRET: SECRET, APPLE_BUNDLE_ID: 'com.alarmtalk.app', KAKAO_ADMIN_KEY: 'kakao-admin' } as unknown as Env;

const INSTALL = '6f1c2b8a-3d4e-4f50-8a61-7b2c3d4e5f60';
const OTHER_INSTALL = '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d';
const LEGACY = 'aaaaaaaa-0000-4000-8000-000000000001';
const SOMEONE = 'bbbbbbbb-0000-4000-8000-000000000002';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function app() {
  const root = new Hono<{ Bindings: Env }>();
  root.route('/auth', auth);
  return root;
}

async function post(path: string, body: unknown, token?: string) {
  return app().request(
    path,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env,
  );
}

type InstallBody = {
  token: string;
  user: { id: string; email: string | null; plan: string };
  created: boolean;
};

async function install(installId = INSTALL, platform = 'android'): Promise<InstallBody> {
  const res = await post('/auth/install', { install_id: installId, platform });
  expect(res.status).toBe(200);
  return (await res.json()) as InstallBody;
}

async function legacyToken(userId = LEGACY) {
  return signAppJwt({ sub: userId, email: 'legacy@example.com', epoch: 0 }, SECRET);
}

beforeAll(async () => {
  await runMigrations(db);
});

beforeEach(async () => {
  vi.clearAllMocks();
  routeDb = db;
  revokeCalls.length = 0;
  unlinkCalls.length = 0;
  revokeFails = false;
  for (const table of ['app_installs', 'push_tokens', 'user_consents']) await db.execute(`DELETE FROM ${table}`);
  await db.execute(`DELETE FROM users WHERE id NOT IN (SELECT DISTINCT user_id FROM voice_profiles)`);
  await db.execute({
    sql: `INSERT INTO users (id, email, password_hash, google_id, apple_id, apple_refresh_token, kakao_id)
          VALUES (?, 'legacy@example.com', 'bcrypt-hash', 'google-sub-1', 'apple-sub-1', 'apple-refresh-1', '424242')`,
    args: [LEGACY],
  });
  await db.execute({ sql: `INSERT INTO users (id, email) VALUES (?, 'someone@example.com')`, args: [SOMEONE] });
});

afterAll(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

describe('POST /auth/install', () => {
  it('처음이면 익명 계정과 설치 행을 만든다 — 해시만 저장하고 이메일은 싣지 않는다', async () => {
    const body = await install();
    expect(body.created).toBe(true);
    expect(body.user.email).toBe('');
    expect(body.user.plan).toBe('free');

    const claims = await verifyAppJwt(body.token, SECRET);
    expect(claims.sub).toBe(body.user.id);
    expect(claims.email).toBeUndefined();
    expect(claims.epoch).toBe(0);

    const user = await db.execute({ sql: `SELECT email FROM users WHERE id = ?`, args: [body.user.id] });
    expect(user.rows[0]?.email).toBe(`${body.user.id}@anonymous.invalid`);
    const rows = await db.execute(`SELECT install_hash, user_id, platform FROM app_installs`);
    expect(rows.rows.map((r) => ({ ...r }))).toEqual([
      { install_hash: sha256(INSTALL), user_id: body.user.id, platform: 'android' },
    ]);
    // 원문은 어디에도 없다.
    expect(JSON.stringify(rows.rows)).not.toContain(INSTALL);
  });

  it('같은 식별자면 같은 계정을 돌려준다 — 대문자(iOS uuidString)도 같은 설치다', async () => {
    const first = await install();
    const again = await install(INSTALL.toUpperCase(), 'ios');
    expect(again.created).toBe(false);
    expect(again.user.id).toBe(first.user.id);
    expect(again.user.email).toBe('');
    const count = await db.execute(`SELECT COUNT(*) AS n FROM app_installs`);
    expect(Number(count.rows[0]?.n)).toBe(1);
  });

  it('같은 식별자의 첫 호출 둘이 동시에 와도 계정은 하나로 끝난다', async () => {
    const before = Number((await db.execute(`SELECT COUNT(*) AS n FROM users`)).rows[0]?.n);
    const [a, b, c] = await Promise.all([install(), install(), install()]);
    expect(new Set([a.user.id, b.user.id, c.user.id]).size).toBe(1);
    expect([a, b, c].filter((r) => r.created)).toHaveLength(1);
    const after = Number((await db.execute(`SELECT COUNT(*) AS n FROM users`)).rows[0]?.n);
    expect(after - before).toBe(1);
  });

  it('읽은 뒤 쓰기 전에 다른 요청이 먼저 만들면, 진 쪽은 아무것도 남기지 않고 이긴 쪽 계정을 받는다', async () => {
    const WINNER = 'cccccccc-0000-4000-8000-000000000003';
    let raced = false;
    // 첫 '설치 찾기' 가 빈 결과를 돌려준 바로 뒤에 다른 요청이 계정·설치를 만든 것처럼 끼워 넣는다.
    routeDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== 'execute') {
          // 클라이언트는 비공개 필드를 쓴다 — 메서드는 원래 객체에 묶어 돌려준다.
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        }
        return async (stmt: Parameters<typeof db.execute>[0]) => {
          const result = await target.execute(stmt);
          const sql = typeof stmt === 'string' ? stmt : stmt.sql;
          if (!raced && sql.includes('FROM app_installs ai')) {
            raced = true;
            await target.batch(
              [
                { sql: `INSERT INTO users (id, email) VALUES (?, ?)`, args: [WINNER, `${WINNER}@anonymous.invalid`] },
                {
                  sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'ios')`,
                  args: [sha256(INSTALL), WINNER],
                },
              ],
              'write',
            );
          }
          return result;
        };
      },
    });
    const before = Number((await db.execute(`SELECT COUNT(*) AS n FROM users`)).rows[0]?.n);
    const body = await install();
    expect(raced).toBe(true);
    expect(body).toMatchObject({ created: false, user: { id: WINNER } });
    // 진 쪽이 만들려던 계정 행은 남지 않는다(끼워 넣은 이긴 쪽 하나만 늘었다).
    const after = Number((await db.execute(`SELECT COUNT(*) AS n FROM users`)).rows[0]?.n);
    expect(after - before).toBe(1);
    const rows = await db.execute(`SELECT user_id FROM app_installs`);
    expect(rows.rows.map((r) => String(r.user_id))).toEqual([WINNER]);
  });

  it('찾은 계정이 탈퇴 유예면 설치를 떼고 새 계정을 만든다(탈퇴는 되돌리지 않는다)', async () => {
    const first = await install();
    await db.execute({
      sql: `UPDATE users SET deletion_status = 'pending_deletion', deletion_requested_at = ?, deletion_purge_at = ?
            WHERE id = ?`,
      args: ['2026-12-30T00:00:00.000Z', '2027-01-29T00:00:00.000Z', first.user.id],
    });
    const next = await install();
    expect(next.created).toBe(true);
    expect(next.user.id).not.toBe(first.user.id);
    const old = await db.execute({ sql: `SELECT deletion_status FROM users WHERE id = ?`, args: [first.user.id] });
    expect(old.rows[0]?.deletion_status).toBe('pending_deletion');
    const rows = await db.execute(`SELECT user_id FROM app_installs`);
    expect(rows.rows.map((r) => String(r.user_id))).toEqual([next.user.id]);
  });

  it('UUID 가 아니면 400 INSTALL_ID_INVALID, 플랫폼이 틀리면 400 AUTH_VALIDATION_FAILED, JSON 이 아니면 AUTH_INVALID_JSON', async () => {
    const bad = await post('/auth/install', { install_id: 'not-a-uuid', platform: 'android' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error_code: 'INSTALL_ID_INVALID' });

    const platform = await post('/auth/install', { install_id: INSTALL, platform: 'web' });
    expect(platform.status).toBe(400);
    expect(await platform.json()).toMatchObject({ error_code: 'AUTH_VALIDATION_FAILED' });

    const json = await post('/auth/install', '{');
    expect(json.status).toBe(400);
    expect(await json.json()).toMatchObject({ error_code: 'AUTH_INVALID_JSON' });

    expect((await db.execute(`SELECT COUNT(*) AS n FROM app_installs`)).rows[0]?.n).toBe(0);
  });

  it('/auth/me 도 익명 계정의 이메일을 싣지 않는다 — 굴린 토큰에도 없다', async () => {
    const body = await install();
    const res = await app().request(
      '/auth/me',
      { headers: { Authorization: `Bearer ${body.token}` } },
      env,
    );
    expect(res.status).toBe(200);
    const me = (await res.json()) as { token: string; user: { email: string | null; deletion_status: string } };
    expect(me.user.email).toBe('');
    expect(me.user.deletion_status).toBe('active');
    expect((await verifyAppJwt(me.token, SECRET)).email).toBeUndefined();
  });
});

describe('POST /auth/install/adopt', () => {
  it('옛 로그인 칸을 지우고 설치를 붙인다 — 애플·카카오 연결은 커밋 뒤에 끊는다', async () => {
    const res = await post('/auth/install/adopt', { install_id: INSTALL, platform: 'ios' }, await legacyToken());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; user: { id: string; email: string | null } };
    expect(body.user).toMatchObject({ id: LEGACY, email: '' });
    const claims = await verifyAppJwt(body.token, SECRET);
    expect(claims.sub).toBe(LEGACY);
    expect(claims.email).toBeUndefined();
    // 세대는 그대로다 — 같은 계정의 다른 기기도 자기 세션으로 adopt 를 부를 수 있어야 한다.
    expect(claims.epoch).toBe(0);

    const row = await db.execute({
      sql: `SELECT email, password_hash, google_id, apple_id, apple_refresh_token, kakao_id, token_epoch
            FROM users WHERE id = ?`,
      args: [LEGACY],
    });
    expect({ ...row.rows[0] }).toEqual({
      email: `${LEGACY}@anonymous.invalid`,
      password_hash: null,
      google_id: null,
      apple_id: null,
      apple_refresh_token: null,
      kakao_id: null,
      token_epoch: 0,
    });
    const installs = await db.execute(`SELECT install_hash, user_id, platform FROM app_installs`);
    expect(installs.rows.map((r) => ({ ...r }))).toEqual([
      { install_hash: sha256(INSTALL), user_id: LEGACY, platform: 'ios' },
    ]);

    // 지우기 전에 읽은 값으로, 지운 **뒤에** 끊었다.
    expect(revokeCalls).toEqual([{ token: 'apple-refresh-1', storedRefreshToken: null }]);
    expect(unlinkCalls).toEqual([{ adminKey: 'kakao-admin', kakaoId: '424242', storedKakaoId: null }]);

    // 같은 식별자로 /auth/install 을 부르면 그 계정이다.
    const again = await install();
    expect(again).toMatchObject({ created: false, user: { id: LEGACY, email: '' } });
  });

  it('다시 불러도 같은 답이다(멱등) — 끊을 연결이 없으니 다시 끊지 않는다', async () => {
    const token = await legacyToken();
    expect((await post('/auth/install/adopt', { install_id: INSTALL, platform: 'android' }, token)).status).toBe(200);
    const second = await post('/auth/install/adopt', { install_id: INSTALL, platform: 'android' }, token);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ user: { id: LEGACY, email: '' } });
    expect(revokeCalls).toHaveLength(1);
    expect(unlinkCalls).toHaveLength(1);
    expect(Number((await db.execute(`SELECT COUNT(*) AS n FROM app_installs`)).rows[0]?.n)).toBe(1);
  });

  it('식별자가 다른 살아 있는 계정에 붙어 있으면 409 INSTALL_ALREADY_LINKED — 아무것도 바꾸지 않는다', async () => {
    await db.execute({
      sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'android')`,
      args: [sha256(INSTALL), SOMEONE],
    });
    const res = await post('/auth/install/adopt', { install_id: INSTALL, platform: 'android' }, await legacyToken());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error_code: 'INSTALL_ALREADY_LINKED' });
    const row = await db.execute({ sql: `SELECT email, apple_refresh_token FROM users WHERE id = ?`, args: [LEGACY] });
    expect({ ...row.rows[0] }).toEqual({ email: 'legacy@example.com', apple_refresh_token: 'apple-refresh-1' });
    expect(revokeCalls).toEqual([]);
    expect(unlinkCalls).toEqual([]);
  });

  it('붙어 있던 계정이 탈퇴 유예면 떼어 내고 이 계정에 붙인다', async () => {
    await db.execute({
      sql: `UPDATE users SET deletion_status = 'pending_deletion' WHERE id = ?`,
      args: [SOMEONE],
    });
    await db.execute({
      sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'android')`,
      args: [sha256(INSTALL), SOMEONE],
    });
    const res = await post('/auth/install/adopt', { install_id: INSTALL, platform: 'android' }, await legacyToken());
    expect(res.status).toBe(200);
    const rows = await db.execute(`SELECT user_id FROM app_installs`);
    expect(rows.rows.map((r) => String(r.user_id))).toEqual([LEGACY]);
  });

  it('애플 연결 끊기가 실패해도 바꾸기는 되돌리지 않는다', async () => {
    revokeFails = true;
    const res = await post('/auth/install/adopt', { install_id: INSTALL, platform: 'ios' }, await legacyToken());
    expect(res.status).toBe(200);
    const row = await db.execute({ sql: `SELECT email, apple_refresh_token FROM users WHERE id = ?`, args: [LEGACY] });
    expect({ ...row.rows[0] }).toEqual({ email: `${LEGACY}@anonymous.invalid`, apple_refresh_token: null });
    expect(unlinkCalls).toHaveLength(1);
  });

  it('토큰이 없으면 401, 식별자가 틀리면 400 INSTALL_ID_INVALID', async () => {
    expect((await post('/auth/install/adopt', { install_id: INSTALL, platform: 'ios' })).status).toBe(401);
    const bad = await post('/auth/install/adopt', { install_id: 'x', platform: 'ios' }, await legacyToken());
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error_code: 'INSTALL_ID_INVALID' });
  });
});

describe('탈퇴 신청', () => {
  it('그 계정의 설치 행을 모두 지운다 — 다른 계정의 설치는 그대로다', async () => {
    await db.batch([
      { sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'android')`, args: [sha256(INSTALL), LEGACY] },
      { sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'ios')`, args: ['legacy-second', LEGACY] },
      { sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'ios')`, args: [sha256(OTHER_INSTALL), SOMEONE] },
    ]);
    const result = await requestAccountDeletion(db, LEGACY, new Date('2026-12-30T00:00:00.000Z'));
    expect(result.requested).toBe(true);
    const rows = await db.execute(`SELECT user_id FROM app_installs`);
    expect(rows.rows.map((r) => String(r.user_id))).toEqual([SOMEONE]);

    // 남은 식별자로 와도 새 계정이다(지운 계정을 되살리지 않는다).
    await db.execute({
      sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, 'android')`,
      args: [sha256(INSTALL), LEGACY],
    });
    const next = await install();
    expect(next.created).toBe(true);
    expect(next.user.id).not.toBe(LEGACY);
  });
});
