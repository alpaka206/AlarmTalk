import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["ko", "en", "ja"] as const,
  defaultLocale: "ko",
  // 기본 로케일(ko)은 접두사 없이 루트(/, /pricing/ …)로, en·ja 만 /en, /ja 접두사.
  // 정적 export 라 미들웨어가 없으므로 접두사 없는 한국어 주소는 `app/(ko)/` 라우트 그룹이
  // 실제 파일로 내보낸다. vercel.json 은 /ko/* 로 들어온 요청을 그 주소로 308 리디렉트할 뿐이다.
  // 내부 <Link> href 는 이 설정만으로 접두사가 정리된다.
  localePrefix: "as-needed",
});

export type Locale = (typeof routing.locales)[number];
