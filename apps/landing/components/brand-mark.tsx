type Props = {
  size?: number;
  className?: string;
  /** 옆에 워드마크가 있으면 "" 로 넘긴다 — 이름을 두 번 읽지 않게. */
  alt?: string;
};

/**
 * 공식 앱 아이콘(`public/brand-icon.png`, 256px 정사각·모서리 없음)을 그대로 쓴다.
 *
 * 헤더·푸터는 32px 로 그리므로 2배 화면까지 덮는 64px 사본(`public/brand-icon-64.png`, 같은 그림을 sips 로 줄인 것)을
 * 쓴다. 32px 자리에 256px(32KB)를 받으면 첫 화면이 아이콘 하나에 8배 픽셀을 내려받는다(React 가 이 이미지를
 * 미리 불러오기(preload)까지 한다). 32px 보다 크게 그릴 때만 원본을 쓴다. 아이콘을 바꾸면 사본도 다시 만든다.
 *
 * 모서리는 여기서 **한 번만** 깎는다 — 스토어가 아이콘에 씌우는 마스크와 같은 비율(약 22%)
 * 이라, 헤더·푸터 어디에 놓아도 스토어 목록의 아이콘과 같은 모양으로 읽힌다. 호출부에서
 * `rounded-*` 를 덧대지 말 것(두 번 깎이면 비율이 어긋난다). 이 반경은 앱 `Waker*Shape`
 * 토큰이 아니라 아이콘 마스크 비율이다 — 원형 아바타(`CircleShape`)와 같은 예외다.
 */
export function BrandMark({ size = 36, className, alt = "AlarmTalk" }: Props) {
  return (
    <img
      src={size <= 32 ? "/brand-icon-64.png" : "/brand-icon.png"}
      alt={alt}
      width={size}
      height={size}
      className={className}
      style={{ display: "block", borderRadius: Math.round(size * 0.22) }}
    />
  );
}
