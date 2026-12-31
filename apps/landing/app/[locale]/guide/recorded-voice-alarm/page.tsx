import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/sections/site-footer";
import { StoreBadges } from "@/components/store-badges";
import {
  OG_IMAGES,
  ORGANIZATION,
  SITE_URL,
  indexedLocales,
  koOnlyStaticParams,
  localeUrl,
  pageMetadata,
} from "@/lib/site";

const PAGE = "guide/recorded-voice-alarm";

// 본문이 한국어뿐이라 ko 한 벌만 만든다. en·ja 주소는 vercel.json 이 ko 주소로 넘긴다.
export const generateStaticParams = koOnlyStaticParams;
const TITLE = "녹음한 목소리를 알람 소리로 쓰는 방법(갤럭시·아이폰)";
const DESCRIPTION =
  "엄마 목소리, 내 목소리처럼 녹음한 소리로 알람을 맞추는 방법을 갤럭시·구글 시계·아이폰으로 나눠 정리했어요. 녹음 길이와 미리 파일을 저장해야 하는지 비교하고, 알람톡에서 그 목소리로 깨는 법도 알려 드려요.";

/**
 * 글을 처음 낸 날·본문을 마지막으로 고친 날(git 기록 기준). 본문(제목·표·순서·질문)을 고치면 MODIFIED 를 그날로 올린다 —
 * 구조화 데이터와 화면의 날짜가 같은 값을 쓴다. 코드만 바꾼 날에는 올리지 않는다.
 */
const PUBLISHED: string = "2026-12-24";
const MODIFIED: string = "2026-12-31";

/** 화면에 보이는 날짜(한국어 본문이라 한국어로만 적는다). */
function koreanDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

