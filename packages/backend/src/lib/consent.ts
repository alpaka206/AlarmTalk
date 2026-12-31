/**
 * 동의(consent) 설정의 단일 진실 공급원 + 서버측 동의 충족 판정 헬퍼 (B4).
 *
 * 개인정보보호법 제22조에 따라 동의 사실을 (유형, 정책 버전, 동의 여부, 시각)으로
 * 누적 보관한다. user_consents 테이블의 동일 (user_id, consent_type) 최신 행이
 * 현재 동의 상태이며, 이력은 INSERT 로만 누적된다.
 *
 * 동의 유형
 *  - terms            이용약관 (일반 필수)
 *  - privacy          개인정보 수집·이용 (일반 필수)
 *  - age14            만 14세 이상 (일반 필수)
 *  - marketing        광고성 정보 수신 (선택)
 *  - voice_biometric  음성(생체정보) 처리 — 음성 클론/등록 시 별도 필수.
 *                     클론된 목소리는 개인을 식별·재현할 수 있는 **생체정보**로 분류한다
 *                     (법적 문구는 후속 wave 에서 정비).
 *  - overseas_transfer 국외 이전 — 크로스보더 TTS(ElevenLabs)가 텍스트·음성을 국외로
 *                     전송하므로 해당 경로 사용 시 별도 필수.
 */
import type { DbExecutor } from './transactions';

const CONSENT_TYPES = [
  'terms',
  'privacy',
  'age14',
  'marketing',
  'voice_biometric',
  'overseas_transfer',
] as const;

type ConsentType = (typeof CONSENT_TYPES)[number];

/** POST /user/consents 로 기록 가능한 유형 집합. */
export const ALLOWED_CONSENT_TYPES = new Set<string>(CONSENT_TYPES);

/** 가입/일반 이용에 반드시 필요한 필수 동의. marketing(선택)·민감동의는 제외. */
export const GENERAL_REQUIRED_CONSENTS = ['terms', 'privacy', 'age14'] as const;

/** 특정 민감 기능(생체 음성, 국외 이전)에서만 추가로 요구되는 동의. */
export const SENSITIVE_REQUIRED_CONSENTS = ['voice_biometric', 'overseas_transfer'] as const;

/** 거절해도 서비스 이용에 지장이 없는 선택 동의. */
export const OPTIONAL_CONSENT_TYPES = ['marketing'] as const;

/**
 * 가입 동의 화면을 **통과하려면 반드시 체크해야 하는** 유형.
 *
 * `overseas_transfer` 가 여기 있는 이유: 무료 플랜의 기본 목소리 알람도 읽어주기(ElevenLabs)를
 * 거쳐 데이터가 국외로 나간다. 거부하면 알람에 목소리를 못 붙이니
 * 사실상 서비스가 성립하지 않는다 — '선택 동의를 거부했다고 서비스를 거부' 하는 게 아니라
 * 계약 이행에 필요한 동의라서 가입 필수로 두는 것이다.
 *
 * `voice_biometric` 은 여기 **없다** — 아래 FEATURE_CONSENT_TYPES 를 볼 것.
 *
 * 미들웨어의 하드 게이트는 여전히 GENERAL_REQUIRED_CONSENTS 3종만 본다. 앱 자체를 막는
 * 범위는 최소로 두고, 음성 라우트는 SENSITIVE_REQUIRED_CONSENTS 를 따로 확인한다 —
 * 설정에서 동의를 철회한 경우에도 그 기능만 막히고 앱 전체가 잠기지는 않는다.
 */
export const REQUIRED_CONSENT_TYPES = [...GENERAL_REQUIRED_CONSENTS, 'overseas_transfer'] as const;

