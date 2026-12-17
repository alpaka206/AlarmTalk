import { FORTUNE_BIRTH_DATE_RE } from '@alarmtalk/shared';

/**
 * 달력 날짜 `YYYY-MM-DD`(형식만 — 있는 날인지는 보지 않는다). shared 의 생년월일 정규식과 같은 형식이라 그것을 쓴다 —
 * 두 벌로 두면 한쪽만 고쳐진다.
 */
export const DATE_RE = FORTUNE_BIRTH_DATE_RE;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 목록 한 쪽의 상한(CLAUDE.md 「페이지네이션 상한」 — 신규 리스트 엔드포인트 필수). */
export const PAGE_LIMIT_MAX = 100;

/**
 * 페이지 값 자르기 — `limit` 은 1~100(0·숫자 아님이면 `defaultLimit`), `offset` 은 0 이상. 소수는 버린다.
 */
export function clampPage(limit: number, offset: number, defaultLimit = 50): { limit: number; offset: number } {
  return {
    limit: Math.min(Math.max(Math.trunc(limit) || defaultLimit, 1), PAGE_LIMIT_MAX),
    offset: Math.max(Math.trunc(offset) || 0, 0),
  };
}

/** 쿼리 문자열의 `limit`·`offset`(없으면 50·0)을 `clampPage` 로 자른다. */
export function parsePageParams(limit: string | undefined, offset: string | undefined): { limit: number; offset: number } {
  return clampPage(parseInt(limit || '50', 10), parseInt(offset || '0', 10));
}
