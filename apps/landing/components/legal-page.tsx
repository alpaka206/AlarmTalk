import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { LegalMarkdown } from '@/components/legal-markdown';
import { SiteFooter } from '@/components/sections/site-footer';
import { SiteHeader } from '@/components/site-header';
import { type LegalDoc, readLegalDoc } from '@/lib/legal-docs';
import { hasLocale } from 'next-intl';
import { routing } from '@/i18n/routing';
import { indexedLocales, pageMetadata } from '@/lib/site';

// 개인정보 처리방침·이용약관 페이지 공용. 두 페이지는 제목·설명·문서만 다르다.
// 메타데이터는 다른 하위 페이지와 같은 `pageMetadata` 로 만든다 — 예전에는 머리말만 싣고 OG 를 빠뜨려, 레이아웃의
// 홈 OG(og:url = 홈 주소)를 그대로 물려받았다. 색인 여부(robots)만 이 문서가 덮는다.

const LEGAL_TEXT: Record<LegalDoc, { title: string; description: string }> = {
  privacy: {
    title: '개인정보 처리방침',
    description: 'AlarmTalk 음성 알람 서비스의 개인정보 처리방침입니다.',
  },
  terms: {
    title: '서비스 이용약관',
    description: 'AlarmTalk 음성 알람 서비스의 이용약관입니다.',
  },
};

export function legalPageMetadata(locale: string, doc: LegalDoc): Metadata {
  if (!hasLocale(routing.locales, locale)) return {};
  return {
    ...pageMetadata({ locale, page: doc, ...LEGAL_TEXT[doc] }),
    // 법무 문서 본문은 한국어로만 제공되므로 ko 로케일만 색인한다.
    robots: { index: indexedLocales(doc).includes(locale), follow: true },
  };
}

export function LegalPage({ locale, doc }: { locale: string; doc: LegalDoc }) {
  setRequestLocale(locale);

  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto max-w-site px-5 py-16 md:px-8 md:py-24">
        <LegalMarkdown content={readLegalDoc(doc)} />
      </main>
      <SiteFooter />
    </>
  );
}