/**
 * 그 기능을 쓸 때만 필요한 동의. **가입 화면에 '선택'으로 함께 노출하되, 거절해도 가입은
 * 통과시킨다.**
 *
 * `voice_biometric`(내 목소리 클론)이 여기 속한다. 내 목소리를 등록하지 않아도 기본 목소리
 * 알람으로 앱을 온전히 쓸 수 있으므로, 이 동의를 가입 조건으로 요구하면 개인정보보호법
 * 제22조제5항(선택 동의 거부를 이유로 한 서비스 제공 거부 금지)에 정면으로 걸린다.
 * 민감정보라 제23조의 '별도 동의' 요건도 있어 다른 필수 동의와 한 덩어리로 묶으면 안 된다.
 *
 * 대신 **가입 화면 안에** 선택 항목으로 둔다. 대부분은 거기서 한 번 체크하고 다시 볼 일이
 * 없어 등록 도중 모달이 뜨지 않는다. 거절한 사람에게만 목소리 등록 화면에서 다시 묻는다.
 */
export const FEATURE_CONSENT_TYPES = ['voice_biometric'] as const;

/** 처리방침/약관 문서의 **게시 중인 최신** 버전. 새로 기록하는 동의는 앱이 보여 준 문서의 버전으로 저장하되,
 *  그 값은 `ACCEPTED_POLICY_VERSIONS` 안의 것만 받는다(클라가 보낸 임의의 값을 그대로 쓰면 위조된 높은 값이 이후의
 *  재동의 요구를 영구히 무력화한다 — 그래서 목록 밖은 409 다).
 *  '8' (2026-10-26): v1.3 의 **확대 개정**이다 — 사용 기록 2판의 칸(앱 버전·준비 시간·저장 과정·직접 입력 차감 방식·
 *  광고 단계·결제 화면 등, `docs/spec/usage-events.md` §7.5), 응원 방식, 녹음 품질 판정, 무료 체험 등
 *  구독 조건, App Store 서버 알림, 직접 입력 요청 식별자, 보상형 광고와 Google AdMob 처리·국외 이전을 더했다(관리자 지급
 *  기간·음성팩 항목은 2026-11-23 두 기능을 지우며 8판이 main 에 오르기 전에 제자리에서 뺐다 — `docs/legal/README.md`). **아직 어느 유형의 최소 버전도 올리지 않는다** — 서버 먼저(8·7 을 함께 받는다) →
 *  8판 앱 게재·`minSupported` → 그 뒤에 재동의를 받는다(최소 버전 8, 2026-10-27 오너 결정).
 *  사용 기록 2판 칸은 재동의 없이도 8판에 동의한 사람의 사건부터 저장된다(`USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION`).
 *  '7' (2026-10-20): 커플·가족 이용권과 그것에만 딸린 기능(초대 코드·목소리 공유·가족 알람)을 없애며 그 내용을 걷어낸
 *  **축소 개정**이다. 수집·이용·제공 범위가 줄기만 해 어느 유형의 최소 버전도 올리지 않는다(재동의 없음 — 버전 4 와
 *  같은 판단). 조 번호는 다시 매기지 않았다 — 약관 제9조는 「제9조 (삭제)」로 남기고, 앱·서버·스펙이 가리키는 제10조
 *  등의 번호를 그대로 둔다. 두 앱의 다음 릴리스에 실린다.
 *  '6' (2026-10-16): 회원 탈퇴 철회 방법(모든 기기 로그아웃·30일 안에 다시 로그인하면 철회)을 명시하고, 결제 기록의
 *  '쿠폰 사용 기록' 을 폐지된 프로모션 코드 기록으로, '이용권을 다시 등록하면' 을 '다시 구독하면' 으로 정정했다.
 *  수집·이용·제공 범위는 그대로라 어느 유형의 최소 버전도 올리지 않는다. 1.2.14(Android 34·iOS 빌드 12)에 실렸다.
 *  재동의가 필요한지는 이 값이 아니라 CONSENT_MIN_POLICY_VERSION 이 결정한다.
 *  '5' (2026-08-05 최초 작성 → 2026-08-24 보완): iOS 앱 제공에 따라 Apple 로그인
 *  (Sign in with Apple) 수집 항목과 App Store 인앱결제를 다시 고지하고, 위탁·국외이전 표에
 *  Apple 을 추가했다. 결제가 Google Play 단일 경로라는 기재를 앱 마켓별 경로로 정정.
 *  8-24 보완분: ① 확정된 목소리의 **원본 음성 보관 기간**을 '등록 7일 후 파기' 에서
 *  '목소리·계정 삭제 또는 유료 정리까지' 로 정정(실제 구현이 그러했다 — 고지가 틀렸다),
 *  ② **국외 이전 동의가 사실상 필수**임을 명시, ③ 환불·청약철회 권리가 마켓 정책만으로
 *  제한되지 않음을 명시.
 *
 *  ⚠ **왜 6 으로 올리지 않았나**(2026-08-26 결정). 버전을 태우는 이유는 딱 하나 —
 *  **앞 버전 본문에 동의한 사람**이 바뀐 본문에 동의한 것으로 취급되는 것을 막기 위해서다.
 *  그때 버전 5 는 아직 **아무에게도 배포되지 않았다**: prod(`main`)의 이 상수는 여전히
 *  '4' 였고, 스토어의 앱도 4 를 담고 있었다. 즉 **버전 5 본문으로 동의한 사용자는 0명**이라
 *  보호할 대상이 없었다. 그래서 5 를 그대로 두고 본문만 고쳤다.
 *  ⚠ **지금은 아니다** — 5 는 2026-09-14 에 `main` 에 올라갔고(#730), 5 를 번들한 앱이 양
 *  스토어에 게재됐다(iOS 2026-09-22). 이제 5 본문을 고치려면 아래 기준대로 **6 을 태운다.**
 *  → **판정 기준: 이 상수가 `main` 에 올라갔는가.** 아직이면 그 번호의 본문은 초안이니
 *    제자리에서 고친다. 이미 올라갔으면 **반드시** 새 번호를 태운다(그때는 동의자가 있다).
 *  '4' (2026-07-30 개정): 제공하지 않는 기능·경로를 고지에서 걷어냈다 — Apple 로그인,
 *  캐릭터 성장/연속 기상 기록, Apple·PortOne 수탁. 결제는 Google Play 인앱결제 단일
 *  경로임을 명시. 마케팅 야간 수신 별도 동의는 발송 시간대 제한(08:00~21:00)으로 대체.
 *  '3' (2026-06-29 개정): 운영 음성 AI 제공자를 ElevenLabs 기준으로 정정하고,
 *  음성=민감정보/생체정보 분류, voice_biometric·overseas_transfer 별도 동의 서버 강제,
 *  Firebase/FCM 수탁 고지를 포함한 처리방침/약관 개정과 동기화한다.
 *  (docs/legal/*.ko.md 의 "최종 개정일"·"정책 버전"과 일치)
 *  '10' (2026-12-30 개정, 1.5): 로그인을 없애고 설치 식별자로 계정을 만든다(`docs/spec/session-and-auth.md` 「로그인 없음」) —
 *  로그인·탈퇴 철회 문구를 걷어냈다. **서버 먼저**(CLAUDE.md) — 9·8 을 실은 앱은 `ACCEPTED_POLICY_VERSIONS` 로 계속 받힌다. */
