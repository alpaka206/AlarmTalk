import type { Metadata } from "next";
import { LegalPage, legalPageMetadata } from "@/components/legal-page";

export const dynamic = "force-static";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return legalPageMetadata(locale, "terms");
}

export default async function TermsPage({ params }: Props) {
  const { locale } = await params;
  return <LegalPage locale={locale} doc="terms" />;
}
