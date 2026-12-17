/**
 * 스크립트 공용 — `.dev.vars.*` 값으로 Turso 에 연결한다.
 *
 * "파일 읽기 → TURSO_* 확인 → createClient" 가 스크립트마다 손으로 복사돼 다섯 벌이었다(검사가 있는 것도, `!` 로 넘기는
 * 것도 있었다). 여기 하나로 모은다.
 *
 * ⚠ **`env-file.ts` 에 넣지 말 것.** 그 파일은 esbuild 로 묶는 시청본·비용 스크립트(`prerender-stock-preview.ts` 등)와
 * CI 배포의 `run-remote-migrations.ts` 도 가져다 쓴다 — 거기서 `@libsql/client`(네이티브 바인딩)를 끌어오면 묶음이
 * 깨지거나 쓰지도 않는 모듈을 싣는다.
 */
import { createClient, type Client } from '@libsql/client';
import { loadEnvFile } from './env-file.ts';

/** 이미 읽은 값으로 연다. 주소나 토큰이 없으면 던진다(`source` 는 어디서 읽었는지 — 오류 문장용, 값은 싣지 않는다). */
export function openTurso(env: Record<string, string | undefined>, source: string): Client {
  const url = env.TURSO_DATABASE_URL;
  const authToken = env.TURSO_AUTH_TOKEN;
  if (!url || !authToken)
    throw new Error(`TURSO_DATABASE_URL / TURSO_AUTH_TOKEN 이 ${source} 에 없음`);
  return createClient({ url, authToken });
}

/**
 * 파일을 읽어 연다. 읽은 값(`env`)도 돌려준다 — R2 버킷처럼 다른 값이 필요한 스크립트용.
 *
 * - `overrides`: 파일 값 위에 덮는다(`reset-test-data.ts` 는 셸 환경이 파일을 이긴다).
 * - `beforeOpen`: 값을 읽은 뒤·연결하기 **전에** 부른다 — 운영 거절 같은 안전장치를 여기 건다.
 */
export function openTursoFromEnvFile(
  path: string,
  options: {
    overrides?: Record<string, string | undefined>;
    beforeOpen?: (env: Record<string, string | undefined>) => void;
  } = {},
): { db: Client; env: Record<string, string | undefined> } {
  const env: Record<string, string | undefined> = { ...loadEnvFile(path), ...options.overrides };
  options.beforeOpen?.(env);
  return { db: openTurso(env, path), env };
}