export const CURRENT_POLICY_VERSION = '10';

/**
 * `POST /user/consents` 가 받는 문서 버전(`document_version`) — **앱이 실제로 보여 준 문서**의 버전이다.
 *
 * 문서 전문은 앱에 실려 있고 두 스토어의 게재 시점은 다르다. 한 버전만 받으면 그 사이 한쪽 앱의 가입·재동의가 409
 * (`POLICY_VERSION_MISMATCH`)로 막힌다 — 새 앱이 먼저 나오면 새 앱이, 서버가 먼저 오르면 옛 앱이. 그래서 개정 동안은
 * 앞 버전도 함께 받고, **보낸 버전 그대로** 기록한다(본 적 없는 문서에 동의한 기록이 남지 않는다).
 * 지금은 [9, 8] 이다(9 = 2026-12-07 축소 개정 — Vertex 삭제·미리듣기 1시간 삭제. 8 은 9판을 실은 1.4 앱을 `minSupported` 로
 * 강제한 뒤 지운다). 7 은 8 을 실은 두 앱(안드로이드 39·iOS 15)을 `minSupported` 로 강제하며 2026-11-30 에 지웠다(8판 재동의와 한 회차).
 * 6 은 2026-10-26 에 지웠다 — 7 을 실은 두 앱(안드로이드 36·iOS 14)을 `minSupported` 로 강제했다(`lib/app-version.ts`).
 * (5 는 2026-10-16 에 지웠다 — Android 33 이하는 `minSupported` 34 로 막았고, iOS 1.2.13(빌드 10, 문서 5)은 실사용자가
 * 없었다.)
 * ⚠ 재동의를 요구하는 개정(그 유형의 `CONSENT_MIN_POLICY_VERSION` 을 올릴 때)도 나눠 낸다 — ① 새 버전도 받되 최소
 *   버전은 그대로 ② 새 앱 게재·옛 앱 차단 ③ 최소 버전 상향·앞 버전 제거. 앞 버전 수락은 ③의 최소 버전을 채우지
 *   못하므로 재동의가 새지 않는다(`docs/spec/consent.md`).
 */
