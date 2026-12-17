/**
 * 스크립트 공용 — 명령줄 인자와 `.dev.vars.*` 파일 읽기.
 *
 * 같은 파서가 스크립트마다 손으로 복사돼 아홉 벌이었다. 형식은 wrangler 의 `.dev.vars` 와 같다: 한 줄에 `KEY=VALUE`,
 * `#` 줄은 주석, 값 양끝의 같은 따옴표 한 쌍은 벗긴다. ⚠ **줄 단위**라 여러 줄 값(PEM 원문)은 담을 수 없다 — 한 줄에
 * `\n` 이스케이프로 넣는다(잘린 PEM 은 `sync-worker-secrets.ts` 가 따로 막는다).
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

/** `--name value` 또는 `--name=value`. 없으면 undefined. */
export function argValue(name: string, argv: readonly string[] = process.argv.slice(2)): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === name) return argv[i + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}

export function hasFlag(name: string, argv: readonly string[] = process.argv.slice(2)): boolean {
  return argv.includes(name);
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    out[line.slice(0, eq).trim()] = stripQuotes(line.slice(eq + 1));
  }
  return out;
}

/** 파일이 없으면 던진다. */
export function loadEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) throw new Error(`Env file not found: ${path}`);
  return parseEnvText(readFileSync(path, 'utf8'));
}

/** 파일에서 키 하나 — 파일이 없거나 값이 비면 undefined. */
export function readEnvVar(path: string, key: string): string | undefined {
  if (!existsSync(path)) return undefined;
  return parseEnvText(readFileSync(path, 'utf8'))[key] || undefined;
}

/** 운영 R2 버킷(`wrangler.toml` 의 `[[env.production.r2_buckets]]`). */
export const PROD_R2_BUCKET = 'voice-alarm-voices-prod';

/**
 * 대상이 **운영**으로 보이면 그 이유를, 아니면 null 을 돌려준다 — 데이터를 지우는 스크립트의 안전장치.
 * ⚠ 운영 DB 전체 초기화는 하지 않는다(CLAUDE.md 「배포 / 환경」). 운영 DB 주소는 저장소에 없어(비밀) 이름으로만 가른다:
 * 파일 이름·`ENVIRONMENT`·버킷·DB 주소에 `prod` 가 있으면 운영으로 본다. 값은 돌려주는 문장에 싣지 않는다.
 */
export function prodTargetReason(target: {
  envFile: string;
  env: Record<string, string | undefined>;
}): string | null {
  if (/prod/i.test(basename(target.envFile))) return 'env file name contains "prod"';
  const environment = target.env.ENVIRONMENT?.trim().toLowerCase();
  if (environment === 'production' || environment === 'prod') return 'ENVIRONMENT is production';
  const bucket = target.env.R2_BUCKET?.trim();
  if (bucket && (bucket === PROD_R2_BUCKET || /prod/i.test(bucket))) return 'R2_BUCKET looks like production';
  if (/prod/i.test(target.env.TURSO_DATABASE_URL ?? '')) return 'TURSO_DATABASE_URL looks like production';
  return null;
}
