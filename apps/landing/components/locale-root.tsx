import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import {
  OG_IMAGES,
  OG_LOCALE,
  ORGANIZATION,
  BRAND_NAME,
  SITE_URL,
  languageAlternates,
  localePath,
  localeUrl,
} from "@/lib/site";
import { HtmlLangSync } from "@/components/html-lang-sync";

/**
 * 로케일 레이아웃 두 벌(`app/[locale]/layout.tsx` · 접두사 없는 ko 의 `app/(ko)/layout.tsx`)이 함께 쓰는
 * 메타데이터와 껍데기. 두 레이아웃은 로케일을 어디서 얻는가만 다르다.
 */
export async function rootMetadata(locale: Locale): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: "meta" });
  const title = t("title");
  const description = t("description");

  return {
    metadataBase: new URL(SITE_URL),
    title: { default: title, template: `%s · ${BRAND_NAME[locale]}` },
    description,
    applicationName: BRAND_NAME[locale],
    alternates: {
      canonical: localePath(locale),
      languages: languageAlternates(),
    },
    openGraph: {
      type: "website",
      locale: OG_LOCALE[locale],
      url: localeUrl(locale),
      siteName: BRAND_NAME[locale],
      title,
      description,
      images: OG_IMAGES,
    },
    twitter: { card: "summary_large_image", title, description, images: OG_IMAGES },
    robots: { index: true, follow: true },
    // 네이버 서치어드바이저 소유 확인. HTML 파일 방식은 Vercel 이 `.html` 을 떼고 서빙해 확인 주소가 404 라 메타 태그로 한다.
    verification: { other: { "naver-site-verification": "07925c79058171804cda3a2e94f3eb68244682c8" } },
  };
}

const ORGANIZATION_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: ORGANIZATION.name,
  alternateName: ORGANIZATION.alternateName,
  legalName: ORGANIZATION.legalName,
  url: ORGANIZATION.url,
  logo: ORGANIZATION.logo,
  ...(ORGANIZATION.sameAs.length > 0 ? { sameAs: ORGANIZATION.sameAs } : {}),
};

/** 프로바이더 · html lang · 건너뛰기 링크 · 조직 JSON-LD. 호출하는 쪽이 `setRequestLocale` 을 먼저 부른다. */
export async function LocaleRoot({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  const tNav = await getTranslations({ locale, namespace: "nav" });

  return (
    <NextIntlClientProvider locale={locale}>
      <HtmlLangSync locale={locale} />
      {/* 키보드 사용자가 매 페이지 헤더 링크 여덟 개를 지나지 않게. 초점이 올 때만 보인다. */}
      <a
        href="#main"
        className="sr-only fixed left-3 top-3 z-[60] rounded-[var(--radius-pill)] bg-accent px-4 py-2 text-[14px] font-semibold text-white focus:not-sr-only focus:fixed"
      >
        {tNav("skipToContent")}
      </a>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_LD) }}
      />
      {children}
    </NextIntlClientProvider>
  );
}