// 10 = 2026-12-30 로그인 없음 개정(1.5). 9 는 10판을 실은 1.5 앱을 `minSupported` 로 강제한 뒤 지운다(8 은 위 그대로).
export const ACCEPTED_POLICY_VERSIONS: readonly string[] = [CURRENT_POLICY_VERSION, '9', '8'];

/**
 * 유형별 **최소 정책 버전** — 기록된 동의가 이 버전 이상이어야 유효하다.
 *
 * privacy 만 5 다(아래 상수의 주석 — 2026-10-16). 나머지가 3 인 이유: 버전 4(2026-07-30)는 수집 항목·수탁사·제공 범위를 **줄이기만 한 축소
 * 개정**이라 어느 유형의 동의 내용도 바뀌지 않았다. 축소된 범위는 이미 받아 둔 동의 안에
 * 들어오므로 재동의 사유가 아니다. 기록은 모두 3 이상이라(2026-09-14 뒤 동의는 5) 전원 그대로 유효하다.
 *
 * ⚠ 버전 5(2026-08-05)에서도 **올리지 않았다.** 판단 근거:
 *   버전 5 는 Apple 을 국외이전 수탁자로 추가하므로 형식만 보면 아래 "새 제3자 제공/국외
 *   이전" 에 해당한다. 그러나 **Apple 로 나가는 데이터는 iOS 앱 이용자의 것뿐이다** —
 *   Android 이용자의 개인정보는 Apple 로 이전되지 않는다. 즉 버전 5 이전 기록을 가진
 *   사용자(전원 Android — iOS 는 5 가 `main` 에 오른 뒤인 2026-09-22 에 처음 게재됐다)에게는
 *   "그 유형의 동의 내용이 실제로 바뀌지" 않았다.
 *   iOS 이용자는 최초 가입 시점에 버전 5 본문으로 동의하므로 기록이 5 로 남아 정확하다.
 *   올리면 iOS 와 무관한 Android 베타 사용자 전원이 재동의 게이트를 다시 보게 되는데,
 *   그 마찰은 그들의 데이터 처리에 아무 변화가 없는데도 발생하는 것이다.
 *   → **이건 법무 판단이므로 사람이 확인할 것.** 되돌리려면 overseas_transfer 를 5 로 올린다.
 *
 * ⚠ **버전 5 본문이 그 뒤에 넓어졌다 — 그래서 `privacy` 는 5 로 올렸다**(2026-10-16). 사용 기록 수집이 수집 항목·
 *   이용 목적·보유 기간(1년)에 추가된 확대 개정이다(`docs/spec/usage-events.md`). 올리는 시점은 그 문서를 실은 앱이
 *   스토어에 있고 옛 앱이 막힌 뒤여야 했다 — 먼저 올리면 옛 앱이 재동의 화면에서 409 로 갇힌다.
 *
 * 올리는 기준: **그 유형의 동의 내용이 실제로 바뀔 때만** 해당 유형만 올린다 —
 * 수집 항목·이용 목적·보유 기간 확대, 새 제3자 제공/국외 이전, 처리 방식 변경 등.
 * 문서 버전(CURRENT_POLICY_VERSION)이 올랐다는 이유만으로 올리지 말 것. 여기서 올린
 * 유형만 재동의 화면에 뜨고, 나머지 유형의 기존 동의(특히 marketing)는 보존된다.
 */
