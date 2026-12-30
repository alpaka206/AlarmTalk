import type { Metadata } from "next";
import { routing, type Locale } from "@/i18n/routing";

const DEFAULT_SITE_URL = "https://alarm-talk.com";

// 환경변수에 경로가 섞여 들어오면(`https://…/ko` 등) sitemap/canonical 전체가
// `/ko/ko/` 같은 존재하지 않는 URL로 생성되므로 origin만 취한다.
function resolveSiteUrl(raw: string | undefined): string {
  if (!raw) return DEFAULT_SITE_URL;
  try {
    const url = new URL(raw);
    if (url.pathname !== "/" || url.search || url.hash) {
      console.warn(
        `[site] NEXT_PUBLIC_SITE_URL 은 origin 만 허용합니다. "${raw}" → "${url.origin}" 으로 보정합니다.`,
      );
    }
    return url.origin;
  } catch {
    console.warn(
      `[site] NEXT_PUBLIC_SITE_URL "${raw}" 이 유효한 URL 이 아니라 기본값 ${DEFAULT_SITE_URL} 을 사용합니다.`,
    );
    return DEFAULT_SITE_URL;
  }
}

export const SITE_URL = resolveSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);

export const SITE_NAME = "AlarmTalk";

/**
 * 언어별 서비스 이름 — 두 스토어 앱 이름의 앞부분과 같다(알람톡 / AlarmTalk / アラームトーク).
 * 제목 끝·공유 카드·구조화 데이터의 이름은 이것을 쓴다. 구글이 '알람톡' 을 카카오 '알림톡' 의 오타로 보는 일이 있어
 * 한 이름을 여러 곳에서 똑같이 알려야 한다(2026-12-24 검색 노출 진단). `SITE_NAME` 은 PWA 매니페스트용으로 남긴다.
 */
export const BRAND_NAME: Record<Locale, string> = {
  ko: "알람톡",
  en: "AlarmTalk",
  ja: "アラームトーク",
};

/**
 * 로케일·페이지에 대응하는 공개 경로(항상 trailing slash).
 * 기본 로케일(ko)은 접두사 없이 루트로: localePath("ko") → "/", localePath("ko","privacy") → "/privacy/".
 * 그 외: localePath("en","privacy") → "/en/privacy/".
 * canonical/hreflang 은 이 경로를 그대로 쓰고, 절대 URL 이 필요하면 localeUrl 을 쓴다.
 */
export function localePath(locale: string, page = ""): string {
  const seg = page ? `${page}/` : "";
  return locale === routing.defaultLocale
    ? `/${seg}`
    : `/${locale}/${seg}`;
}

/** localePath 의 절대 URL(SITE_URL 접두). og:url, JSON-LD, sitemap 용. */
export function localeUrl(locale: string, page = ""): string {
  return `${SITE_URL}${localePath(locale, page)}`;
}

/**
 * 본문이 한국어로만 있는 페이지(법무 문서·안내 글). 사이트맵과 hreflang 에는 ko 주소만 넣는다 — noindex 페이지를
 * 사이트맵·hreflang 으로 내밀면 Search Console 이 '제출했는데 noindex' 로 보고한다(2026-10-16).
 *
 * en·ja 주소는 만들지 않고(`koOnlyStaticParams`) `vercel.json` 이 ko 주소로 308 리디렉트한다(2026-12-30). 예전에는 같은
 * 한국어 본문을 en·ja 주소에도 noindex 로 내보냈는데, 푸터가 그 주소로 이어 색인되지 않는 사본으로 사람과 크롤러를 보냈다.
 * 여기에 페이지를 더하면 `vercel.json` 의 리디렉트도 함께 더한다.
 */
const KO_ONLY_PAGES: ReadonlySet<string> = new Set(["privacy", "terms", "guide/recorded-voice-alarm"]);

/** 한국어로만 있는 페이지의 `generateStaticParams` — ko 한 벌만 만든다(en·ja 주소는 리디렉트). */
export function koOnlyStaticParams(): { locale: string }[] {
  return [{ locale: routing.defaultLocale }];
}

/** 그 페이지가 실제로 색인을 받는 로케일들. */
export function indexedLocales(page = ""): readonly string[] {
  return KO_ONLY_PAGES.has(page) ? [routing.defaultLocale] : routing.locales;
}

/**
 * hreflang(alternates.languages) 맵 — 색인하는 로케일 + x-default(ko).
 * 메타데이터는 경로(`localePath`, 기본값), 사이트맵은 절대 URL(`localeUrl`)을 넘긴다.
 */
