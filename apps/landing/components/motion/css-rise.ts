import type { CSSProperties } from "react";

/**
 * 첫 화면 제목·리드용 CSS 진입(`.css-rise`, globals.css)의 순서. i 번째 항목의 `--rise-delay` 를 돌려준다.
 *
 * 왜 motion 이 아니라 CSS 인가: motion 의 진입은 하이드레이션 전까지 opacity 0 을 정적 HTML 에 굽는다. 접히는 선
 * 위의 H1·리드가 스크립트를 다 받을 때까지 안 보였다. CSS 애니메이션은 첫 페인트와 함께 돌고, JS 가 없어도 끝난다.
 * 기본값(0.05s 에서 0.07s 간격)은 예전 `RevealGroup` 의 delay·stagger 그대로다.
 */
export function riseDelay(i: number, base = 0.05, stagger = 0.07): CSSProperties {
  return { "--rise-delay": `${(base + i * stagger).toFixed(2)}s` } as CSSProperties;
}