/**
 * **사용 기록을 받기 위해 필요한 privacy 동의 버전.**
 *
 * 그 수집은 정책 버전 5 본문에서 처음 고지됐다(2026-09-07). 그 아래 버전으로 동의한
 * 사용자는 그 고지를 본 적이 없으므로 기록을 받지 않는다 — 재동의를 강제하는 대신
 * (그건 v5 앱이 스토어에 있어야 가능하다) 수집을 멈추는 쪽을 택했다.
 */
export const USAGE_EVENT_MIN_PRIVACY_VERSION = 5;

/**
 * **사용 기록 2판의 세부 칸을 받기 위해 필요한 privacy 동의 버전**(`docs/spec/usage-events.md` §7.5).
 *
 * 2판은 지금 처리방침(7판)이 고지한 범위 — "사건 시각과 알람·목소리·문구 식별자만" — 를 넘는다(앱 버전·플랫폼·준비
 * 시간·바이트·글자 수·실패 코드·정산 수단·권한 출처·결제 화면·광고 보상 단계). 그래서 그 칸과 2판에만 있는 종류는
 * **이 버전 이상의 처리방침에 동의한 뒤의 사건만** 저장한다. 그 전 사람의 기록은 1판 칸만 남기고(2판 종류는 버린다)
 * 200 으로 답한다 — 고지 전에 쌓인 것을 나중에 받아 주는 우회가 생기지 않게, 시각 경계도 그 동의부터다.
 *
 * 8판(2026-10-26)이 그 고지를 실었다(처리방침 1.2). 8판 앱으로 동의한 사람의 사건부터 2판 칸이 저장된다 — 그 앱이
 *   게재되기 전에는 8 로 동의한 사람이 없어 여전히 하나도 저장되지 않는다. 기존 사용자까지 모으려면 privacy 최소 버전을
 *   8 로 올려 재동의를 받는다(2026-10-27 오너 결정, 8판 앱 게재·옛 앱 차단 뒤). 숫자를 낮춰 7판 동의자에게 소급하지 말 것 —
 *   7판 본문은 이 칸을 말하지 않는다.
 */
export const USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION = 8;

export const CONSENT_MIN_POLICY_VERSION: Record<ConsentType, number> = {
  // ⚠ **terms·privacy·overseas_transfer 는 8 이다 — 2026-10-27 오너 결정("들어오는 사람 전원이 8판에 다시 동의한다"),
  //   2026-11-30 에 냈다.** 8판은 사용 기록 2판·운세 사주·카카오 로그인·광고 SDK 를 실은 확대 개정이다. 순서는 위 ①②③ —
  //   8판 앱(안드로이드 39·iOS 15)이 게재되고 Play 단계적 출시가 100% 가 된 뒤 `minSupported` 로 옛 앱을 막는 회차와 함께
  //   올렸다(옛 앱은 업데이트 화면이 먼저 떠 재동의 화면까지 오지 않는다). 마케팅·음성 생체정보·만 14세는 내용이 그대로라
  //   다시 묻지 않는다. 앱 변경 없음 — 서버의 `collect` 가 세 유형을 담아 동의 화면을 띄운다.
  terms: 8,
  // ⚠ **5 다 — 2026-10-16 오너 결정으로 3 에서 올렸다.** 버전 5 본문에 '서비스 이용 기록'(알람 울림·해제·다시 알림·
  //   문구 사용 이력, 보관 1년) 수집이 새로 들어간 **확대 개정**이라 아래 "올리는 기준" 에 그대로 해당한다. 2026-09-14
  //   전에 동의한 사람(기록 3·4 — 2026-10-16 prod 60명, iOS 기기는 0)은 앱에 들어오면 처리방침 **하나만** 다시 동의하는 화면을 본다
  //   (`collect` 에 privacy 만 담긴다. 마케팅을 거절했던 사람에게는 같은 화면에 마케팅이 선택으로 한 번 더 붙는다 —
  //   `routes/user.ts` 의 마케팅 재유도). 그 전에는 재동의를 강제하는 대신 수집을 멈췄다(`USAGE_EVENT_MIN_PRIVACY_VERSION`).
  //   6 이 아니라 5 인 이유: 6(2026-10-16)은 수집 범위를 바꾸지 않은 정정이라 5 로 동의한 사람은 다시 묻지 않는다.
  //   ⚠ 순서: 재동의를 낼 수 있는 앱은 문서 6 이상을 실은 앱뿐이다(`ACCEPTED_POLICY_VERSIONS`). 안드로이드는 34 미만을
  //   `minSupported` 로 막았고(#911). iOS 기기의 기록은 전부 5 이상이지만(첫 게재 2026-09-22) 기록 3·4 인 안드로이드
  //   계정이 옛 iOS 앱(문서 5)으로 로그인할 수는 있다 — 그래서 이 값은 iOS `minSupported` 를 문서 6 빌드(12)로 올린 뒤에
  //   prod 에 냈다(2026-10-19, #918).
  privacy: 8,
  age14: 3,
  marketing: 3,
  voice_biometric: 3,
  overseas_transfer: 8,
};

