import type { Metadata } from "next";
import { LegalPage, legalPageMetadata } from "@/components/legal-page";

export const dynamic = "force-static";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return legalPageMetadata(locale, "privacy");
}

export default async function PrivacyPage({ params }: Props) {
  const { locale } = await params;
  return <LegalPage locale={locale} doc="privacy" />;
}