/**
 * "내 목소리로 알람" 같은 방법을 묻는 검색에 답하는 안내 글(2026-12-24 검색 노출 진단 P3-7, 오너 승인).
 * 본문이 한국어뿐이라 en·ja 주소는 만들지 않고 ko 주소로 리디렉트하며, 사이트맵·hreflang 에서 빠진다(`KO_ONLY_PAGES`).
 * 다른 앱의 순서는 공식 안내가 말하는 만큼만 적고 링크를 단다 — 화면 이름은 기종·버전마다 달라 단계별로 베끼지 않는다.
 * 검색어만 바꾼 비슷한 글을 여러 개 만들지 않는다(구글이 스팸으로 본다).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  return {
    ...pageMetadata({ locale, page: PAGE, title: TITLE, description: DESCRIPTION }),
    robots: { index: indexedLocales(PAGE).includes(locale), follow: true },
  };
}

const METHODS = [
  {
    name: "갤럭시 시계",
    how: "알람음 설정에서 휴대전화에 저장한 소리 파일을 고름",
    length: "파일 길이대로",
    file: "녹음 파일을 먼저 저장",
  },
  {
    name: "구글 시계",
    how: "알람 소리에서 휴대전화에 저장한 소리를 추가해 고름",
    length: "파일 길이대로",
    file: "녹음 파일을 먼저 저장",
  },
  {
    name: "아이폰 기본 알람",
    how: "GarageBand로 녹음을 벨소리로 만든 뒤 알람 사운드에서 고름",
    length: "벨소리는 30초까지",
    file: "GarageBand에서 벨소리로 내보내기",
  },
] as const;

const QUESTIONS = [
  {
    q: "녹음은 몇 초까지 되나요?",
    a: "아이폰 벨소리는 30초까지라 긴 녹음은 앞부분만 쓰게 돼요. 갤럭시·구글 시계는 저장한 파일 길이대로 울려요.",
  },
  {
    q: "녹음 파일을 미리 저장해 둬야 하나요?",
    a: "네. 갤럭시·구글 시계·아이폰은 소리 파일이나 벨소리를 먼저 만들어 둬야 해요. 알람톡은 녹음 파일을 알람음으로 쓰지 않고, 목소리를 등록해 문구를 읽게 해요.",
  },
  {
    q: "녹음한 목소리로 다른 말도 듣고 싶어요.",
    a: "휴대전화 기본 알람은 녹음한 소리를 그대로 틀어 줘요. 그 목소리로 날씨나 응원 문구까지 듣고 싶다면 알람톡 플러스에서 목소리를 등록하면 돼요. 12초에서 2분 사이로 녹음하거나 음성 파일을 올리고, 본인 목소리이거나 허락받은 목소리만 등록할 수 있어요.",
  },
] as const;

const LINK = "font-semibold text-accent underline underline-offset-2";

export default async function RecordedVoiceAlarmGuide({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // 본문이 한국어 한 벌이라 대표 주소는 언제나 ko 주소다(en·ja 주소는 그쪽으로 넘긴다 — vercel.json).
  const articleLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: TITLE,
    description: DESCRIPTION,
    inLanguage: "ko",
    datePublished: PUBLISHED,
    dateModified: MODIFIED,
    mainEntityOfPage: localeUrl(routing.defaultLocale, PAGE),
    image: OG_IMAGES.map((image) => `${SITE_URL}${image.url}`),
    author: { "@type": "Organization", name: ORGANIZATION.name, url: ORGANIZATION.url },
    publisher: {
      "@type": "Organization",
      name: ORGANIZATION.name,
      url: ORGANIZATION.url,
      logo: { "@type": "ImageObject", url: ORGANIZATION.logo },
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleLd) }}
      />
      <SiteHeader />
      <main id="main" className="relative">
        <article lang="ko" className="mx-auto max-w-3xl px-5 pb-24 pt-16 md:px-8 lg:pb-32 lg:pt-24">
          <h1 className="text-[34px] font-bold leading-[1.2] tracking-[-0.02em] text-text sm:text-[44px]">
            {TITLE}
          </h1>
          <p className="mt-4 text-[14px] text-text-muted">
            <time dateTime={PUBLISHED}>{koreanDate(PUBLISHED)}</time> 작성
            {MODIFIED !== PUBLISHED && (
              <>
                {" · "}
                <time dateTime={MODIFIED}>{koreanDate(MODIFIED)}</time> 수정
              </>
            )}
          </p>

          <div className="mt-8 grid gap-3 rounded-3xl border border-line bg-surface p-6 text-[17px] leading-[1.7] text-text-body md:p-7">
            <p>
              <strong className="text-text">갤럭시·구글 시계</strong>는 휴대전화에 저장해 둔 녹음 파일을 알람음으로
              고를 수 있어요.
            </p>
            <p>
              <strong className="text-text">아이폰 기본 알람</strong>은 벨소리 목록에서 고르기 때문에, 녹음을 쓰려면
              GarageBand로 30초 이하의 벨소리를 먼저 만들어야 해요.
            </p>
            <p>
              <strong className="text-text">알람톡</strong>은 녹음한 소리를 그대로 틀지 않고, 그 목소리를 등록해 날씨나
              응원 같은 문구를 읽게 해요(플러스). 등록할 목소리가 없으면 기본 목소리로 무료로 바로 쓸 수 있어요.
            </p>
          </div>

          <h2 className="mt-14 text-[24px] font-bold tracking-[-0.01em] text-text">방법 비교</h2>
          <div className="mt-5 overflow-x-auto rounded-3xl border border-line bg-surface">
            <table className="w-full min-w-[560px] border-collapse text-left text-[15px] leading-[1.6]">
              <thead className="text-text">
                <tr className="border-b border-line">
                  <th scope="col" className="p-4 font-semibold">앱</th>
                  <th scope="col" className="p-4 font-semibold">녹음을 쓰는 법</th>
                  <th scope="col" className="p-4 font-semibold">길이</th>
                  <th scope="col" className="p-4 font-semibold">미리 할 일</th>
                </tr>
              </thead>
              <tbody className="text-text-body">
                {METHODS.map((m) => (
                  <tr key={m.name} className="border-b border-line last:border-b-0">
                    <th scope="row" className="p-4 font-semibold text-text">{m.name}</th>
                    <td className="p-4">{m.how}</td>
                    <td className="p-4">{m.length}</td>
                    <td className="p-4">{m.file}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mt-14 text-[24px] font-bold tracking-[-0.01em] text-text">알람톡에서 그 목소리로 깨기</h2>
          <ol className="mt-5 list-decimal space-y-2 pl-6 text-[17px] leading-[1.7] text-text-body">
            <li>알람톡을 열고 목소리 탭에서 목소리를 만들어요.</li>
            <li>
              12초에서 2분 사이로 녹음하거나 음성 파일을 올려요. 내 목소리나 그 사람에게 허락받은 목소리만 등록할 수
              있어요.
            </li>
            <li>결제하기 전에도 그 목소리로 만든 인사 한 문장을 들어 볼 수 있어요. 알람에 쓰려면 플러스에서 저장해요.</li>
            <li>새 알람에서 그 목소리와 문구(날씨, 운세, 응원, 약)를 고르고 저장하면, 울릴 때 그 목소리가 읽어 줘요.</li>
          </ol>
          <p className="mt-4 text-[15px] leading-[1.7] text-text-muted">
            알람은 휴대전화 안에서 울려서 인터넷이 끊겨도 제 시각에 울려요.
          </p>
          <div className="mt-6">
            <StoreBadges />
          </div>

          <h2 className="mt-14 text-[24px] font-bold tracking-[-0.01em] text-text">다른 앱에서 하는 법</h2>
          <p className="mt-5 text-[17px] leading-[1.7] text-text-body">
            메뉴 이름은 기종과 버전에 따라 조금씩 달라요. 자세한 순서는 각 회사의 공식 안내를 따라 주세요.
          </p>
          <ul className="mt-4 list-disc space-y-2 pl-6 text-[17px] leading-[1.7] text-text-body">
            <li>
              갤럭시 시계:{" "}
              <a className={LINK} href="https://www.samsungsvc.co.kr/solution/40923" rel="noopener" target="_blank">
                삼성전자서비스 안내
              </a>
            </li>
            <li>
              구글 시계:{" "}
              <a className={LINK} href="https://support.google.com/clock/answer/2840926" rel="noopener" target="_blank">
                시계 고객센터 안내
              </a>
            </li>
            <li>
              아이폰 벨소리 만들기(GarageBand):{" "}
              <a className={LINK} href="https://support.apple.com/ko-kr/120692" rel="noopener" target="_blank">
                Apple 지원 안내
              </a>
            </li>
            <li>
              아이폰 알람 소리 고르기:{" "}
              <a className={LINK} href="https://support.apple.com/ko-kr/guide/iphone/iph2909d3a74/ios" rel="noopener" target="_blank">
                iPhone 사용 설명서
              </a>
            </li>
          </ul>

          <h2 className="mt-14 text-[24px] font-bold tracking-[-0.01em] text-text">자주 묻는 질문</h2>
          <dl className="mt-5 divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface">
            {QUESTIONS.map(({ q, a }) => (
              <div key={q} className="p-6 md:p-7">
                <dt className="text-[17px] font-semibold text-text">{q}</dt>
                <dd className="mt-2 text-[16px] leading-[1.7] text-text-body">{a}</dd>
              </div>
            ))}
          </dl>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
