/**
 * 인증 관련 요청/응답 스키마.
 *
 * 이메일+비밀번호 가입/로그인, 이메일 인증 코드(6자리), Google
 * 소셜 로그인, 그리고 공통 인증 응답(JWT 토큰 + 사용자 요약)을 정의한다.
 * 백엔드 `routes/auth.ts` 가 이 스키마로 입력을 검증한다.
 */
import { z } from 'zod';

const PasswordSchema = z
  .string()
  .min(8, '비밀번호는 최소 8자 이상이어야 합니다')
  .max(128, '비밀번호는 최대 128자까지 허용됩니다')
  .regex(/[A-Za-z]/, '영문자를 최소 1자 포함해야 합니다')
  .regex(/[0-9]/, '숫자를 최소 1자 포함해야 합니다');

const ARABIC_INDIC_ZERO = 0x0660;
const PERSIAN_ZERO = 0x06f0;
const FULLWIDTH_ZERO = 0xff10;
const NON_ASCII_CODE_DIGIT_RE = /[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g;

/**
 * 인증 코드의 형식을 보기 **전에** 거치는 정규화 — 입력 규칙의 **서버 2차**다
 * (앱 1차는 안드로이드 `sanitizeVerificationCode`, iOS `InputSanitizer.sanitizeVerificationCode`).
 *
 * 하는 일은 둘뿐이다: 앞뒤 공백을 걷고, 아라비아-인도(U+0660–0669)·페르시아(U+06F0–06F9)·
 * 전각(U+FF10–FF19) 숫자를 **같은 값의 ASCII 숫자**로 바꾼다.
 *
 * 왜 필요한가: 형식 검사(`\d{6}`)는 ASCII 숫자만 받는다. 그런 숫자를 내는 키보드로 친 코드는
 * 값이 맞아도 형식에서 떨어져 **틀린 횟수도 세지 않고 영영 통과하지 못했다** — 화면은 그동안
 * "맞지 않아요" 라고 했다. 스토어에 이미 나가 있는 앱에 닿는 길은 이 변환뿐이다
 * (`docs/spec/session-and-auth.md` 「코드는 ASCII 숫자 여섯 자다」).
 *
 * ⚠ **그 밖의 글자는 손대지 않는다.** 가운데 공백·하이픈·글자는 지우지 않는다 — 그대로 남아
 * 형식 검사에서 `AUTH_VALIDATION_FAILED` 로 떨어진다(횟수를 세지 않는다). 여기서 지우기 시작하면
 * "무엇이든 숫자만 남기면 통과" 가 되어 앱의 새니타이저와 규칙이 둘이 된다.
 *
 * 인증 확인·가입·비밀번호 재설정 확정이 모두 [EmailVerificationCodeSchema] 를 지나므로, 코드
 * 해시(`hashEmailVerificationCode`)도 **바뀐 값으로** 만들어진다 — 발급 때는 서버가 만든 ASCII
 * 여섯 자를 해시하므로 두 값이 만난다.
 */
export function normalizeVerificationCode(raw: string): string {
  return raw.trim().replace(NON_ASCII_CODE_DIGIT_RE, (digit) => {
    const codePoint = digit.charCodeAt(0);
    const zero =
      codePoint >= FULLWIDTH_ZERO
        ? FULLWIDTH_ZERO
        : codePoint >= PERSIAN_ZERO
          ? PERSIAN_ZERO
          : ARABIC_INDIC_ZERO;
    return String(codePoint - zero);
  });
}

export const EmailVerificationCodeSchema = z
  .string()
  .transform(normalizeVerificationCode)
  // 형식 검사는 **바꾼 뒤의 값**에 건다. JS 의 `\d` 는 유니코드 플래그가 없으면 ASCII `[0-9]` 뿐이라,
  // 위에서 바꾸지 않은 다른 문자 체계의 숫자(데바나가리 등)는 여전히 거절된다.
  // (`refine` 이 아니라 `pipe` 로 잇는다 — 400 응답의 `issues` 에 실리는 형식 오류의 모양이 예전 그대로다.)
  .pipe(z.string().regex(/^\d{6}$/, '인증 코드는 6자리 숫자여야 합니다'));

/**
 * 이메일 **형식 규칙의 단일 출처** — 서버·안드로이드·iOS 가 이 한 줄을 베껴 쓴다.
 *
 * 예전에는 규칙이 셋으로 갈라져 있었다: 서버는 zod 의 `.email()`, 안드로이드는
 * `android.util.Patterns.EMAIL_ADDRESS`, iOS 는 화면 안에 박힌 자체 정규식이었다.
 * 셋 다 "이메일처럼 생겼는가" 를 보지만 **받는 글자가 서로 달랐다.**
 *  - 앱 둘은 로컬 파트에 **아포스트로피를 허용하지 않았다.** 서버는 허용한다 —
 *    그래서 `o'brien@example.com` 으로 가입한 사람은 **앱에서 로그인 자체가
 *    불가능**했다(계정 잠금). CLAUDE.md 「남기는 것: 따옴표·세미콜론·하이픈 —
 *    "O'Brien" 은 정당한 이름이다」와 정면으로 어긋난다.
 *  - 반대로 앱 둘은 `%` 를 허용했는데 서버는 거부한다 — 앱은 통과시키고 서버가
 *    400 으로 잘라, 사용자는 왜 막히는지 모른 채 같은 주소를 다시 친다.
 *
 * ⚠ **이 값은 좁히면 안 된다.** 좁히는 순간 그 형태로 이미 가입한 사람이 로그인을
 * 못 한다. 지금 값은 zod 4.6.2 의 `z.string().email()` 기본 정규식과 **동작이 같고**
 * (`test/schemas.test.ts` 가 로컬·도메인·TLD 조각을 곱한 표로 대조해 고정한다),
 * 이스케이프만 Java/ICU 에서도 같은 뜻이 되도록 `\-` → 클래스 맨 끝 `-` 로 바꿔 적었다.
 *
 * 앱의 짝은 2026-12-30 로그인과 함께 두 앱에서 지웠다(`docs/spec/session-and-auth.md` 「로그인 없음」). 서버는 옛 앱(1.4.x)의
 * 이메일 가입·로그인을 위해 남겨 두고, 옛 로그인 라우트를 지우는 3단계에서 함께 지운다.
 */
export const EMAIL_PATTERN =
  "^(?:[A-Za-z0-9_'+-]+\\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\\.)+[A-Za-z]{2,}$";

const EMAIL_RE = new RegExp(EMAIL_PATTERN);

/**
 * 형식을 보기 **전에** 거치는 정규화. 자동완성·복사붙여넣기가 붙이는 앞뒤 공백과
 * 대문자를 여기서 걷어낸다 — 순서가 뒤집히면 공백 하나에 400 이 난다.
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * 이메일을 받는 **모든** 요청이 쓰는 스키마. 새 경로가 이메일을 받으면 자체
 * `z.string().email()` 을 쓰지 말고 이걸 가져다 쓴다 — 같은 값에 규칙이 여러 개면
 * 가장 느슨한 경로가 실질 규칙이 된다.
 *
 * `issue.path` 는 계속 필드 한 칸(`['email']`)이다 — 백엔드의
 * `isEmailOnlyValidationFailure` 가 그걸 보고 `AUTH_EMAIL_INVALID` 로 답한다.
 */
export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => EMAIL_RE.test(value), {
    message: '이메일 주소 형식이 올바르지 않습니다',
  });

