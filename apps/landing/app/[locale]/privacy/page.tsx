import type { Metadata } from "next";
import { LegalPage, legalPageMetadata } from "@/components/legal-page";
import { koOnlyStaticParams } from "@/lib/site";

export const dynamic = "force-static";

// 본문이 한국어뿐이라 ko 한 벌만 만든다. en·ja 주소는 vercel.json 이 ko 주소로 넘긴다.
export const generateStaticParams = koOnlyStaticParams;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return legalPageMetadata(locale, "privacy");
}

export default async function PrivacyPage({ params }: Props) {
  const { locale } = await params;
  return <LegalPage locale={locale} doc="privacy" />;
}
