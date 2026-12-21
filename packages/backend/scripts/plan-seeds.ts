/**
 * 고정 플랜 행 — `src/lib/migrations.ts` 가 심은 UUID 와 같다(무료·개인 둘뿐 — 커플·가족 행은 마이그레이션 #131 이 지웠다).
 * 스크립트가 쓰는 유일한 사본이다 — `reset-test-data.ts`(다시 심기)·`apply-dev-plan.ts`(개인 구독)가 여기서 가져간다.
 */
export const FREE_PLAN_ID = '70000000-0000-4000-8000-000000000001';
export const PERSONAL_PLAN_ID = '70000000-0000-4000-8000-000000000002';

/** `[id, key, name, plan_type, period_days, price_krw, is_active]` */
export const PLAN_SEEDS: ReadonlyArray<readonly [string, string, string, string, number, number, number]> = [
  [FREE_PLAN_ID, 'free', '무료', 'free', 36500, 0, 1],
  [PERSONAL_PLAN_ID, 'personal', '플러스', 'personal', 30, 3900, 1],
];