export function languageAlternates(
  page = "",
  toHref: (locale: string, page: string) => string = localePath,
): Record<string, string> {
  return {
    ...Object.fromEntries(indexedLocales(page).map((l) => [l, toHref(l, page)])),
    "x-default": toHref(routing.defaultLocale, page),
  };
}

/**
 * 스토어 링크 — 두 곳 다 **앱과 백엔드가 쓰는 식별자 그대로**다.
 *
 * - Google Play: 패키지명 `com.alarmtalk.app`.
 * - App Store: App Store Connect 앱 레코드의 Apple ID `6799711245`
 *   (`packages/backend/src/lib/app-version.ts` 의 `IOS.storeUrl` 과 같은 값).
 *   2026-09-15 심사 제출 — 배지는 기본으로 **링크가 살아 있다**(게재 승인 즉시 열리게).
 *   다시 '곧 출시' 로 내려야 하면 `NEXT_PUBLIC_APP_STORE_LIVE=0` 을 켠다.
 *
 * ⚠ **환경변수로 덮지 않는다**(2026-10-16). 예전에는 `NEXT_PUBLIC_GOOGLE_PLAY_URL`·`NEXT_PUBLIC_APP_STORE_URL` 이
 * 덮을 수 있었는데, 배포 환경에 시험값 "test" 가 들어가 운영의 모든 페이지에서 두 배지가 `href="test"` 로 죽어
 * 있었다(Search Console 의 `/en/faq/test` 404 로 드러났다). 주소는 앱 식별자 그대로라 바뀔 일이 없다 — 바뀌면 여기를 고친다.
 */
export const STORE_LINKS = {
  googlePlay: "https://play.google.com/store/apps/details?id=com.alarmtalk.app",
  appStore: "https://apps.apple.com/app/id6799711245",
} as const;

/** App Store 배지가 링크로 사는가. 기본 켜짐 — `NEXT_PUBLIC_APP_STORE_LIVE=0` 으로만 끈다. */
export const APP_STORE_LIVE = process.env.NEXT_PUBLIC_APP_STORE_LIVE !== "0";

/**
 * OG·트위터 카드 이미지. `app/opengraph-image.png` 파일 규약은 `app/page.tsx` 한 곳에만 붙고
 * `[locale]`·`(ko)` 아래 라우트에는 상속되지 않는다(2026-09-15 빌드 산출물 실측: 그 페이지들에
 * og:image 가 0건). 그래서 메타데이터마다 명시한다. 파일 규약이 만드는 `/opengraph-image.png`
 * 라우트는 그대로 쓴다. `alt` 는 `app/opengraph-image.alt.txt` 와 같은 문장이어야 한다(파일 규약이라
 * 여기서 가져다 쓸 수 없다).
 */
export const OG_IMAGES = [
  {
    url: "/opengraph-image.png",
    width: 1200,
    height: 630,
    alt: "AlarmTalk: wake up to a voice you love",
  },
];

/** og:locale 값. */
export const OG_LOCALE: Record<Locale, string> = { ko: "ko_KR", en: "en_US", ja: "ja_JP" };

/**
 * 하위 페이지(요금·FAQ·문의·계정 삭제·법무 문서·안내 글)의 메타데이터 — canonical·hreflang·OG·트위터 카드.
 * 페이지 단위 `openGraph`·`twitter` 는 레이아웃 것을 통째로 갈아 끼우므로 매번 전부 싣는다.
 */
export function pageMetadata({
  locale,
  page,
  title,
  description,
}: {
  locale: Locale;
  page: string;
  title: string;
  description: string;
}): Metadata {
  return {
    title,
    description,
    alternates: {
      canonical: localePath(locale, page),
      languages: languageAlternates(page),
    },
    openGraph: {
      type: "website",
      locale: OG_LOCALE[locale],
      url: localeUrl(locale, page),
      siteName: BRAND_NAME[locale],
      title,
      description,
      images: OG_IMAGES,
    },
    twitter: { card: "summary_large_image", title, description, images: OG_IMAGES },
  };
}

export const ORGANIZATION = {
  name: BRAND_NAME.ko,
  alternateName: [BRAND_NAME.en, BRAND_NAME.ja],
  // 푸터·처리방침에 공개된 상호.
  legalName: "베일런(Vailen)",
  url: SITE_URL,
  logo: `${SITE_URL}/icon.png`,
  // 공식으로 확인되는 페이지만 넣는다(App Store 판매자 페이지는 개인 이름이 나와 넣지 않는다).
  sameAs: ["https://play.google.com/store/apps/developer?id=Vailen"] as string[],
} as const;
