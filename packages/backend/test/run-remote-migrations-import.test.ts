// `scripts/run-remote-migrations.ts` 는 마지막 마이그레이션 id 를 `migrationMaxId()` 로 센다 — migrations.ts 를 직접 불러온다.
// CI(Deploy Backend)는 그 스크립트를 번들 없이 `node --experimental-strip-types` 로 돌리므로, migrations.ts 가 확장자 없는
// 값 import 를 하나라도 얻으면 배포 뒤 마이그레이션 단계가 모듈을 못 찾고 죽는다. 타입 import 만 허용한다(실행 때 지워진다).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrationMaxId, migrations } from '../src/lib/migrations';

describe('run-remote-migrations 가 불러오는 migrations.ts', () => {
  it('값 import 가 없다 — 타입 import 만 있다', () => {
    const source = readFileSync(join(__dirname, '..', 'src', 'lib', 'migrations.ts'), 'utf-8');
    const imports = source.split('\n').filter((line) => /^import\s/.test(line));
    expect(imports.length).toBeGreaterThan(0);
    for (const line of imports) expect(line).toMatch(/^import type\s/);
  });

  it('migrationMaxId 는 마지막 id 다', () => {
    expect(migrationMaxId()).toBe(Math.max(...migrations.map((m) => m.id)));
  });

  it('스크립트는 정규식이 아니라 그 함수를 쓴다', () => {
    const script = readFileSync(
      join(__dirname, '..', 'scripts', 'run-remote-migrations.ts'),
      'utf-8',
    );
    expect(script).toMatch(/import \{ migrationMaxId \} from '\.\.\/src\/lib\/migrations\.ts'/);
  });
});
