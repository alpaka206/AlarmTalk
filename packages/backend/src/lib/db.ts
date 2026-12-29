import { createClient, type Client } from '@libsql/client/web';
import type { Env } from '../types';
import { runMigrations } from './migrations';
import { withTransientReadRetry } from './turso-retry';

/**
 * Turso 클라이언트를 **부를 때마다 새로** 만든다. 읽기는 게이트웨이 실패에서 다시 시도한다
 * (`withTransientReadRetry` — 왜 읽기만인지는 그 주석). HTTP 요청·cron 이 같은 것을 쓴다.
 *
 * ⚠ **모듈 변수에 하나를 두고 요청끼리 나눠 쓰지 말 것**(2026-12-29 운영 장애). libsql 클라이언트에는 동시 실행을
 *   20개로 묶는 대기열(`promise-limit`)이 들어 있다. 워커는 요청이 끊기면(느린 모바일망에서 앱이 연결을 닫으면)
 *   그 요청의 Promise 를 버린다. 그 요청이 잡고 있던 자리는 그래서 **영영 돌아오지 않는다.** 스무 자리가 다 차면
 *   그 isolate 의 모든 DB 호출이 줄만 서고, 런타임은 1ms 만에 "코드가 멈췄다"며 500 을 낸다. isolate 가 사는 동안
 *   계속 그렇다. 다카(DAC)에서 끊긴 요청 39건 뒤 한 사용자의 `/auth/me`·`/push/register` 가 75분 동안 전부 500 이었다
 *   (Sentry ANDROID-25). 한 기기가 동시에 20개를 넘게 보내도 같다. 줄 선 호출이 **다른 요청의 맥락에서** 시작되고,
 *   그 요청이 끝나면 함께 멈춘다(12/24 iOS 클립 32개 동시 받기, IOS-A).
 *   만드는 비용은 객체 몇 개뿐이다. 웹 클라이언트는 연결을 붙잡지 않고 실행마다 fetch 한다.
 */
export function getDB(env: Env): Client {
  return withTransientReadRetry(
    createClient({
      url: env.TURSO_DATABASE_URL,
      authToken: env.TURSO_AUTH_TOKEN,
    }),
  );
}

export async function initDB(env: Env) {
  const db = getDB(env);
  await runMigrations(db);
}
