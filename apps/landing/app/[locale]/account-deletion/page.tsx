import type { Metadata } from "next";
import { Mail, Smartphone, ShieldCheck } from "@/components/icons";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing, type Locale } from "@/i18n/routing";
import { SiteFooter } from "@/components/sections/site-footer";
import { SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/site";

const PRIVACY_EMAIL = "privacy@alarm-talk.com";

const CONTENT = {
  ko: {
    title: "계정 및 데이터 삭제",
    description:
      "AlarmTalk 계정과 관련 데이터를 삭제하거나 삭제를 요청하는 방법을 안내합니다.",
    eyebrow: "Account deletion",
    headline: "알람톡(AlarmTalk) 계정과 데이터를 삭제할 수 있습니다.",
    intro:
      "앱에서 직접 데이터를 삭제하거나, 앱을 쓸 수 없는 경우 개인정보 담당자에게 삭제 요청을 보낼 수 있습니다.",
    appTitle: "앱에서 삭제",
    appBody:
      "알람톡(AlarmTalk) 앱을 열고 더보기 탭 맨 위의 '내 계정' 카드를 누른 뒤, '데이터'에서 '데이터 삭제'를 선택하세요. 이 기기의 알람과 설정이 지워지고 앱은 처음부터 다시 시작합니다. 서버에 저장된 데이터는 30일 뒤 영구 삭제되며 되돌릴 수 없습니다. 앱을 지우기만 해도, 앱이 지워진 것이 확인되고 90일 동안 이용이 없으면 무료 계정의 데이터는 자동으로 삭제됩니다.",
    requestTitle: "웹에서 요청",
    requestBody:
      "앱을 쓸 수 없거나 기기를 잃어버렸다면 아래 이메일로 삭제 요청을 보내주세요. 알람톡은 로그인이 없어서, 결제한 적이 있으면 스토어 주문 번호(App Store 영수증 또는 Google Play 주문 번호)로, 1.4 이전 버전에서 가입했다면 그때의 이메일로 계정을 찾습니다. 본인 확인 후 처리 결과를 안내합니다.",
    mailCta: "삭제 요청 메일 보내기",
    emailSubject: "AlarmTalk 계정 및 데이터 삭제 요청",
    emailBody:
      "AlarmTalk 계정 및 관련 데이터 삭제를 요청합니다.\n\n스토어 주문 번호 또는 1.4 이전 가입 이메일:\n요청 사유(선택):\n",
    scopeTitle: "삭제되는 데이터",
    scopeItems: [
      "계정 식별 정보(앱 설치 식별자, 1.4 이전 로그인 연결 정보)",
      "음성 프로필, 업로드 음성, 생성 음성 및 관련 메타데이터",
      "메시지와 이용 기록",
    ],
    retainedTitle: "일부 보관될 수 있는 데이터",
    retainedBody:
      "법령상 보관 의무, 결제 정산, 분쟁 대응, 보안 로그처럼 꼭 필요한 기록은 정해진 기간 동안 제한적으로 보관될 수 있습니다. 기기에 저장된 로컬 알람 파일은 앱 데이터 삭제 또는 알람 삭제로 직접 정리해야 할 수 있습니다.",
    timingTitle: "처리 기준",
    timingBody:
      "본인 확인에 필요한 정보를 받은 뒤 지체 없이 처리합니다. 추가 확인이 필요한 경우 이메일로 연락드립니다.",
  },
  en: {
    title: "Account and Data Deletion",
    description:
      "How to delete or request deletion of your AlarmTalk account and related data.",
    eyebrow: "Account deletion",
    headline: "You can delete your AlarmTalk account and data.",
    intro:
      "You can delete your data in the app, or email our privacy contact if you cannot use the app.",
    appTitle: "Delete in the app",
    appBody:
      "Open AlarmTalk, go to the More tab and tap the My account card at the top, then choose Delete data under Data. The alarms and settings on this device are erased and the app starts fresh. The data on our servers is permanently deleted after 30 days and cannot be restored. If you simply uninstall the app, the data of a free account is deleted automatically once we confirm the app was removed and it has not been used for 90 days.",
    requestTitle: "Request on the web",
    requestBody:
      "If you cannot use the app or lost your device, send a deletion request by email. AlarmTalk has no sign-in, so we find your account by your store order number (App Store receipt or Google Play order number) if you paid, or by the email you used before version 1.4. We will verify ownership and reply with the result.",
    mailCta: "Send deletion request",
    emailSubject: "AlarmTalk account and data deletion request",
    emailBody:
      "I request deletion of my AlarmTalk account and related data.\n\nStore order number or email used before version 1.4:\nReason (optional):\n",
    scopeTitle: "Data deleted",
    scopeItems: [
      "Account identifiers (app install identifier, sign-in connection data from before version 1.4)",
      "Voice profiles, uploaded voices, generated voices, and related metadata",
      "Messages and usage records",
    ],
    retainedTitle: "Data that may be retained",
    retainedBody:
      "Records required for legal retention, payment settlement, dispute handling, or security logs may be kept for a limited period. Local alarm files stored on your device may need to be removed by deleting app data or deleting alarms.",
    timingTitle: "Processing",
    timingBody:
      "After we receive the information needed to verify ownership, we process the request without undue delay. We will email you if additional verification is needed.",
  },
  ja: {
    title: "アカウントとデータの削除",
    description:
      "AlarmTalk のアカウントと関連データを削除、または削除依頼する方法を案内します。",
    eyebrow: "Account deletion",
    headline: "AlarmTalk のアカウントとデータを削除できます。",
    intro:
      "アプリ内でデータを削除するか、アプリを使えない場合はプライバシー窓口へ削除依頼を送信できます。",
    appTitle: "アプリで削除",
    appBody:
      "アラームトーク(AlarmTalk)アプリの「その他」タブで一番上の「マイアカウント」カードを開き、「データ」の「データを削除」を選択してください。この端末のアラームと設定が消え、アプリは最初からやり直します。サーバー上のデータは30日後に完全に削除され、元に戻せません。アプリを削除するだけでも、削除が確認され90日間利用がなければ、無料アカウントのデータは自動で削除されます。",
    requestTitle: "Web から依頼",
    requestBody:
      "アプリを使えない場合や端末を紛失した場合は、下記メールアドレスに削除依頼を送ってください。AlarmTalk にはログインがないため、購入したことがあればストアの注文番号(App Store のレシートまたは Google Play の注文番号)で、バージョン1.4より前に登録した場合はそのときのメールアドレスでアカウントを探します。本人確認後、処理結果をご案内します。",
    mailCta: "削除依頼メールを送信",
    emailSubject: "AlarmTalk account and data deletion request",
    emailBody:
      "AlarmTalk アカウントと関連データの削除を依頼します。\n\nストアの注文番号またはバージョン1.4より前の登録メール:\n理由（任意）:\n",
    scopeTitle: "削除されるデータ",
    scopeItems: [
      "アカウント識別情報(アプリのインストール識別子、バージョン1.4より前のログイン連携情報)",
      "音声プロフィール、アップロード音声、生成音声と関連メタデータ",
      "メッセージ、利用記録",
    ],
    retainedTitle: "一部保持される可能性があるデータ",
    retainedBody:
      "法令上の保存義務、決済精算、紛争対応、セキュリティログなど必要な記録は、定められた期間に限り保持される場合があります。端末内のローカルアラームファイルは、アプリデータまたはアラームを削除して整理する必要があります。",
    timingTitle: "処理基準",
    timingBody:
      "本人確認に必要な情報を受け取った後、遅滞なく処理します。追加確認が必要な場合はメールでご連絡します。",
  },
} satisfies Record<Locale, {
  title: string;
  description: string;
  eyebrow: string;
  headline: string;
  intro: string;
  appTitle: string;
  appBody: string;
  requestTitle: string;
  requestBody: string;
  mailCta: string;
  emailSubject: string;
  emailBody: string;
  scopeTitle: string;
  scopeItems: string[];
  retainedTitle: string;
  retainedBody: string;
  timingTitle: string;
  timingBody: string;
}>;

export const dynamic = "force-static";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};

  const copy = CONTENT[locale];

  return {
    ...pageMetadata({
      locale,
      page: "account-deletion",
      title: copy.title,
      description: copy.description,
    }),
    robots: { index: true, follow: true },
  };
}

