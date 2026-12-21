// 스크립트의 Turso 연결(`scripts/turso-env.ts`) — 다섯 벌이던 "파일 읽기 → TURSO_* 확인 → createClient" 를 모은 것.
// 지켜야 할 것: 주소·토큰이 없으면 연결 전에 던진다, 덮어쓰기는 파일 값을 이긴다, 안전장치(beforeOpen)는 연결 전에 돈다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTurso, openTursoFromEnvFile } from '../scripts/turso-env';

const dirs: string[] = [];
function envFile(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'turso-env-'));
  dirs.push(dir);
  const path = join(dir, '.dev.vars.test');
  writeFileSync(path, text);
  return path;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('scripts/turso-env', () => {
  it('주소나 토큰이 없으면 던진다', () => {
    expect(() => openTurso({ TURSO_DATABASE_URL: 'file::memory:' }, 'x')).toThrow(
      /TURSO_AUTH_TOKEN/,
    );
    expect(() => openTurso({ TURSO_AUTH_TOKEN: 't' }, 'x')).toThrow(/TURSO_DATABASE_URL/);
  });

  it('파일 값 위에 덮어쓰기를 얹고, 연결 전에 beforeOpen 을 부른다', async () => {
    const path = envFile(
      'TURSO_DATABASE_URL=file::memory:\nTURSO_AUTH_TOKEN=t\nR2_BUCKET=from-file\n',
    );
    const seen = vi.fn();
    const { db, env } = openTursoFromEnvFile(path, {
      overrides: { R2_BUCKET: 'from-shell' },
      beforeOpen: seen,
    });
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ R2_BUCKET: 'from-shell' }));
    expect(env.R2_BUCKET).toBe('from-shell');
    expect((await db.execute('SELECT 1 AS one')).rows[0]?.one).toBe(1);
    db.close();
  });

  it('beforeOpen 이 던지면 연결하지 않는다(운영 거절)', () => {
    const path = envFile('TURSO_DATABASE_URL=file::memory:\nTURSO_AUTH_TOKEN=t\n');
    expect(() =>
      openTursoFromEnvFile(path, {
        beforeOpen: () => {
          throw new Error('Refusing to reset a production target');
        },
      }),
    ).toThrow(/Refusing/);
  });
});
