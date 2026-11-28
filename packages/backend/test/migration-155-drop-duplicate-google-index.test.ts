import { describe, it, expect } from 'vitest';
import { createClient } from '@libsql/client';
import { runMigrations, runMigrationsRange } from '../src/lib/migrations';

// #155 — 겹친 구글 로그인 색인을 지워도 google_id 의 고유 제약(칸 정의의 UNIQUE → 자동 색인)은 남아야 한다.
describe('#155 — idx_users_google_id 를 지워도 google_id 는 여전히 고유하다', () => {
  it('새 DB: 색인은 없고 같은 google_id 두 번째 가입은 막히며, google_id 가 없는 계정은 여럿 들어간다', async () => {
    const db = createClient({ url: ':memory:' });
    await runMigrations(db);
    const idx = await db.execute(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_users_google_id'`);
    expect(idx.rows).toEqual([]);
    await db.execute(`INSERT INTO users (id, email, google_id) VALUES ('u-1', 'a@example.com', 'g-1')`);
    await expect(db.execute(`INSERT INTO users (id, email, google_id) VALUES ('u-2', 'b@example.com', 'g-1')`)).rejects.toThrow(
      /UNIQUE/i,
    );
    await db.execute(`INSERT INTO users (id, email) VALUES ('u-3', 'c@example.com')`);
    await db.execute(`INSERT INTO users (id, email) VALUES ('u-4', 'd@example.com')`);
    db.close();
  });

  it('옛 DB(1..154)에서 돌리면 색인만 사라지고, 다시 돌려도 지나간다', async () => {
    const db = createClient({ url: ':memory:' });
    await runMigrationsRange(db, 1, 154);
    const before = await db.execute(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_users_google_id'`);
    expect(before.rows).toHaveLength(1);
    expect(await runMigrationsRange(db, 155, 155)).toEqual(['155_drop-duplicate-users-google-id-index']);
    const after = await db.execute(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_users_google_id'`);
    expect(after.rows).toEqual([]);
    await db.execute(`DELETE FROM _migrations WHERE id = 155`);
    expect(await runMigrationsRange(db, 155, 155)).toEqual(['155_drop-duplicate-users-google-id-index']);
    db.close();
  });
});
