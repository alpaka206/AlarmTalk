import { describe, expect, it } from 'vitest';
import { getDB } from '../src/lib/db';
import type { Env } from '../src/types';

// ⚠ 요청끼리 클라이언트를 나눠 쓰면 안 된다(2026-12-29 운영 장애 — `src/lib/db.ts` 주석). 끊긴 요청이 libsql 의
// 동시 실행 자리(20)를 영영 붙잡아, 그 isolate 의 모든 DB 호출이 멈췄다.
describe('getDB', () => {
  it('부를 때마다 새 클라이언트를 준다 — 모듈에 하나를 두고 요청끼리 나눠 쓰지 않는다', () => {
    const env = { TURSO_DATABASE_URL: 'libsql://example.turso.io', TURSO_AUTH_TOKEN: 't' } as Env;
    const a = getDB(env);
    const b = getDB(env);
    expect(a).not.toBe(b);
  });
});