export const EmailVerificationRequestSchema = z.object({
  email: EmailSchema,
});

export const EmailVerificationConfirmRequestSchema = z.object({
  email: EmailSchema,
  code: EmailVerificationCodeSchema,
});

export const PasswordResetRequestSchema = z.object({
  email: EmailSchema,
});

export const PasswordResetConfirmRequestSchema = z.object({
  email: EmailSchema,
  code: EmailVerificationCodeSchema,
  password: PasswordSchema,
});

/**
 * 목소리 프로필 이름 상한. 사람 이름이 아니라 라벨이라("엄마 목소리(2024년 녹음)") 조금 길게 둔다
 * (계정 닉네임과 그 30자 상한은 2026-10-29 에 없앴다). 값이 여기 한 곳에만 있어야 앱·서버가 갈라지지 않는다.
 */
export const VOICE_NAME_MAX_LENGTH = 50;

/**
 * 표시 이름(목소리 프로필 이름·호칭) 글자 규칙 — **모든 경로가 이걸 쓴다.**
 *
 * 예전에는 경로마다 달랐다: 가입은 `max(64)` 에 trim 도 없어 공백만인 이름이 통과했고,
 * `PATCH /user/me` 는 trim + 30자였으며, 구글 로그인은 검증이 아예 없었다. 같은 값에 규칙이 셋이면
 * 가장 느슨한 경로가 실질 규칙이 된다.
 *
 * 걸러내는 문자는 앱의 `sanitizeDisplayName` 과 같은 이유다 — 제어문자는 로그를 깨고,
 * 제로폭·양방향 문자는 눈에 안 보이는 채로 다른 이름을 만들어 사칭에 쓰인다.
 * 양방향은 **방향 표식(U+061C ALM · U+200E LRM · U+200F RLM)까지** 포함한다 —
 * 삽입/오버라이드(U+202A~)·격리(U+2066~)만 막으면 표식으로 같은 일을 할 수 있다(Codex #672 P2). 이름은 화면·
 * 알림·로그에 그대로 실린다. 줄바꿈·탭은 공백으로 바꾼다.
 * 따옴표·하이픈 같은 정당한 문장부호는 남긴다 — SQL 은 `?`-바인딩이 막는다.
 */
