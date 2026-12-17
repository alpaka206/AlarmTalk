/**
 * 테스트 데이터 일괄 초기화 스크립트.
 *
 * 1. Turso(libsql) DB 의 모든 사용자 테이블을 비운다 (메타/마이그레이션 테이블은 제외).
 * 2. R2 버킷(voice-alarm-voices) 의 객체를 모두 삭제한다 (wrangler 가 PATH 에 있을 때만).
 *
 * 환경변수:
 *   TURSO_DATABASE_URL, TURSO_AUTH_TOKEN  → --env-file 값에서 자동 로드 (기본: .dev.vars.dev)
 *   R2_BUCKET (선택, 기본값 voice-alarm-voices)
 *
 * ⚠ **운영에는 돌지 않는다** — 파일 이름·ENVIRONMENT·버킷·DB 주소에 `prod` 가 보이면 거절한다(`prodTargetReason`).
 *   지우기 전 확인은 대화형 터미널에서 묻거나 `--yes` 로만 넘긴다(CI 라고 저절로 넘기지 않는다).
 *
 * 사용:
 *   npm run reset:test-data --workspace=backend
 *   (또는 packages/backend 에서: npm run reset:test-data)
 */

import { createClient } from '@libsql/client';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { argValue, hasFlag, loadEnvFile, prodTargetReason } from './env-file.ts';
import { PLAN_SEEDS } from './plan-seeds.ts';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = resolve(SCRIPT_DIR, '..');

const DEV_VARS = resolve(BACKEND_DIR, argValue('--env-file') ?? '.dev.vars.dev');

const PROTECTED_TABLES = new Set<string>([
  '_litestream_seq',
  '_litestream_lock',
]);

async function confirm(message: string): Promise<boolean> {
  // CI 라고 저절로 '예' 하지 않는다 — 지우는 일은 사람이 `--yes` 로 명시할 때만 묻지 않고 간다. 대화형 터미널이 아니면 거절한다.
  if (hasFlag('--yes')) return true;
  if (!stdin.isTTY) return false;
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const answer = (await rl.question(`${message} [y/N] `)).trim().toLowerCase();
  rl.close();
  return answer === 'y' || answer === 'yes';
}

async function clearDatabase(url: string, authToken: string): Promise<void> {
  const client = createClient({ url, authToken });
  const list = await client.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\'",
  );
  const tables = list.rows
    .map((r) => String(r['name']))
    .filter((name) => !PROTECTED_TABLES.has(name));

  if (tables.length === 0) {
    console.log('  (no user tables found — nothing to clear)');
    return;
  }
  console.log(`  → tables to clear (${tables.length}): ${tables.join(', ')}`);

  // 외래키 무시하고 일괄 삭제. (libsql remote 는 PRAGMA 제한 있을 수 있어 try)
  try {
    await client.execute('PRAGMA foreign_keys = OFF');
  } catch {
    /* ignore — turso remote 에서는 거부될 수 있음 */
  }

  for (const t of tables) {
    try {
      const res = await client.execute(`DELETE FROM "${t}"`);
      console.log(`  ✓ ${t} (rows=${res.rowsAffected})`);
    } catch (err) {
      console.warn(`  ✗ ${t}: ${(err as Error).message}`);
    }
  }

  // 시드 데이터 재주입 — _migrations ledger 는 보존하므로 직접 다시 채워둔다.
  await reseedPlans(client);
}

async function reseedPlans(client: ReturnType<typeof createClient>): Promise<void> {
  for (const args of PLAN_SEEDS) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO plans (id, key, name, plan_type, period_days, price_krw, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [...args],
    });
  }
  console.log(`  ↻ reseeded plans (${PLAN_SEEDS.length} rows)`);
}

async function clearR2Bucket(bucket: string, env: Record<string, string | undefined>): Promise<void> {
  // 우선 cloudflare REST API 시도 (한 번에 일괄 삭제 가능).
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = env.CLOUDFLARE_API_TOKEN;
  if (accountId && apiToken) {
    await clearR2BucketViaApi(bucket, accountId, apiToken);
    return;
  }

  // 폴백: 자동화 불가. wrangler v4 에는 r2 object list 가 없어 일괄 삭제 CLI 가 부재.
  console.log('  R2 자동 정리를 건너뜁니다 — 다음 중 하나로 직접 비워 주세요:');
  console.log('    1) Cloudflare 대시보드 → R2 → 대상 버킷에서 일괄 삭제');
  console.log('    2) --env-file 값에 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN');
  console.log('       (R2 Read+Write) 추가 후 본 스크립트 재실행');
  void bucket; // bucket 이름은 환경변수에서 오므로 평문 로그 회피.
}

async function clearR2BucketViaApi(bucket: string, accountId: string, apiToken: string): Promise<void> {
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${bucket}/objects`;
  let cursor: string | undefined;
  let total = 0;
  do {
    const url = cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiToken}` } });
    if (!res.ok) {
      console.warn(`  ✗ list failed: ${res.status} ${await res.text()}`);
      return;
    }
    const json = (await res.json()) as {
      result?: Array<{ key: string }>;
      result_info?: { cursor?: string };
    };
    const objects = json.result ?? [];
    for (const o of objects) {
      const delRes = await fetch(`${base}/${encodeURIComponent(o.key)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      if (delRes.ok) {
        console.log(`  ✓ ${o.key}`);
        total += 1;
      } else {
        console.warn(`  ✗ ${o.key}: ${delRes.status}`);
      }
    }
    cursor = json.result_info?.cursor && json.result_info.cursor.length > 0 ? json.result_info.cursor : undefined;
  } while (cursor);
  if (total === 0) console.log('  (R2 bucket is already empty)');
}

function refuseProd(target: Parameters<typeof prodTargetReason>[0]): void {
  const reason = prodTargetReason(target);
  if (reason) throw new Error(`Refusing to reset a production target (${reason}). This script is for dev only.`);
}

async function main(): Promise<void> {
  // ⚠ **운영은 지우지 않는다**(CLAUDE.md 「배포 / 환경」 — 운영 DB 전체 초기화 금지). `--yes` 로도 넘지 못한다.
  //   파일 이름은 열기 전에, 값은 읽은 뒤에 본다.
  refuseProd({ envFile: DEV_VARS, env: process.env });
  const env = { ...loadEnvFile(DEV_VARS), ...process.env };
  refuseProd({ envFile: DEV_VARS, env });
  const tursoUrl = env.TURSO_DATABASE_URL;
  const tursoToken = env.TURSO_AUTH_TOKEN;
  if (!tursoUrl || !tursoToken) {
    throw new Error('TURSO_DATABASE_URL / TURSO_AUTH_TOKEN missing — check --env-file');
  }
  const bucket = env.R2_BUCKET ?? 'voice-alarm-voices';

  console.log('Reset target:');
  console.log('  DB     : (configured via TURSO_DATABASE_URL)');
  console.log('  R2     : (configured via R2_BUCKET, default voice-alarm-voices)');
  console.log('');

  if (!(await confirm('This will WIPE all user data. Continue?'))) {
    console.log('aborted.');
    process.exit(1);
  }

  console.log('\n[1/2] Clearing DB tables...');
  await clearDatabase(tursoUrl, tursoToken);

  console.log('\n[2/2] Clearing R2 bucket...');
  await clearR2Bucket(bucket, env);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