/**
 * ⚠ **한 번 받은 동의는 다시 묻지 않는다 — 약관이 바뀌어 받아야 하는 경우만 예외**
 * (2026-08-26 확정). 이 파일에서 그 규칙을 집행하는 레버가 위 `CONSENT_MIN_POLICY_VERSION`
 * 하나다. 여기를 올리지 않는 한 이미 `agreed=1` 로 기록된 동의는 **어떤 경로에서도 다시
 * 요구되지 않는다** — 가입 때 받았든 첫 목소리를 등록할 때 받았든 마찬가지고, 두 번째·세
 * 번째 목소리를 등록할 때도 묻지 않는다.
 *
 * 그래서 "문서 버전이 올랐으니 최소 버전도 올린다" 는 **금지**다. 올리는 기준은 위 주석대로
 * **그 유형의 동의 내용이 실제로 바뀌었는가** 하나이고, 올린 유형만 재동의 화면에 뜬다.
 *
 * 2026-08-24 보완분(원본 음성 보관 기간 정정·국외 이전 필수 명시)에 대해서도 **올리지
 * 않았다.** 버전 5 자체가 미배포라 그 본문으로 동의한 사람이 없고(위 주석), 기존 사용자가
 * 동의한 3 의 내용은 바뀌지 않았기 때문이다. 새로 가입하는 사람은 보완된 본문으로 동의한다.
 *
 * 규칙 전문과 화면별 판정은 `docs/spec/consent.md` 의 「한 번 받은 동의는 다시 묻지 않는다」.
 */

/** 유형별 최신 동의 1건의 상태. version 은 파싱된 정수(파싱 실패 시 0). */
type LatestConsent = {
  agreed: boolean;
  version: number;
  validSinceMs: number | null;
  /** [USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION] 이상 동의를 연속으로 충족하기 시작한 시각(그 유형 기준). */
  detailSinceMs: number | null;
};
export type LatestConsentMap = ReadonlyMap<string, LatestConsent>;

/** 정책 버전 문자열('1'…'4') → 정수. 파싱 불가/빈 값은 0 으로 떨어뜨려 재동의를 요구한다. */
function parsePolicyVersion(raw: string): number {
  const trimmed = raw.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : 0;
}

