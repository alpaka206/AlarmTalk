import type { Context, Next } from 'hono';
import { matchedRoutes } from 'hono/route';

const SLOW_THRESHOLD_MS = 1000;
const VERY_SLOW_THRESHOLD_MS = 3000;

/**
 * 이 요청을 받은 **엔드포인트**의 등록 경로(`/voice/:id`). 로그를 경로별로 묶는 키다.
 * hono 5 는 `next()` 가 끝나면 현재 위치를 이 미들웨어로 되돌려 `routePath(c)` 가 `/*` 를 준다 — 그래서 걸린 경로 중
 * 요청 메서드로 등록된 마지막 것을 고른다(미들웨어는 메서드가 `ALL` 이라 빠진다). 없으면(404 등) null.
 */
function endpointRoute(c: Context): string | null {
  const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
  const routes = matchedRoutes(c).filter((r) => r.method === method);
  return routes.at(-1)?.path ?? null;
}

function perfCategory(ms: number): 'fast' | 'normal' | 'slow' | 'very_slow' {
  if (ms >= VERY_SLOW_THRESHOLD_MS) return 'very_slow';
  if (ms >= SLOW_THRESHOLD_MS) return 'slow';
  if (ms < 100) return 'fast';
  return 'normal';
}

export async function loggerMiddleware(c: Context, next: Next) {
  const requestId = crypto.randomUUID().slice(0, 8);
  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);

  const start = Date.now();
  const method = c.req.method;
  const path = c.req.path;
  const reqContentLength =
    parseInt(c.req.header('content-length') || '0', 10) || undefined;

  await next();

  const duration_ms = Date.now() - start;
  const status = c.res.status;
  const route = endpointRoute(c) ?? path;
  const resContentLength =
    parseInt(c.res.headers.get('content-length') || '0', 10) || undefined;
  const perf = perfCategory(duration_ms);

  const isSlow = duration_ms >= SLOW_THRESHOLD_MS;
  const isError = status >= 500;
  const isClientError = status >= 400 && status < 500;
  // eslint-disable-next-line no-console
  const logFn = isError || isSlow ? console.error : isClientError ? console.warn : console.log;

  logFn(
    JSON.stringify({
      rid: requestId,
      method,
      path,
      route,
      status,
      duration_ms,
      perf,
      req_bytes: reqContentLength,
      res_bytes: resContentLength,
      uid: (c.get('userId') as string | undefined) || undefined,
    }),
  );
}
