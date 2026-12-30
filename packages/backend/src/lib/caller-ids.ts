/** IN 절 플레이스홀더 — 값 개수만큼 `?` 를 만든다(값은 반드시 args 로 바인딩). */
export function inPlaceholders(values: readonly unknown[]): string {
  return values.map(() => '?').join(', ');
}