// eslint-disable-next-line no-control-regex -- 제어문자를 **일부러** 매칭한다. 걸러내는 게 목적이다.
const INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\uFEFF\u202A-\u202E\u2066-\u2069]/g;

export function normalizeDisplayName(raw: string): string {
  return (
    raw
      // 줄바꿈·탭은 지우지 않고 공백으로 — 지우면 없던 한 단어가 만들어진다.
      .replace(/[\r\n\t]/g, ' ')
      .replace(INVISIBLE_RE, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  email_verification_code: EmailVerificationCodeSchema,
  // ⚠ **닉네임은 받지 않는다**(2026-10-29 오너 — 혼자 쓰는 앱이라 부를 이름이 필요 없다). 1.3 앱은 보내지 않고, 옛 앱이
  //   보내던 `name` 은 모르는 키라 버려진다(1.3 강제 업데이트 뒤 형식 검사도 뺐다).
});

/**
 * 로그인 요청.
 *
 * ⚠ **이메일은 형식을 보기 전에 정규화한다.** `trim()`·`toLowerCase()` 를 `.email()`
 * **앞**에 두는 것이 전부지만, 순서가 뒤집히면 앞뒤 공백 하나에 400 이 난다. 예전에는
 * 여기서 `z.string().email()` 만 보고 정규화는 라우트(`routes/auth.ts`)가 **검증 뒤에**
 * 했다 — 그래서 자동완성·복사붙여넣기가 붙인 공백이나 대문자로 친 주소가 DB 까지
 * 가 보지도 못하고 `AUTH_VALIDATION_FAILED` 로 잘렸다. 가입(`RegisterRequestSchema`)도
 * 라우트에서 `normalizeEmail` 로 같은 값을 만들므로, 저장된 행과 여기서 조회하는
 * 키는 계속 일치한다. 정규화·형식 판정은 이제 [EmailSchema] 한 곳에 있다.
 *
 * 비밀번호는 **존재만 확인한다**(정책 재검증 금지). 로그인에 `PasswordSchema` 를 걸면
 * 규칙을 올린 날 옛 비밀번호를 쓰던 사람이 로그인 자체를 못 하게 되고, 그건 사용자에게
 * "비밀번호가 틀렸다" 로 읽힌다.
 */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(128),
});

export const GoogleLoginRequestSchema = z.object({
  id_token: z.string().min(1),
});

// Sign in with Apple. 앱이 `ASAuthorizationAppleIDCredential` 에서 얻은 값을 그대로 보낸다.
//
// - `identity_token`: 애플이 서명한 JWT. 서버가 애플 공개키(JWKS)로 검증한다.
// - `nonce`: 앱이 만든 원본 nonce 의 **SHA-256 hex**. 재생 공격 방지용이라 선택이지만
//   앱은 항상 보내야 한다(옛 iOS 코드의 `NonceGenerator.swift` 가 이 값을 만든다).
// - 이름(`full_name`)은 받지 않는다 — 닉네임은 2026-10-29 에 없앴다. 옛 앱이 보내도 모르는 키라 버려진다.
// - `authorization_code`: 탈퇴 때 애플 연결을 끊으려면 refresh token 이 필요하고, 그걸
//   얻는 유일한 재료가 이 코드다(**5분·1회용**이라 로그인 순간에 바로 교환해야 한다).
//   옛 앱은 안 보내므로 optional 이다 — 없으면 폐기 없이 로그인만 된다.
export const AppleLoginRequestSchema = z.object({
  identity_token: z.string().min(1),
  nonce: z.string().min(1).max(256).optional(),
  authorization_code: z.string().min(1).max(2048).optional(),
});

