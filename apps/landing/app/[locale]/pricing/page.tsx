import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/sections/site-footer";
import { PricingTable } from "@/components/pricing-table";
import { FinalCta } from "@/components/sections/final-cta";
import { Reveal } from "@/components/motion/reveal";
import { riseDelay } from "@/components/motion/css-rise";
import { translatedPageMetadata } from "@/lib/page-metadata";

export const generateMetadata = translatedPageMetadata("pricing");

/**
 * 요금 페이지 — 홈에서 떼어 낸 자리(2026-09-15 지시). 홈은 "무엇인가" 만 말하고, 얼마인지는
 * 여기서 표로 비교한다. 표 자체의 원칙은 `components/pricing-table.tsx` 에.
 */
export default async function PricingPage({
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
        <PricingHero />
        <section className="relative">
          <div className="mx-auto max-w-site px-5 pb-24 md:px-8 lg:pb-32">
            <PricingTable />
            <PricingNotes />
          </div>
        </section>
        <FinalCta namespace="pricing.cta" />
      </main>
      <SiteFooter />
    </>
  );
}

function PricingHero() {
  const t = useTranslations("pricing");
  return (
    <section className="relative">
      <div className="mx-auto flex max-w-site flex-col items-center px-5 pb-12 pt-16 text-center md:px-8 lg:pb-14 lg:pt-24">
        {/* 진입은 CSS 다(`components/motion/css-rise.ts`) — 제목과 리드가 정적 HTML 에서 바로 보이게. */}
        <div className="flex flex-col items-center">
          <h1 className="css-rise t-display max-w-3xl text-text" style={riseDelay(0)}>
            {t("headline")}
          </h1>
          <p
            className="css-rise t-lead mt-6 max-w-2xl text-balance text-text-body"
            style={riseDelay(1)}
          >
            {t("lead")}
          </p>
        </div>
      </div>
    </section>
  );
}

/**
 * 표 아래 두 줄 — 체험 조건과 직접 입력의 재사용 규칙. 체험 뒤 자동 결제는 숨기지 않는다(스토어 정책 —
 * `docs/spec/plan-gates.md` 「신규 1개월 무료 — 스토어 무료 체험」). 서버가 주는 무료 기간이 아니므로 '가입일부터' 라고 쓰지 않는다.
 */
function PricingNotes() {
  const t = useTranslations("pricing.notes");
  return (
    <Reveal as="ul" variant="caption" className="mx-auto mt-8 flex max-w-3xl flex-col gap-2">
      {(["trial", "reuse"] as const).map((key) => (
        <li key={key} className="t-caption text-text-muted">
          {t(key)}
        </li>
      ))}
    </Reveal>
  );
}