/**
 * 저장된 기록의 버전을 읽을 때 쓰는 정규화.
 *
 * 현재 문서 버전보다 **큰** 값은 우리가 발급한 적이 없다 — 서버가 버전을 고정하기 전에는
 * 클라가 보낸 값을 그대로 저장했기 때문에, 위조·버그로 들어온 `999` 같은 행이 이미 남아 있을
 * 수 있다. 유효성 판정이 한쪽(최소 버전 이상)만 보기 때문에 그런 행은 **이후 모든 재동의를
 * 영구히 무력화한다.** 쓰기를 고정한 것만으로는 닫히지 않는 경로라(과거 행은 그대로다)
 * 읽는 쪽에서 0 으로 떨어뜨려 '답한 적 없음'으로 되돌린다 — 모르면 다시 묻는 쪽이 안전하다.
 */
function sanitizeStoredPolicyVersion(raw: string): number {
  const parsed = parsePolicyVersion(raw);
  return parsed > parsePolicyVersion(CURRENT_POLICY_VERSION) ? 0 : parsed;
}

/** 알 수 없는 유형은 현재 문서 버전을 요구한다(fail-safe). */
function minPolicyVersionOf(type: string): number {
  return (
    CONSENT_MIN_POLICY_VERSION[type as ConsentType] ?? parsePolicyVersion(CURRENT_POLICY_VERSION)
  );
}

/** 서버의 SQLite UTC 시각. 초 단위 옛 기록은 동의 전 같은 초의 사건을 받지 않도록 다음 초부터다. */
function consentTimeUpperBound(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  const utc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(utc)) return null;
  const ms = Date.parse(utc);
  if (!Number.isFinite(ms)) return null;
  return ms + (/T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(utc) ? 1000 : 0);
}

/** 유형별 최신 상태와 현재 기준을 연속 충족한 시작 시각. 거절·버전 미달 이전으로 거슬러 가지 않는다. */
export async function loadLatestConsents(
  db: DbExecutor,
  userIdPK: string,
): Promise<LatestConsentMap> {
  const res = await db.execute(latestConsentsStatement(userIdPK));
  return latestConsentsFromRows(res.rows);
}

/** [loadLatestConsents] 의 조회문 — 인증 미들웨어가 계정 조회와 한 번에(batch) 보낼 때 쓴다. 결과는 [latestConsentsFromRows] 로. */
export function latestConsentsStatement(userIdPK: string): { sql: string; args: string[] } {
  return {
    // 옛 created_at 은 초 단위이고 새 기록도 같은 밀리초에 겹칠 수 있다.
    // rowid(삽입 순서)를 보조 정렬로 두어 동점이면 마지막 삽입을 최신으로 선택한다.
    sql: `SELECT consent_type, policy_version, agreed, created_at
          FROM user_consents WHERE user_id = ? ORDER BY created_at DESC, rowid DESC`,
    args: [userIdPK],
  };
}

/**
 * 한 사람의 동의 행(**최신이 먼저** — `created_at DESC, rowid DESC`)에서 유형별 최신 상태를 만든다.
 * 여러 사람을 한 번에 읽는 자리(관리자 콘솔의 발송 대상·집계)가 사람마다 조회하지 않도록 판정만 떼어 냈다.
 */
export function latestConsentsFromRows(
  rows: ReadonlyArray<Record<string, unknown>>,
): LatestConsentMap {
  const latest = new Map<string, LatestConsent>();
  const ended = new Set<string>();
  const detailEnded = new Set<string>();
  for (const row of rows) {
    const type = String(row.consent_type);
    const record: LatestConsent = {
      agreed: Number(row.agreed) === 1,
      version: sanitizeStoredPolicyVersion(String(row.policy_version)),
      validSinceMs: null,
      detailSinceMs: null,
    };
    const current = latest.get(type) ?? record;
    latest.set(type, current);
    if (!detailEnded.has(type)) {
      if (!record.agreed || record.version < USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION) detailEnded.add(type);
      else {
        current.detailSinceMs = consentTimeUpperBound(row.created_at);
        if (current.detailSinceMs === null) detailEnded.add(type);
      }
    }
    if (ended.has(type)) continue;
    if (!record.agreed || record.version < minPolicyVersionOf(type)) {
      ended.add(type);
      continue;
    }
    current.validSinceMs = consentTimeUpperBound(row.created_at);
    if (current.validSinceMs === null) ended.add(type);
  }
  return latest;
}

