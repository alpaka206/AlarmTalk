/**
 * 헤더와 모바일 메뉴가 함께 쓰는 링크 목록. 라벨과 도착지를 맞춘다 — 기능만 홈 안의 앵커이고
 * 나머지는 각자 페이지다. `key` 는 `nav` 네임스페이스의 번역 키.
 */
export const NAV_LINKS = [
  { href: "/#how", key: "features" },
  { href: "/pricing", key: "pricing" },
  { href: "/faq", key: "faq" },
] as const;

/**
 * 현재 페이지(경로가 href 로 시작)인가. 앵커(`/#how`)는 홈의 한 구간이라 강조하지 않는다 —
 * 홈에서 '기능' 이 켜져 있으면 다른 구간에 있어도 거짓이다.
 */
export function isActive(pathname: string, href: string): boolean {
  if (href.startsWith("/#")) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}