// 카카오 로그인(2026-11-14). 앱이 카카오 SDK(카카오톡 또는 카카오계정 로그인)로 받은 **액세스 토큰**을 보낸다.
// 서버가 카카오 API 로 우리 앱의 토큰인지·회원번호·인증된 이메일을 확인한다(`lib/kakao-oauth.ts`).
export const KakaoLoginRequestSchema = z.object({
  access_token: z.string().min(1).max(4096),
});

// ── 설치 식별자 계정(2026-12-30, 1.5 — `docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」) ──
//
// 앱이 처음 열릴 때 한 번 만드는 무작위 UUID(v4)가 계정의 열쇠다. 기기 ID 를 쓰지 않는다. 서버는 이 값의 SHA-256 만
// 저장한다 — 원문은 비밀번호처럼 다룬다(로그에 남기지 않는다).

/** 설치 식별자를 받는 플랫폼. `app_installs.platform` 의 CHECK 와 같은 목록이다(마이그레이션 #164). */
export const INSTALL_PLATFORMS = ['android', 'ios'] as const;
export const InstallPlatformSchema = z.enum(INSTALL_PLATFORMS);
export type InstallPlatform = z.infer<typeof InstallPlatformSchema>;

/**
 * 설치 식별자 — UUID 형식만 받는다(어긋나면 400 `INSTALL_ID_INVALID`). 대소문자는 가리지 않는다 — iOS 의
 * `UUID().uuidString` 은 대문자다. 서버는 소문자로 바꾼 뒤 해시한다(같은 설치가 두 해시로 갈라지지 않게).
 */
export const InstallIdSchema = z.uuid();

/** `POST /auth/install`(익명 계정을 찾거나 만든다)·`POST /auth/install/adopt`(옛 로그인 계정을 바꾼다)의 바디. */
export const InstallSessionRequestSchema = z.object({
  install_id: InstallIdSchema,
  platform: InstallPlatformSchema,
});
export type InstallSessionRequest = z.infer<typeof InstallSessionRequestSchema>;
export const InstallAdoptRequestSchema = InstallSessionRequestSchema;
export type InstallAdoptRequest = InstallSessionRequest;

/**
 * 인증 응답의 `user`. `email` 은 익명 계정(자리표시 주소 `<id>@anonymous.invalid`)이면 **null** 이다 — 자리표시 값은
 * 응답·JWT 어디에도 싣지 않는다. 옛 로그인 계정(아직 바꾸지 않은)은 저장된 주소 그대로다.
 */
export const AuthUserResponseSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  plan: z.string(),
  dynamic_prompt_settings: z.unknown(),
});
export type AuthUserResponse = z.infer<typeof AuthUserResponseSchema>;

/** `POST /auth/install` 의 응답. `created` 는 이번 호출이 새 익명 계정을 만들었는가다(약관 동의부터 받아야 하는 계정). */
export const InstallSessionResponseSchema = z.object({
  token: z.string(),
  user: AuthUserResponseSchema,
  created: z.boolean(),
});
export type InstallSessionResponse = z.infer<typeof InstallSessionResponseSchema>;

/** `POST /auth/install/adopt` 의 응답 — 바꾼 계정의 토큰(세대는 그대로)과 `user`. */
export const InstallAdoptResponseSchema = z.object({
  token: z.string(),
  user: AuthUserResponseSchema,
});
export type InstallAdoptResponse = z.infer<typeof InstallAdoptResponseSchema>;

/**
 * 결제 확정(`/billing/apple/confirm`·`/billing/google/confirm`)의 선택 칸 — 사용자가 **'구매 복원' 을 눌렀을 때만**
 * `true` 를 싣는다. 결제의 주인이 다른 살아 있는 계정이면 403 대신 이 설치를 그 계정으로 옮긴다. 앱 시작의 자동 결제
 * 대조는 싣지 않는다(모르는 사이 계정이 바뀌면 안 된다). 없거나 false 면 예전 그대로다.
 */
export const AllowAccountMoveSchema = z.boolean().optional();

/** 계정을 옮긴 결제 확정 응답에 **더해지는** 칸 — 앱은 `token` 으로 세션을 갈아 끼우고 화면을 다시 불러온다. */
export const StoreConfirmAccountMovedSchema = z.object({
  token: z.string(),
  user: AuthUserResponseSchema,
  account_moved: z.literal(true),
});
export type StoreConfirmAccountMoved = z.infer<typeof StoreConfirmAccountMovedSchema>;