/** 사용 기록은 현재 동의뿐 아니라 사건이 발생할 때의 고지·필수 동의도 충족해야 한다. */
export function usageEventConsentSince(latest: LatestConsentMap): number | null {
  if (
    missingConsentTypesFrom(latest, GENERAL_REQUIRED_CONSENTS).length > 0 ||
    (latest.get('privacy')?.version ?? 0) < USAGE_EVENT_MIN_PRIVACY_VERSION
  ) return null;
  let since = 0;
  for (const type of GENERAL_REQUIRED_CONSENTS) {
    const start = latest.get(type)?.validSinceMs;
    if (start == null) return null;
    since = Math.max(since, start);
  }
  return since;
}

/**
 * 사용 기록 **2판 세부 칸**을 받기 시작하는 시각 — 1판 경계([usageEventConsentSince]) 뒤이고, privacy 가
 * [USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION] 이상을 연속으로 충족하기 시작한 뒤다. 아니면 null(받지 않는다).
 */
export function usageEventDetailConsentSince(latest: LatestConsentMap): number | null {
  const base = usageEventConsentSince(latest);
  const privacy = latest.get('privacy');
  if (base === null || !privacy || privacy.version < USAGE_EVENT_DETAIL_MIN_PRIVACY_VERSION) return null;
  const since = privacy.detailSinceMs;
  return since == null ? null : Math.max(base, since);
}

/**
 * 그 유형에 대해 **최소 버전 이상으로 답한 기록이 있는가**(동의/거절 무관).
 * 선택 동의(marketing)는 거절도 유효한 응답이라 다시 물으면 안 되므로 agreed 를 보지 않는다.
 */
export function consentAnswerIsCurrent(latest: LatestConsentMap, type: string): boolean {
  const cur = latest.get(type);
  return !!cur && cur.version >= minPolicyVersionOf(type);
}

/** types 중 (미기록 | 미동의 | 최소 버전 미달) 인 것 — 필수 동의 충족 판정의 단일 구현. */
export function missingConsentTypesFrom(
  latest: LatestConsentMap,
  types: readonly string[],
): string[] {
  return types.filter((type) => {
    const cur = latest.get(type);
    return !cur || !cur.agreed || cur.version < minPolicyVersionOf(type);
  });
}

/** requiredTypes 중 충족되지 않은 유형 전부. */
export async function missingConsentTypes(
  db: DbExecutor,
  userIdPK: string,
  requiredTypes: readonly string[],
): Promise<string[]> {
  if (requiredTypes.length === 0) return [];
  return missingConsentTypesFrom(await loadLatestConsents(db, userIdPK), requiredTypes);
}

/** 충족되지 않은 첫 유형(없으면 null). 403 응답에 어떤 동의가 빠졌는지 싣는 용도. */
/**
 * 빠진 유형이 **전부 '동의는 했는데 최소 버전에 못 미침'**(재동의 대기)인가. 거절·미동의가 하나라도 섞이면 false.
 *
 * 최소 버전을 올리는 회차(예: 8판 재동의 — 2026-11-30)에는 멀쩡히 동의한 사람도 앱을 열어 다시 동의할 때까지 '빠짐' 이 된다.
 * 그걸 철회처럼 다루면 되돌릴 수 없는 처리(사전렌더 실패 횟수 소진 → `failed`)가 일어난다 — 그 자리는 이 판정으로 미룬다.
 */
export function awaitsReconsentOnly(latest: LatestConsentMap, missing: readonly string[]): boolean {
  return missing.length > 0 && missing.every((type) => latest.get(type)?.agreed === true);
}

export async function missingConsentType(
  db: DbExecutor,
  userIdPK: string,
  requiredTypes: readonly string[],
): Promise<string | null> {
  return (await missingConsentTypes(db, userIdPK, requiredTypes))[0] ?? null;
}

export async function needsConsent(
  db: DbExecutor,
  userIdPK: string,
  requiredTypes: readonly string[],
): Promise<boolean> {
  return (await missingConsentTypes(db, userIdPK, requiredTypes)).length > 0;
}
