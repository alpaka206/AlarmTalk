import type { Metadata } from "next";
import Link from "next/link";
import { BRAND_NAME, localePath } from "@/lib/site";

// 없는 주소는 모두 이 화면 하나(out/404.html)로 온다. 어느 언어에서 왔는지 알 수 없어 세 언어를 같이 둔다.
// 검색 제외(noindex)는 Next.js 가 붙인다.
export const metadata: Metadata = { title: `페이지를 찾을 수 없어요 · ${BRAND_NAME.ko}` };

const HOMES = [
  { locale: "ko", text: "주소가 바뀌었거나 없어진 페이지예요.", link: "알람톡 홈으로" },
  { locale: "en", text: "This page could not be found.", link: "AlarmTalk home" },
  { locale: "ja", text: "ページが見つかりません。", link: "アラームトークのホームへ" },
] as const;

export default function NotFound() {
  return (
    <main id="main" className="mx-auto max-w-site px-5 py-24 md:px-8">
      <h1 className="text-[32px] font-bold leading-[1.2] tracking-[-0.02em] text-text">
        페이지를 찾을 수 없어요.
      </h1>
      <ul className="mt-8 grid gap-4 text-[17px] leading-[1.65] text-text-muted">
        {HOMES.map(({ locale, text, link }) => (
          <li key={locale} lang={locale}>
            {text}{" "}
            <Link href={localePath(locale)} className="font-semibold text-accent underline">
              {link}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
