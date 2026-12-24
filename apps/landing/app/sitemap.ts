import type { MetadataRoute } from "next";
import { routing } from "@/i18n/routing";
import { indexedLocales, languageAlternates, localeUrl } from "@/lib/site";

// contact 는 스토어 지원 URL 로만 살아 있는 비공개 페이지라 사이트맵에 넣지 않는다.
const PAGES = [
  "",
  "pricing",
  "faq",
  "guide/recorded-voice-alarm",
  "privacy",
  "terms",
  "account-deletion",
] as const;

export const dynamic = "force-static";

// 날짜·changeFrequency·priority 는 싣지 않는다. 빌드 시각을 lastmod 로 넣으면 글을 안 고친 배포에도 전부 바뀌어
// 구글이 그 값을 믿지 않게 되고, 나머지 둘은 구글이 읽지 않는다(2026-12-24 검색 노출 진단).
export default function sitemap(): MetadataRoute.Sitemap {
  // ko 는 접두사 없이 루트(/, /privacy/ …), en·ja 는 /en, /ja 접두사. (localeUrl 가 처리)
  // 법무 문서처럼 한국어로만 있는 페이지의 en·ja 주소는 noindex 라 넣지 않는다(`indexedLocales`).
  return routing.locales.flatMap((locale) =>
    PAGES.filter((page) => indexedLocales(page).includes(locale)).map((page) => ({
      url: localeUrl(locale, page),
      alternates: { languages: languageAlternates(page, localeUrl) },
    })),
  );
}
