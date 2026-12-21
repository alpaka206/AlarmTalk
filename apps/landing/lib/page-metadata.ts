import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { pageMetadata } from "@/lib/site";

/**
 * 번역 카탈로그의 `<page>.meta.title`·`description` 으로 메타데이터를 만드는 하위 페이지(요금·FAQ·문의)의
 * `generateMetadata`. 모르는 로케일이면 빈 메타데이터다(페이지가 404 로 떨어진다).
 */
export function translatedPageMetadata(page: "contact" | "faq" | "pricing") {
  return async function generateMetadata({
    params,
  }: {
    params: Promise<{ locale: string }>;
  }): Promise<Metadata> {
    const { locale } = await params;
    if (!hasLocale(routing.locales, locale)) return {};

    const t = await getTranslations({ locale, namespace: `${page}.meta` });
    return pageMetadata({
      locale,
      page,
      title: t("title"),
      description: t("description"),
    });
  };
}
