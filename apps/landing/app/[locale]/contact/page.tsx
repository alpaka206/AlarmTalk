import type { Metadata } from "next";
import { ArrowUpRight } from "@/components/icons";
import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/sections/site-footer";
import { translatedPageMetadata } from "@/lib/page-metadata";

const contactMetadata = translatedPageMetadata("contact");

/**
 * 문의 페이지는 스토어 지원 URL 로만 쓰는 페이지라 사이트맵에 넣지 않는다(`app/sitemap.ts`). 사이트맵에서 뺀 페이지를
 * 색인 대상으로 두면 신호가 엇갈리므로 noindex 로 맞춘다. 링크는 따라가게 둔다(follow).
 */
export async function generateMetadata(props: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const metadata = await contactMetadata(props);
  return { ...metadata, robots: { index: false, follow: true } };
}

export default async function ContactPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <>
      <SiteHeader />
      <main id="main" className="relative">
        <ContactHero />
        <Channels />
        <ResponseNote />
      </main>
      <SiteFooter />
    </>
  );
}

function ContactHero() {
  const t = useTranslations("contact.hero");
  return (
    <section className="relative">
      <div className="mx-auto max-w-site px-5 pb-16 pt-16 md:px-8 lg:pb-20 lg:pt-24">
        <div className="max-w-3xl">
          <span className="eyebrow">{t("eyebrow")}</span>
          <h1 className="mt-6 text-[44px] font-bold leading-[1.05] tracking-[-0.03em] text-text sm:text-[58px] lg:text-[64px]">
            {t("headline1")}
            <br />
            <span className="text-accent">{t("headline2")}</span>
          </h1>
          <p className="mt-7 max-w-155 text-[17px] leading-[1.65] text-text-muted">
            {t("description")}
          </p>
        </div>
      </div>
    </section>
  );
}

type ChannelItem = {
  tag: string;
  title: string;
  body: string;
  email: string;
  cta: string;
};

function Channels() {
  const t = useTranslations("contact.channels");
  const items = t.raw("items") as ChannelItem[];
  return (
    <section className="relative">
      <div className="hairline" />
      <div className="mx-auto max-w-site px-5 py-16 md:px-8 lg:py-24">
        <div className="max-w-3xl">
          <h2 className="text-[28px] font-bold leading-[1.2] tracking-[-0.02em] text-text sm:text-[36px]">
            {t("headline")}
          </h2>
          <p className="mt-4 text-[15.5px] leading-[1.65] text-text-muted">
            {t("description")}
          </p>
        </div>

        <ul className="mt-12 grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.email} className="card flex flex-col p-7">
              <span className="inline-flex w-fit items-center rounded-full border border-line bg-raised px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-wider text-text-muted">
                {item.tag}
              </span>
              <h3 className="mt-5 text-[20px] font-semibold leading-[1.3] tracking-[-0.01em] text-text">
                {item.title}
              </h3>
              <p className="mt-3 text-[14.5px] leading-[1.65] text-text-muted">
                {item.body}
              </p>
              <a
                href={`mailto:${item.email}`}
                className="group mt-6 inline-flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 transition-[background-color,border-color] duration-150 ease-[var(--ease-ui)] hover:border-line/0 hover:bg-raised"
              >
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="text-[11.5px] uppercase tracking-wider text-text-muted">
                    {item.cta}
                  </span>
                  <span translate="no" className="break-all text-[14px] font-semibold text-text">
                    {item.email}
                  </span>
                </span>
                <ArrowUpRight className="h-4 w-4 text-text-muted transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-text" />
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ResponseNote() {
  const t = useTranslations("contact.note");
  return (
    <section className="relative">
      <div className="hairline" />
      <div className="mx-auto max-w-site px-5 py-16 md:px-8 lg:py-20">
        <div className="card mx-auto max-w-3xl p-8 lg:p-10">
          <h2 className="text-[20px] font-semibold leading-[1.3] tracking-[-0.01em] text-text sm:text-[22px]">
            {t("headline")}
          </h2>
          <p className="mt-4 text-[14.5px] leading-[1.7] text-text-muted">
            {t("body")}
          </p>
        </div>
      </div>
    </section>
  );
}
