/**
 * 바깥 서비스(애플·구글·결제·푸시·메일·공휴일·AdMob) 호출에 거는 시간 상한.
 *
 * 상한이 없으면 상대가 느릴 때 워커가 플랫폼에 끊길 때까지 붙잡혀, 결제 확정 같은 경로가 반쯤 끝난 채 남는다.
 * 넘기면 `fetch` 가 `TimeoutError` 로 거부된다 — 각 호출부의 기존 실패 처리(재시도·5xx)가 그대로 받는다.
 * 합성(ElevenLabs)·날씨·카카오는 자기 상한을 따로 둔다.
 */
export const EXTERNAL_FETCH_TIMEOUT_MS = 15_000;

export function externalTimeout(ms: number = EXTERNAL_FETCH_TIMEOUT_MS): AbortSignal {
  return AbortSignal.timeout(ms);
}
