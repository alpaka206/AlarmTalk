/**
 * **한국 시각(KST, UTC+9) 계산의 한 곳.** 직접 입력 월 한도·광고 보상 월·합성 장부의 날·관리자 차트의 날과 달·광고 알림
 * 시간대가 모두 같은 달력을 쓴다 — 오프셋과 자르는 자리를 파일마다 손으로 쓰지 않는다. 한국은 서머타임이 없어 고정
 * 오프셋이면 된다.
 */
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 그 순간의 KST 벽시계 — 돌려준 Date 의 `getUTC*()` 가 KST 값이다(시각 비교에 쓰지 말 것). */
export function kstWallClock(now: Date | number): Date {
  return new Date((typeof now === 'number' ? now : now.getTime()) + KST_OFFSET_MS);
}

/** KST 날짜 `YYYY-MM-DD`. */
export function kstDay(now: Date | number): string {
  return kstWallClock(now).toISOString().slice(0, 10);
}

/** KST 달 `YYYY-MM`. */
export function kstMonth(now: Date | number): string {
  return kstWallClock(now).toISOString().slice(0, 7);
}

/** KST 시(0~23). */
export function kstHour(now: Date | number): number {
  return kstWallClock(now).getUTCHours();
}

/** SQL 의 지금 KST 달 `YYYY-MM` — 고정 조각이라 그대로 끼워 넣는다(값이 아니다). */
export const KST_MONTH_SQL = "strftime('%Y-%m', 'now', '+9 hours')";