export default async function AccountDeletionPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const copy = CONTENT[locale as Locale] ?? CONTENT.ko;
  const mailHref = `mailto:${PRIVACY_EMAIL}?subject=${encodeURIComponent(
    copy.emailSubject,
  )}&body=${encodeURIComponent(copy.emailBody)}`;

  return (
    <>
      <SiteHeader />
      <main id="main">
        <section className="mx-auto max-w-site px-5 pb-14 pt-16 md:px-8 lg:pb-20 lg:pt-24">
          <div className="max-w-3xl">
            <span className="eyebrow">{copy.eyebrow}</span>
            <h1 className="mt-6 text-[40px] font-bold leading-[1.08] text-text sm:text-[56px] lg:text-[64px]">
              {copy.headline}
            </h1>
            <p className="mt-7 max-w-170 text-[17px] leading-[1.7] text-text-muted">
              {copy.intro}
            </p>
          </div>
        </section>

        <section className="relative">
          <div className="hairline" />
          <div className="mx-auto grid max-w-site gap-4 px-5 py-14 md:grid-cols-2 md:px-8 lg:py-20">
            <InfoPanel
              icon={<Smartphone className="h-5 w-5" />}
              title={copy.appTitle}
              body={copy.appBody}
            />
            <InfoPanel
              icon={<Mail className="h-5 w-5" />}
              title={copy.requestTitle}
              body={copy.requestBody}
            >
              <a href={mailHref} className="btn btn-primary mt-6">
                {copy.mailCta}
              </a>
              <p className="mt-4 text-[13px] text-text-muted">
                {PRIVACY_EMAIL}
              </p>
            </InfoPanel>
          </div>
        </section>

        <section className="relative">
          <div className="hairline" />
          <div className="mx-auto max-w-site px-5 py-14 md:px-8 lg:py-20">
            <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <span className="inline-flex rounded-full border border-line bg-raised px-3 py-1 text-[11.5px] font-semibold uppercase tracking-wider text-text-muted">
                  Data scope
                </span>
                <h2 className="mt-5 text-[28px] font-bold leading-[1.2] text-text sm:text-[36px]">
                  {copy.scopeTitle}
                </h2>
              </div>
              <ul className="grid gap-3 sm:grid-cols-2">
                {copy.scopeItems.map((item) => (
                  <li key={item} className="card p-5 text-[14.5px] leading-[1.65] text-text-muted">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="relative">
          <div className="hairline" />
          <div className="mx-auto grid max-w-site gap-4 px-5 py-14 md:grid-cols-2 md:px-8 lg:py-20">
            <InfoPanel
              icon={<ShieldCheck className="h-5 w-5" />}
              title={copy.retainedTitle}
              body={copy.retainedBody}
            />
            <InfoPanel
              icon={<Mail className="h-5 w-5" />}
              title={copy.timingTitle}
              body={copy.timingBody}
            />
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

function InfoPanel({
  icon,
  title,
  body,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="card p-7 lg:p-8">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-raised text-accent">
        {icon}
      </div>
      <h2 className="mt-5 text-[22px] font-semibold leading-[1.3] text-text">
        {title}
      </h2>
      <p className="mt-3 text-[14.5px] leading-[1.75] text-text-muted">
        {body}
      </p>
      {children}
    </div>
  );
}
