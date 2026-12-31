import { Hono, type Context } from 'hono';
import type { Client } from '@libsql/client/web';
import type { Env, AppEnv } from '../types';
import { authMiddleware } from '../middleware/auth';
import { getDB } from '../lib/db';
import { logRouteError, logStructured } from '../lib/logger';
import { jsonError } from '../lib/api-error';
import type { ErrorCode } from '@alarmtalk/shared';
import { typedRow } from '../lib/db-types';
import { DUMMY_BCRYPT_HASH, hashPassword, verifyPassword } from '../lib/password';
import { signAppJwt, verifyAppJwt } from '../lib/jwt';
import {
  RegisterRequestSchema,
  LoginRequestSchema,
  GoogleLoginRequestSchema,
  AppleLoginRequestSchema,
  KakaoLoginRequestSchema,
  InstallSessionRequestSchema,
  InstallAdoptRequestSchema,
  EmailVerificationRequestSchema,
  EmailVerificationConfirmRequestSchema,
  PasswordResetRequestSchema,
  PasswordResetConfirmRequestSchema,
  normalizeEmail,
} from '@alarmtalk/shared';
import { verifyGoogleIdToken } from '../lib/oauth';
import { verifyAppleIdToken } from '../lib/apple-oauth';
import { unlinkKakaoUser, verifyKakaoAccessToken } from '../lib/kakao-oauth';
import { appleSignInConfig, exchangeAppleAuthorizationCode, revokeAppleToken } from '../lib/apple-revoke';
import { cancelPendingDeletionOnSignIn } from '../lib/account-deletion';
import {
  anonymousEmailFor,
  hashInstallId,
  issueAccountSession,
  publicEmail,
  userJson,
} from '../lib/install-accounts';
import { withWriteTransaction } from '../lib/transactions';
import { recordAppPresence } from '../middleware/appPresence';
import {
  EMPTY_DYNAMIC_PROMPT_SETTINGS,
  dynamicPromptSettingsFromRow,
} from '../lib/dynamic-prompt-settings';
import {
  EMAIL_VERIFICATION_DAILY_CAP,
  EMAIL_VERIFICATION_MAX_ATTEMPTS,
  EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS,
  EMAIL_VERIFICATION_TTL_SECONDS,
  emailVerificationExpiresAt,
  generateEmailVerificationCode,
  hashEmailVerificationCode,
  sendEmailVerificationCode,
  sendPasswordResetCode,
  shouldExposeDebugEmailCode,
} from '../lib/email-verification';


const auth = new Hono<{ Bindings: Env }>();
const EMAIL_VERIFICATION_PURPOSE_REGISTER = 'register';
const EMAIL_VERIFICATION_PURPOSE_RESET = 'reset';

/**
 * 검증 실패가 **이메일 하나뿐**인가.
 *
 * 비밀번호 누락 같은 게 섞여 있으면 false 다 — 그때 이메일만 지목해 말하면 사용자는
 * 멀쩡한 주소를 고쳐 치며 헤맨다. zod 의 `issue.path` 는 로그인 바디에선 최상위 키
 * 한 칸짜리다(중첩 객체가 없다).
 */
function isEmailOnlyValidationFailure(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }>,
): boolean {
  return (
    issues.length > 0 &&
    issues.every((issue) => issue.path.length === 1 && issue.path[0] === 'email')
  );
}


type EmailVerificationRow = {
  id: string;
  code_hash: string;
  attempts: number | string | null;
  expires_at: string;
};

type EmailVerificationCheck =
  // 통과한 줄의 id 는 돌려주지 않는다 — 소모는 그 줄 하나가 아니라 주소·용도 단위다
  // (`consumeEmailVerificationCodes`).
  | { ok: true }
  // code 는 **목록에 있는 코드**여야 한다 — 그대로 응답에 실려 앱이 분기하는 값이다.
  | { ok: false; status: 400 | 429; code: ErrorCode; message: string };

/**
 * 그 주소·그 용도의 **가장 새 코드 하나**로 판정한다(`docs/spec/session-and-auth.md` 「이메일 인증 코드」).
 * 순서는 없음 → 만료 → 상한 → 대조다.
 *
 * ⚠ **상한 확인과 세기는 한 문장이다**(2026-10-11). 줄을 읽고 숫자를 대조한 뒤
 * `SET attempts = attempts + ? WHERE id = ? AND attempts < ?` 하나로 확정한다 — 틀렸으면 +1, 맞았으면 +0.
 * 예전에는 읽은 횟수로 상한을 보고 틀리면 따로 +1 했다. 같은 순간에 온 요청은 모두 상한 아래를 읽으므로
 * **보낸 수만큼 대조받았고**(맞는 숫자가 섞여 있으면 통과했다) 횟수는 상한을 넘어 올라갔다. 이 문장이 0행이면
 * 읽은 뒤 그 사이에 상한이 찬 것이라 맞는 숫자도 429 다.
 *  - 두 문장(확인 → +1)으로 나누지 말 것 — 그 사이가 다시 열린다.
 *  - 맞는 코드도 이 문장을 지나게 둘 것 — 읽은 값만으로 통과시키면 같은 순간의 추측 가운데 맞는 하나는 상한과
 *    상관없이 통과한다. +0 이라 맞는 코드는 횟수를 쓰지 않는다(인증 확인과 가입이 같은 코드를 두 번 판정한다).
 *
 * '가장 새 것' 은 발급 시각, 같은 초면 나중에 넣은 줄(`rowid`)이다 — 다시 받기 간격(`shouldSkipEmailCodeSend`)이
 * 같은 순서로 고른다.
 */
async function checkEmailVerificationCode(
  db: Client,
  env: Env,
  email: string,
  code: string,
  purpose: string = EMAIL_VERIFICATION_PURPOSE_REGISTER,
): Promise<EmailVerificationCheck> {
  const result = await db.execute({
    // created_at 은 초 단위라 같은 순간에 보낸 두 코드가 동점이 된다. rowid(삽입 순서)를 보조 정렬로 둔다.
    sql: `SELECT id, code_hash, attempts, expires_at
          FROM email_verification_codes
          WHERE email = ? AND purpose = ? AND consumed_at IS NULL
          ORDER BY created_at DESC, rowid DESC
          LIMIT 1`,
    args: [email, purpose],
  });

  if (result.rows.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'AUTH_EMAIL_CODE_INVALID',
      message: 'Invalid email verification code',
    };
  }

  const row = typedRow<EmailVerificationRow>(result.rows[0]!);
  if (Date.parse(row.expires_at) <= Date.now()) {
    return {
      ok: false,
      status: 400,
      code: 'AUTH_EMAIL_CODE_EXPIRED',
      message: 'Email verification code expired',
    };
  }

  const attemptsExceeded: EmailVerificationCheck = {
    ok: false,
    status: 429,
    code: 'AUTH_EMAIL_CODE_ATTEMPTS_EXCEEDED',
    message: 'Too many email verification attempts',
  };
  // 이미 찬 코드는 쓰지 않고 돌려보낸다. 권위 있는 확인은 아래 문장이다 — 이 값은 읽은 순간의 것이다.
  if (Number(row.attempts ?? 0) >= EMAIL_VERIFICATION_MAX_ATTEMPTS) return attemptsExceeded;

  const expectedHash = await hashEmailVerificationCode(email, code, env.PASSWORD_PEPPER);
  const matched = expectedHash === row.code_hash;
  const counted = await db.execute({
    sql: `UPDATE email_verification_codes
          SET attempts = attempts + ?
          WHERE id = ? AND attempts < ?`,
    args: [matched ? 0 : 1, row.id, EMAIL_VERIFICATION_MAX_ATTEMPTS],
  });
  if ((counted.rowsAffected ?? 0) === 0) return attemptsExceeded;

  if (!matched) {
    return {
      ok: false,
      status: 400,
      code: 'AUTH_EMAIL_CODE_INVALID',
      message: 'Invalid email verification code',
    };
  }

  return { ok: true };
}

/**
 * 코드를 다 쓴다 — 가입·재설정 확정이 **성공한 뒤에만** 부른다(인증 확인은 쓰지 않는다).
 *
 * 그 주소·그 용도의 **쓰지 않은 코드를 전부** 함께 쓴 것으로 적는다 — 판정에 쓴 줄 하나가 아니다.
 * 판정은 쓰지 않은 코드 중 가장 새 것만 보므로(`checkEmailVerificationCode`), 그 줄 하나만 적으면
 * 바로 앞에 받은 코드가 '가장 새 것' 으로 올라와 제 수명(10분)이 다할 때까지 **다시 통한다.**
 * 메일은 "가장 최근에 받은 코드만 쓸 수 있어요" 라고 약속하고, 재설정이면 방금 바꾼 비밀번호를 그
 * 앞 코드로 한 번 더 바꿀 수 있다(`docs/spec/session-and-auth.md` 「이메일 인증 코드」).
 *
 * ⚠ `WHERE id = ?` 로 되돌리지 말 것. 문장도 하나로 둔다 — 판정한 줄과 앞 코드를 따로 적으면 그
 * 사이에 앞 코드가 통한다.
 */
async function consumeEmailVerificationCodes(
  db: Client,
  email: string,
  purpose: string,
): Promise<void> {
  await db.execute({
    sql: `UPDATE email_verification_codes
          SET consumed_at = datetime('now')
          WHERE email = ? AND purpose = ? AND consumed_at IS NULL`,
    args: [email, purpose],
  });
}

/** 최근 24시간 발급 이력 한 줄 — 다시 받기 간격·하루 상한 판정에 쓴다. */
type RecentEmailCodeRow = {
  created_at: string | null;
  expires_at: string | null;
  attempts: number | string | null;
  consumed_at: string | null;
};

/**
 * 이번 코드 요청을 **보내지 않는 성공**으로 넘길 것인가 — 가입(`/email-code`)·재설정(`/password-reset`)
 * 공용이다. 둘 중 하나면 넘긴다.
 *
 *  - **다시 받기 간격(60초)**: 간격 안에 보낸 **가장 새 코드**(판정에 쓰일 코드)가 **아직 쓸 수 있을 때만**이다
 *    — 만료 전이고, 틀린 횟수가 상한 아래이고, 쓰지 않은 코드. 상한에 닿은 코드는 맞는 숫자도 429 이고, 쓴
 *    코드는 판정에서 빠진다(`checkEmailVerificationCode`). 그런 코드가 간격을 붙잡으면 막다른 길이 된다 — 두
 *    앱은 상한에서 "다시 받아 주세요" 라고 하는데, 곧바로 누른 다시 받기가 '보냈어요' 로 끝나고 메일은 오지
 *    않으며 든 코드는 계속 429 다.
 *    ⚠ **가장 새 코드보다 앞 코드는 보지 않는다**(2026-10-11). 다시 받기 두 번이 같은 순간에 오면 둘 다 이 확인을
 *    지나 코드가 둘 생긴다. 판정은 가장 새 것만 보므로 앞 코드는 이미 쓸 수 없는데, 예전에는 그 앞 코드가 틀린
 *    횟수 0 인 채로 간격을 붙잡아 — 가장 새 코드가 상한에 닿은 뒤 최대 60초 동안 위의 막다른 길이었다. 순서는
 *    판정과 같다(`created_at DESC, rowid DESC`) — 다르면 판정에 쓰이지 않는 줄이 '가장 새 것' 이 된다.
 *  - **하루 상한(10번)**: 쓸 수 있든 없든 **발급한 수**를 센다. 간격이 풀린 만큼의 남용(메일 폭탄·추측)은
 *    이 상한과 인증 리미터(`authRateLimitMiddleware`)가 막는다 — 간격은 속도를 늦출 뿐 하루 총량은 이
 *    상한이 정한다.
 *
 * ⚠ SELECT 에서 `attempts`·`consumed_at` 을 빼지 말 것. 빠지면 횟수가 비어 0 으로 읽히고, 상한에 닿은
 * 코드가 도로 간격을 붙잡는다. 대역 DB 는 SQL 과 상관없이 줄을 돌려주므로 테스트가 SQL 글자도 본다
 * (`test/auth.test.ts` 의 「다시 받기 간격」).
 */
async function shouldSkipEmailCodeSend(
  db: Client,
  email: string,
  purpose: string,
): Promise<boolean> {
  const nowMs = Date.now();
  const recent = await db.execute({
    sql: `SELECT strftime('%Y-%m-%dT%H:%M:%fZ', created_at) AS created_at, expires_at,
                 attempts, consumed_at
          FROM email_verification_codes
          WHERE email = ? AND purpose = ?
            AND created_at >= datetime('now', '-1 day')
          ORDER BY created_at DESC, rowid DESC`,
    args: [email, purpose],
  });
  if (recent.rows.length >= EMAIL_VERIFICATION_DAILY_CAP) return true;

  // 판정에 쓰일 코드 = 쓰지 않은 줄 가운데 맨 앞(위 순서). 없으면 붙잡을 코드가 없다.
  const judged = recent.rows
    .map((r) => typedRow<RecentEmailCodeRow>(r))
    .find((row) => row.consumed_at == null);
  if (!judged) return false;
  const created = Date.parse(String(judged.created_at ?? ''));
  const expires = Date.parse(String(judged.expires_at ?? ''));
  if (!Number.isFinite(created)) return false;
  const withinCooldown = nowMs - created < EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000;
  const stillValid = Number.isFinite(expires) ? expires > nowMs : false;
  const belowCap = Number(judged.attempts ?? 0) < EMAIL_VERIFICATION_MAX_ATTEMPTS;
  return withinCooldown && stillValid && belowCap;
}

type ExistingAccount = { kind: 'password' } | { kind: 'social'; provider: 'google' | 'apple' | 'kakao' };

// 가입 시도 이메일이 이미 존재하면 그 가입 방식을 분류한다(중복 가입 차단·로그인 유도용).
//   - password_hash 가 있으면 이메일/비밀번호 계정 → AUTH_EMAIL_TAKEN(로그인 유도)
//   - 없으면 소셜 계정 → AUTH_EMAIL_SOCIAL + provider. 구글 연결이 있으면 google, 애플만 있으면 apple.
//     ⚠ 예전에는 언제나 google 이었다(안드로이드 전용 시절) — 애플로 가입한 사람이 안드로이드에서 같은 이메일로
//     가입하면 "구글로 가입된 이메일이에요" 를 들었다(2026-10-29 두 앱 비교).
// 주의(의도된 트레이드오프): 이 분기는 "이 이메일이 가입돼 있는가"를 노출하므로 계정 열거
// (account enumeration)가 가능해진다. 제품 요구(중복 이메일이면 회원가입을 막고 로그인으로
// 안내)를 위해 의도적으로 노출하며, /api/auth/* 의 authRateLimitMiddleware 로 무차별 조회를
// 제한한다. (로그인 라우트는 기존대로 generic 응답을 유지해 비밀번호 추측 표면은 넓히지 않는다.)
async function classifyExistingAccount(db: Client, email: string): Promise<ExistingAccount | null> {
  const result = await db.execute({
    sql: 'SELECT password_hash, google_id, apple_id, kakao_id FROM users WHERE email = ? LIMIT 1',
    args: [email],
  });
  if (result.rows.length === 0) return null;
  const row = result.rows[0]!;
  const passwordHash = row.password_hash;
  if (passwordHash != null && String(passwordHash).length > 0) {
    return { kind: 'password' };
  }
  const hasGoogle = row.google_id != null && String(row.google_id).length > 0;
  const hasApple = row.apple_id != null && String(row.apple_id).length > 0;
  const hasKakao = row.kakao_id != null && String(row.kakao_id).length > 0;
  // 여럿이 붙어 있으면 예전 순서(구글 → 애플)를 그대로 두고 카카오는 그 뒤다. ⚠ 'kakao' 를 모르는 옛 앱(카카오 로그인을
  // 싣기 전)은 애플이 아닌 값을 전부 구글로 읽는다 — 그 앱으로 카카오 계정의 이메일을 가입할 때만 문구가 틀린다.
  const provider = hasGoogle ? 'google' : hasApple ? 'apple' : hasKakao ? 'kakao' : 'google';
  return { kind: 'social', provider };
}

function existingAccountConflict(c: AuthContext, account: ExistingAccount): Response {
  if (account.kind === 'password') {
    return jsonError(c, 409, 'AUTH_EMAIL_TAKEN', 'Email already registered');
  }
  return jsonError(c, 409, 'AUTH_EMAIL_SOCIAL', 'Email registered via social login', { provider: account.provider });
}

type AuthContext = Context<{ Bindings: Env }>;

/** 인증 라우트 바디 스키마 — `@alarmtalk/shared` 의 zod 스키마가 이 모양이다. */
interface AuthBodySchema<T> {
  safeParse(input: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }> } };
}

/**
 * 인증 라우트의 바디 읽기 — JSON 이 아니면 400 `AUTH_INVALID_JSON`, 스키마를 못 지나면 400 `AUTH_VALIDATION_FAILED`.
 * `withIssues` 면 zod 의 `issues` 를 함께 싣는다(가입·비번 재설정 확정·로그인 — 앱이 무엇이 틀렸는지 읽는다).
 * `onInvalid` 가 응답을 돌려주면 그 응답이 이긴다(로그인의 '이메일만 틀림').
 */
async function parseAuthBody<T>(
  c: AuthContext,
  schema: AuthBodySchema<T>,
  options: {
    withIssues?: boolean;
    onInvalid?: (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }>) => Response | undefined;
  } = {},
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, response: jsonError(c, 400, 'AUTH_INVALID_JSON', 'Invalid JSON body') };
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issues = parsed.error.issues;
  const custom = options.onInvalid?.(issues);
  if (custom) return { ok: false, response: custom };
  const response = options.withIssues
    ? jsonError(c, 400, 'AUTH_VALIDATION_FAILED', 'Validation failed', { issues })
    : jsonError(c, 400, 'AUTH_VALIDATION_FAILED', 'Validation failed');
  return { ok: false, response };
}

/**
 * 인증 코드 메일을 보낸다 — 가입(`/email-code`)과 비밀번호 재설정(`/password-reset`)이 같은 흐름이다.
 * `gate` 가 계정 상태로 먼저 가른다: 응답을 돌려주면 그 응답으로 끝내고, `'silent'` 면 보내지 않고 같은 성공으로 답한다.
 * 다시 받기 간격·하루 상한(`shouldSkipEmailCodeSend`)에 걸려도 같은 성공이다. `debug_code` 는 실제로 새로 보냈을 때만 싣는다.
 */
async function issueEmailCode(
  c: AuthContext,
  email: string,
  purpose: string,
  gate: (account: ExistingAccount | null) => Response | 'silent' | null,
  send: (env: Env, email: string, code: string) => Promise<void>,
): Promise<Response> {
  const db = getDB(c.env);
  const successResponse = (debugCode?: string) =>
    c.json({
      success: true,
      expires_in_seconds: EMAIL_VERIFICATION_TTL_SECONDS,
      ...(debugCode && shouldExposeDebugEmailCode(c.env) ? { debug_code: debugCode } : {}),
    });

  try {
    const gated = gate(await classifyExistingAccount(db, email));
    if (gated === 'silent') return successResponse();
    if (gated) return gated;

    if (await shouldSkipEmailCodeSend(db, email, purpose)) {
      return successResponse();
    }

    const code = generateEmailVerificationCode();
    const codeHash = await hashEmailVerificationCode(email, code, c.env.PASSWORD_PEPPER);
    const id = crypto.randomUUID();
    const expiresAt = emailVerificationExpiresAt();

    await db.execute({
      sql: `INSERT INTO email_verification_codes
              (id, email, purpose, code_hash, expires_at)
            VALUES (?, ?, ?, ?, ?)`,
      args: [id, email, purpose, codeHash, expiresAt],
    });

    await send(c.env, email, code);

    return successResponse(code);
  } catch (err) {
    logRouteError(c, err);
    const detail = err instanceof Error ? err.message : String(err);
    const status = detail.includes('Email delivery') ? 503 : 500;
    return jsonError(c, status, 'AUTH_EMAIL_CODE_SEND_FAILED', 'Failed to send email code');
  }
}

/** 코드 확인만 한다(쓰지 않는다) — 가입·재설정의 확인 라우트. 재설정은 비밀번호 계정이어야 한다(확정과 같은 답). */
async function verifyEmailCodeOnly(
  c: AuthContext,
  email: string,
  code: string,
  purpose: string,
  requirePasswordAccount: boolean,
): Promise<Response> {
  const db = getDB(c.env);
  try {
    const check = await checkEmailVerificationCode(db, c.env, email, code, purpose);
    if (!check.ok) {
      return jsonError(c, check.status, check.code, check.message);
    }
    if (requirePasswordAccount) {
      const account = await classifyExistingAccount(db, email);
      if (!account || account.kind !== 'password') {
        return jsonError(c, 400, 'AUTH_EMAIL_CODE_INVALID', 'Invalid email verification code');
      }
    }
    return c.json({ success: true });
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_EMAIL_CODE_VERIFY_FAILED', 'Failed to verify email code');
  }
}

/**
 * 소셜 로그인(구글·애플·카카오)의 계정 행 — 외부 식별자 칸(`idColumn`)이나 이메일로 찾아 그 칸을 붙이고, 없으면 만든다.
 *
 * - `matchEmail`: 이메일이 같은 기존 계정(이메일 가입·다른 소셜)에도 붙는다. 카카오는 카카오가 인증한 이메일일 때만이다 —
 *   인증되지 않은 주소로 붙이면 남의 이메일을 적어 둔 계정이 그 계정을 차지한다. 카카오는 회원번호로 붙은 행이 이긴다
 *   (`preferIdMatch`, 두 행이 걸리면 회원번호 쪽).
 * - `overwriteEmail`: 구글만 — 구글이 준 주소로 저장된 주소를 덮는다. 애플·카카오는 덮지 않고 **저장된 진짜 이메일이
 *   이긴다**(코덱스 #730 3차 — 애플은 재로그인 때 이메일을 안 줘 합성 주소 `<sub>@apple.local` 을 쓰는데, 그 값이
 *   JWT·응답에 실리면 앱이 세션의 이메일을 가짜 주소로 덮는다).
 * - 신규 가입도 서버 생성 UUID 를 PK 로 쓴다(외부 식별자를 PK 로 삼으면 내부 관계 키가 provider 에 종속된다).
 *   `users.plan` 의 `null` 은 응답에서 예전처럼 'free' 로 읽는다.
 */
async function findOrCreateSocialUser(
  db: Client,
  idColumn: 'google_id' | 'apple_id' | 'kakao_id',
  externalId: string,
  email: string,
  options: { matchEmail: boolean; preferIdMatch?: boolean; overwriteEmail?: boolean },
): Promise<{
  userId: string;
  rawPlan: 'free' | 'plus' | null;
  tokenEpoch: number;
  /** 로그인 첫 조회가 본 탈퇴 신청(유예가 아니면 null) — 그 신청만 철회한다(`cancelPendingDeletionOnSignIn`). */
  observedDeletionRequestedAt: string | null;
  effectiveEmail: string;
}> {
  // `idColumn` 은 위 세 값 중 하나뿐인 개발자 고정 조각이다 — 값은 전부 `?`-바인딩.
  const existing = options.matchEmail
    ? await db.execute({
        sql: `SELECT id, ${idColumn}, email, plan, token_epoch,
                     deletion_status, deletion_requested_at, dynamic_prompt_settings_json
              FROM users
              WHERE ${idColumn} = ? OR email = ?${
                options.preferIdMatch ? `\n              ORDER BY CASE WHEN ${idColumn} = ? THEN 0 ELSE 1 END` : ''
              }
              LIMIT 1`,
        args: options.preferIdMatch ? [externalId, email, externalId] : [externalId, email],
      })
    : await db.execute({
        sql: `SELECT id, ${idColumn}, email, plan, token_epoch,
                     deletion_status, deletion_requested_at, dynamic_prompt_settings_json
              FROM users
              WHERE ${idColumn} = ?
              LIMIT 1`,
        args: [externalId],
      });

  if (existing.rows.length === 0) {
    const userId = crypto.randomUUID();
    await db.execute({
      sql: `INSERT INTO users (id, ${idColumn}, email)
            VALUES (?, ?, ?)`,
      args: [userId, externalId, email],
    });
    return { userId, rawPlan: 'free', tokenEpoch: 0, observedDeletionRequestedAt: null, effectiveEmail: email };
  }

  const row = typedRow<
    {
      id: string;
      email: string;
      plan: 'free' | 'plus' | null;
      token_epoch: number | string | null;
    } & Record<string, unknown>
  >(existing.rows[0]!);
  if (options.overwriteEmail) {
    await db.execute({
      sql: `UPDATE users
            SET ${idColumn} = ?, email = ?
            WHERE id = ?`,
      args: [externalId, email, row.id],
    });
  } else {
    await db.execute({
      sql: `UPDATE users
            SET ${idColumn} = ?
            WHERE id = ?`,
      args: [externalId, row.id],
    });
  }
  const storedEmail = (row.email ?? '').trim();
  return {
    userId: row.id,
    rawPlan: row.plan,
    tokenEpoch: Number(row.token_epoch ?? 0),
    observedDeletionRequestedAt:
      row.deletion_status === 'pending_deletion' ? ((row.deletion_requested_at as string | null) ?? null) : null,
    effectiveEmail: options.overwriteEmail || !storedEmail ? email : storedEmail,
  };
}

/**
 * 소셜 로그인(구글·애플·카카오)의 끝 — 계정 행을 찾거나 만든 뒤 셋이 같은 일을 한다: 토큰 서명 → 문구 설정 다시 읽기 →
 * 탈퇴 철회 → 응답. 철회가 'missing'·'superseded' 면 던진다 — 부른 쪽의 catch 가 500 으로 답한다.
 *
 * - JWT sub 은 **항상 users.id** 다. 과거에는 googleId 를 sub 으로 발급했는데, 이메일로 먼저 가입한 계정이 나중에 같은
 *   이메일로 구글 로그인하면 google_id 만 덮어써지고 id 는 UUID 로 남아 sub != users.id 로 갈라졌다. 그 순간부터
 *   `WHERE google_id = ?` 로 조회하는 라우트와 users.id 로 조회하는 라우트가 서로 다른 사용자를 보게 되어(구독 조회 등이
 *   조용히 0행) 데이터가 반으로 쪼개졌다.
 * - ⚠ **다시 로그인하면 탈퇴를 철회한다 — 응답이 다 준비된 뒤 마지막에**(`cancelPendingDeletionOnSignIn`, 코덱스 #904).
 *   토큰 서명·계정 조회가 실패해 로그인이 실패로 끝났는데 철회만 남으면, 실패를 본 사람은 아직 탈퇴가 진행 중인 줄 안다.
 *   이 쓰기가 실패하면 500 — 다시 로그인하면 된다.
 */
async function completeSocialSignIn(
  c: AuthContext,
  db: Client,
  account: {
    provider: 'google' | 'apple' | 'kakao';
    userId: string;
    email: string;
    rawPlan: 'free' | 'plus' | null;
    tokenEpoch: number;
    /** 로그인 첫 조회가 본 탈퇴 신청(유예가 아니면 null) — 그 신청만 철회한다. */
    observedDeletionRequestedAt: string | null;
    /** 구글만 — 문구 설정을 다시 읽을 때 옛 google_id 행까지 맞춘다(예전 동작 그대로). */
    googleId?: string;
  },
): Promise<Response> {
  const { userId, email, tokenEpoch, observedDeletionRequestedAt } = account;
  const token = await signAppJwt(
    // 유예 계정이면 아래 철회가 세대를 올린다 — 올린 세대로 서명한다(`cancelPendingDeletionOnSignIn`).
    { sub: userId, email, epoch: tokenEpoch + (observedDeletionRequestedAt ? 1 : 0) },
    c.env.JWT_SECRET,
  );

  const fresh =
    account.googleId !== undefined
      ? await db.execute({
          sql: `SELECT dynamic_prompt_settings_json
            FROM users WHERE id = ? OR google_id = ? LIMIT 1`,
          args: [userId, account.googleId],
        })
      : await db.execute({
          sql: `SELECT dynamic_prompt_settings_json
            FROM users WHERE id = ? LIMIT 1`,
          args: [userId],
        });
  const dynamicPromptSettings =
    fresh.rows.length > 0
      ? dynamicPromptSettingsFromRow(fresh.rows[0] as Record<string, unknown>)
      : EMPTY_DYNAMIC_PROMPT_SETTINGS;

  const deletionOutcome = await cancelPendingDeletionOnSignIn(db, userId, {
    requestedAt: observedDeletionRequestedAt,
    tokenEpoch,
  });
  if (deletionOutcome === 'missing') {
    // 그 사이 파기됐다 — 없는 계정의 토큰을 내주지 않는다. 다시 시도하면 새 계정으로 들어온다.
    throw new Error('account purged during sign-in');
  }
  if (deletionOutcome === 'superseded') {
    // 그 사이 다른 기기가 탈퇴를 신청했거나 세대가 올랐다 — 이 토큰은 쓸 수 없다. 다시 로그인하면 새 상태로 처리한다.
    throw new Error('account changed during sign-in');
  }
  if (deletionOutcome === 'cancelled') {
    logStructured('info', { at: 'auth.sign_in', op: 'deletion_cancelled', provider: account.provider });
  }
  return c.json({
    token,
    user: userJson({ id: userId, email, plan: account.rawPlan, dynamicPromptSettings }),
  });
}

/**
 * 소셜 로그인 실패 — 검증 실패 상세(err.message)는 서버에만 남기고, 클라에는 provider·검증 내부를 비추지 않는 고정
 * 문장만 준다(정보 노출 방지). 토큰이 틀린 것(`isTokenRejection`)은 401, 그 밖은 500.
 *
 * ⚠ **상태를 정한 뒤에 보고한다.** 401 은 클라가 보낸 토큰이 틀린 것이라 우리가 고칠 코드가 없다 — 스택째 Sentry 에
 * 올리면 진짜 사고가 묻힌다(`docs/spec/error-codes.md` §3, 2026-09-14 BACKEND-7). 거절 사유는 서버 로그에만 남기고, 나가는
 * 4xx 한 줄은 errorCode 미들웨어가 적는다. 5xx 만 스택과 함께 올린다.
 */
function socialSignInFailure(
  c: AuthContext,
  err: unknown,
  provider: 'google' | 'apple' | 'kakao',
  isTokenRejection: (detail: string) => boolean,
  code: ErrorCode,
  message: string,
): Response {
  const detail = err instanceof Error ? err.message : String(err);
  const status = isTokenRejection(detail) ? 401 : 500;
  if (status === 500) {
    logRouteError(c, err);
  } else {
    logStructured('warn', { at: `auth.${provider}.rejected`, reason: detail });
  }
  return jsonError(c, status, code, message);
}

auth.post('/email-code', async (c) => {
  const parsed = await parseAuthBody(c, EmailVerificationRequestSchema);
  if (!parsed.ok) return parsed.response;

  // 신규(미가입) 이메일에만 코드를 발송한다. 이미 가입된 이메일이면 가입 방식에 맞는 409 로 회원가입을 막고 로그인으로
  // 안내한다(AUTH_EMAIL_TAKEN=이메일/비번 계정, AUTH_EMAIL_SOCIAL+provider=소셜 계정).
  return issueEmailCode(
    c,
    normalizeEmail(parsed.data.email),
    EMAIL_VERIFICATION_PURPOSE_REGISTER,
    (account) => {
      if (!account) return null;
      return existingAccountConflict(c, account);
    },
    sendEmailVerificationCode,
  );
});

auth.post('/email-code/verify', async (c) => {
  const parsed = await parseAuthBody(c, EmailVerificationConfirmRequestSchema);
  if (!parsed.ok) return parsed.response;
  return verifyEmailCodeOnly(
    c,
    normalizeEmail(parsed.data.email),
    parsed.data.code,
    EMAIL_VERIFICATION_PURPOSE_REGISTER,
    false,
  );
});

// 비밀번호 재설정 코드 요청. 계정 존재 여부를 응답으로 드러내지 않는다(enumeration 방지):
// 비밀번호 계정이 아니면(미가입·소셜) 코드를 보내지 않고 동일한 성공 응답을 돌려준다.
auth.post('/password-reset', async (c) => {
  const parsed = await parseAuthBody(c, PasswordResetRequestSchema);
  if (!parsed.ok) return parsed.response;

  // 비밀번호 계정에만 재설정 코드를 보낸다(소셜/미가입은 재설정할 비밀번호가 없음) — 아니면 보내지 않고 같은 성공으로 답한다.
  // 다시 받기 간격·상한은 가입과 같은 규칙이다(`shouldSkipEmailCodeSend`).
  return issueEmailCode(
    c,
    normalizeEmail(parsed.data.email),
    EMAIL_VERIFICATION_PURPOSE_RESET,
    (account) => (!account || account.kind !== 'password' ? 'silent' : null),
    sendPasswordResetCode,
  );
});

// 비밀번호 재설정 확정: 코드 검증 → 새 비밀번호 해시로 교체 + token_epoch+1(유출된 기존 세션
// 전부 폐기) → 코드 소모. 비밀번호 계정에만 허용한다.
// 비밀번호 재설정 코드 확인(2026-11-16 오너 — 가입처럼 코드를 먼저 확인한 뒤 새 비밀번호로 넘어간다).
// 코드를 **쓰지 않는다** — 소모는 재설정 확정(`/password-reset/confirm`)이 성공할 때다. 판정은 가입의 인증 확인과
// 같은 `checkEmailVerificationCode` 이고 용도만 재설정이다(틀린 횟수도 같은 코드에 쌓인다). 비밀번호 계정이 아니면
// 확정과 같은 답(AUTH_EMAIL_CODE_INVALID)을 준다 — 확인은 통과했는데 확정이 거절하는 갈래를 만들지 않는다.
auth.post('/password-reset/verify', async (c) => {
  const parsed = await parseAuthBody(c, EmailVerificationConfirmRequestSchema);
  if (!parsed.ok) return parsed.response;
  return verifyEmailCodeOnly(
    c,
    normalizeEmail(parsed.data.email),
    parsed.data.code,
    EMAIL_VERIFICATION_PURPOSE_RESET,
    true,
  );
});

auth.post('/password-reset/confirm', async (c) => {
  const parsed = await parseAuthBody(c, PasswordResetConfirmRequestSchema, { withIssues: true });
  if (!parsed.ok) return parsed.response;

  const email = normalizeEmail(parsed.data.email);
  const db = getDB(c.env);

  try {
    const check = await checkEmailVerificationCode(
      db,
      c.env,
      email,
      parsed.data.code,
      EMAIL_VERIFICATION_PURPOSE_RESET,
    );
    if (!check.ok) {
      return jsonError(c, check.status, check.code, check.message);
    }

    // 코드가 유효해도 비밀번호 계정이 아니면(소셜/미가입) 재설정하지 않는다.
    const account = await classifyExistingAccount(db, email);
    if (!account || account.kind !== 'password') {
      return jsonError(c, 400, 'AUTH_EMAIL_CODE_INVALID', 'Invalid email verification code');
    }

    const passwordHash = await hashPassword(parsed.data.password, c.env.PASSWORD_PEPPER);
    await db.execute({
      sql: `UPDATE users
            SET password_hash = ?, token_epoch = token_epoch + 1
            WHERE email = ?`,
      args: [passwordHash, email],
    });

    await consumeEmailVerificationCodes(db, email, EMAIL_VERIFICATION_PURPOSE_RESET);

    return c.json({ success: true });
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_PASSWORD_RESET_FAILED', 'Failed to reset password');
  }
});

auth.post('/register', async (c) => {
  const parsed = await parseAuthBody(c, RegisterRequestSchema, { withIssues: true });
  if (!parsed.ok) return parsed.response;

  // `name` 은 옛 앱(1.2.16)만 보낸다 — 받기만 하고 버린다(2026-10-29 닉네임 삭제, `users.name` 칸째 없다).
  const { email, password, email_verification_code } = parsed.data;
  const normalizedEmail = normalizeEmail(email);
  const db = getDB(c.env);

  try {
    // 정상 흐름에선 /auth/email-code 가 미가입 이메일에만 코드를 발급하므로 인증 코드가
    // 1차 게이트다. 여기선 방어적으로 한 번 더 검증한다.
    const verification = await checkEmailVerificationCode(
      db,
      c.env,
      normalizedEmail,
      email_verification_code,
    );
    if (!verification.ok) {
      return jsonError(c, verification.status, verification.code, verification.message);
    }

    // 인증 코드를 통과했더라도(이론상 경쟁 상태) 이미 존재하는 이메일이면 가입 방식에 맞는
    // 409 로 막고 로그인으로 안내한다(email-code 와 동일한 정책).
    const existingAccount = await classifyExistingAccount(db, normalizedEmail);
    if (existingAccount) {
      return existingAccountConflict(c, existingAccount);
    }

    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(password, c.env.PASSWORD_PEPPER);

    // google_id 는 **구글 계정 식별자 전용**이다. 과거에는 이메일 가입자에게도
    // google_id = users.id 를 박아 넣어(외부 식별자 공간 오염) 나중에 같은 이메일로
    // 구글 로그인하면 그 값이 덮어써지며 식별자가 갈라졌다. 이제 NULL 로 둔다.
    await db.execute({
      sql: `INSERT INTO users (id, email, google_id, password_hash)
            VALUES (?, ?, NULL, ?)`,
      args: [id, normalizedEmail, passwordHash],
    });

    await consumeEmailVerificationCodes(db, normalizedEmail, EMAIL_VERIFICATION_PURPOSE_REGISTER);

    // 신규 가입자는 token_epoch 가 항상 0 이지만(방금 INSERT), 폐기 로직과 일관되게
    // 명시적으로 박아 둔다.
    const token = await signAppJwt(
      { sub: id, email: normalizedEmail, epoch: 0 },
      c.env.JWT_SECRET,
    );

    // 신규 가입자의 plan 은 언제나 'free' 다 — 유료는 스토어 결제(무료 체험 포함)만 올린다.
    return c.json(
      {
        token,
        user: userJson({
          id,
          email: normalizedEmail,
          plan: 'free',
          dynamicPromptSettings: EMPTY_DYNAMIC_PROMPT_SETTINGS,
        }),
      },
      201,
    );
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_REGISTER_FAILED', 'Registration failed');
  }
});

auth.post('/login', async (c) => {
  const parsed = await parseAuthBody(c, LoginRequestSchema, {
    withIssues: true,
    // 틀린 게 **이메일뿐**이면 그렇게 말한다. 예전에는 로그인만 `issues` 도 없이
    // `AUTH_VALIDATION_FAILED` 하나로 답해서(가입·비번재설정은 싣는다) 앱은 무엇이
    // 틀렸는지 알 길이 없었고, 화면에는 "로그인에 실패했어요" 만 떴다.
    //
    // ⚠ **상태코드는 400 그대로 둔다.** 401 로 내리면 자격증명 불일치와 같은 칸에
    // 놓여, 계정 열거를 막으려고 일부러 하나로 합쳐 둔 아래 갈래와 뒤섞인다.
    onInvalid: (issues) =>
      isEmailOnlyValidationFailure(issues)
        ? jsonError(c, 400, 'AUTH_EMAIL_INVALID', 'Invalid email address')
        : undefined,
  });
  if (!parsed.ok) return parsed.response;

  // 정규화(trim·소문자)는 `LoginRequestSchema` 가 **검증 전에** 끝낸다 — 여기서 다시
  // 하지 않는다. 라우트가 검증 뒤에 하던 시절에는 공백 하나가 400 으로 먼저 잘려 나가
  // 이 줄까지 오지도 못했다.
  const { email: normalizedEmail, password } = parsed.data;
  const db = getDB(c.env);

  try {
    const result = await db.execute({
      sql: `SELECT id, google_id, email, password_hash, plan, token_epoch,
                   deletion_status, deletion_requested_at, dynamic_prompt_settings_json
            FROM users WHERE email = ?`,
      args: [normalizedEmail],
    });

    // 계정 열거(account enumeration) 방지: 존재하지 않는 이메일·OAuth 전용 계정·
    // 비밀번호 불일치를 모두 동일한 응답(AUTH_INVALID_CREDENTIALS, 401)으로 처리한다.
    // 또한 사용자가 없을 때도 고정 더미 해시로 bcrypt 비교를 수행해, 존재 여부가
    // 응답 시간(타이밍 오라클)으로 새지 않게 한다.
    if (result.rows.length === 0) {
      await verifyPassword(password, DUMMY_BCRYPT_HASH, c.env.PASSWORD_PEPPER);
      return jsonError(c, 401, 'AUTH_INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const row = typedRow<{
      id: string;
      google_id: string | null;
      email: string;
      password_hash: string | null;
      plan: 'free' | 'plus' | null;
      token_epoch: number | string | null;
      deletion_status: string | null;
      deletion_requested_at: string | null;
    }>(result.rows[0]!);

    // OAuth 전용 계정(비밀번호 없음)도 더미 해시로 동일 비용 비교 후 동일 응답을
    // 반환한다. 별도 error_code 로 가입 방식을 노출하면 계정 열거에 악용된다.
    const passwordHash = row.password_hash ?? DUMMY_BCRYPT_HASH;
    const ok = await verifyPassword(password, passwordHash, c.env.PASSWORD_PEPPER);
    if (!row.password_hash || !ok) {
      return jsonError(c, 401, 'AUTH_INVALID_CREDENTIALS', 'Invalid email or password');
    }

    if (!row.google_id) {
      await db.execute({
        sql: `UPDATE users SET google_id = ? WHERE id = ?`,
        args: [row.id, row.id],
      });
    }

    const token = await signAppJwt(
      {
        sub: row.id,
        email: row.email,
        // 유예 계정이면 아래 철회가 세대를 올린다 — 올린 세대로 서명한다(`cancelPendingDeletionOnSignIn`).
        epoch: Number(row.token_epoch ?? 0) + (row.deletion_status === 'pending_deletion' && row.deletion_requested_at ? 1 : 0),
      },
      c.env.JWT_SECRET,
    );

    const dynamicPromptSettings = dynamicPromptSettingsFromRow(
      row as unknown as Record<string, unknown>,
    );
    // ⚠ **다시 로그인하면 탈퇴를 철회한다 — 응답이 다 준비된 뒤 마지막에**(`cancelPendingDeletionOnSignIn`, 코덱스 #904).
    //   토큰 서명·계정 조회가 실패해 로그인이 실패로 끝났는데 철회만 남으면, 실패를 본 사람은 아직
    //   탈퇴가 진행 중인 줄 안다. 이 쓰기가 실패하면 500 — 다시 로그인하면 된다.
    const deletionOutcome = await cancelPendingDeletionOnSignIn(db, String(row.id), {
      requestedAt: row.deletion_status === 'pending_deletion' ? row.deletion_requested_at : null,
      tokenEpoch: Number(row.token_epoch ?? 0),
    });
    if (deletionOutcome === 'missing') {
      // 그 사이 파기됐다 — 없는 계정의 토큰을 내주지 않는다(존재하지 않는 이메일과 같은 응답).
      return jsonError(c, 401, 'AUTH_INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (deletionOutcome === 'superseded') {
      // 그 사이 다른 기기가 탈퇴를 신청했거나 세대가 올랐다 — 이 토큰은 쓸 수 없다. 다시 로그인하면 새 상태로 처리한다.
      return jsonError(c, 500, 'AUTH_LOGIN_FAILED', 'Login failed');
    }
    if (deletionOutcome === 'cancelled') {
      logStructured('info', { at: 'auth.sign_in', op: 'deletion_cancelled', provider: 'email' });
    }
    return c.json({
      token,
      user: userJson({ id: row.id, email: row.email, plan: row.plan, dynamicPromptSettings }),
    });
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_LOGIN_FAILED', 'Login failed');
  }
});

auth.post('/google', async (c) => {
  const parsed = await parseAuthBody(c, GoogleLoginRequestSchema);
  if (!parsed.ok) return parsed.response;

  const db = getDB(c.env);

  try {
    // 구성 가드. GOOGLE_CLIENT_ID 미설정 시 aud 검증이 무력화되면
    // 안 되므로(oauth.ts 는 fail-closed) 명시적으로 500 을 반환한다.
    if (!c.env.GOOGLE_CLIENT_ID) {
      return jsonError(c, 500, 'AUTH_GOOGLE_CONFIG_MISSING', 'Google client ID is not configured');
    }
    const google = await verifyGoogleIdToken(parsed.data.id_token, c.env.GOOGLE_CLIENT_ID);
    const googleId = google.sub;
    const email = normalizeEmail(google.email || `${googleId}@google.local`);
    // ⚠ **구글이 준 이름은 받지 않는다**(2026-10-29 닉네임 삭제 — 처리방침 수집 항목에서도 뺐고, `users.name` 칸째 없다).

    const account = await findOrCreateSocialUser(db, 'google_id', googleId, email, {
      matchEmail: true,
      overwriteEmail: true,
    });

    return await completeSocialSignIn(c, db, {
      provider: 'google',
      userId: account.userId,
      email: account.effectiveEmail,
      rawPlan: account.rawPlan,
      tokenEpoch: account.tokenEpoch,
      observedDeletionRequestedAt: account.observedDeletionRequestedAt,
      googleId,
    });
  } catch (err) {
    return socialSignInFailure(
      c,
      err,
      'google',
      (detail) =>
        detail.includes('Google token') ||
        detail.includes('issuer') ||
        detail.includes('audience') ||
        detail.includes('expired') ||
        detail.includes('Token'),
      'AUTH_GOOGLE_FAILED',
      'Google sign-in failed',
    );
  }
});

// Sign in with Apple. 구조는 POST /google 과 같고 식별자 컬럼만 apple_id 다.
//
// 애플 고유의 것:
//  - **이메일 가리기(Private Relay).** 사용자가 이메일 가리기를 고르면 `@privaterelay
//     .appleid.com` 주소가 온다. 정상 값이라 그대로 저장한다. 아예 이메일이 없는 경우도
//     있어(재로그인 시 미포함) 구글과 같은 방식으로 합성 주소를 쓴다.
auth.post('/apple', async (c) => {
  const parsed = await parseAuthBody(c, AppleLoginRequestSchema);
  if (!parsed.ok) return parsed.response;

  const db = getDB(c.env);

  try {
    // 구성 가드 — 구글과 같은 이유로 fail-closed. aud(번들 ID)를 모르면 **다른 앱용으로
    // 발급된 유효한 애플 토큰**도 통과해 그 앱 사용자가 우리 계정을 차지할 수 있다.
    if (!c.env.APPLE_BUNDLE_ID) {
      return jsonError(c, 500, 'AUTH_APPLE_CONFIG_MISSING', 'Apple bundle ID is not configured');
    }

    const apple = await verifyAppleIdToken(
      parsed.data.identity_token,
      c.env.APPLE_BUNDLE_ID,
      parsed.data.nonce,
    );
    const appleId = apple.sub;
    const email = normalizeEmail(apple.email || `${appleId}@apple.local`);
    // ⚠ **애플이 준 이름은 받지 않는다**(2026-10-29 닉네임 삭제 — 1.3 앱은 보내지도 않고, `users.name` 칸째 없다).

    // ⚠ email 은 덮어쓰지 않는다 — 애플은 재로그인 때 이메일을 안 주는 경우가 있어, 그때 합성한 `<sub>@apple.local` 로
    //   갱신하면 이미 저장된 진짜 주소가 지워진다. 응답·JWT 에도 저장된 주소를 싣는다(`effectiveEmail`).
    const account = await findOrCreateSocialUser(db, 'apple_id', appleId, email, { matchEmail: true });
    const userId = account.userId;

    // 탈퇴 때 애플 연결을 끊으려면 refresh token 이 있어야 한다(애플 심사 5.1.1(v)).
    //
    // ⚠ **여기서 실패해도 로그인은 성공시킨다.** 애플 토큰 엔드포인트가 잠깐 죽었다고
    // 로그인을 막을 이유가 없고, 폐기는 다음 로그인에서 다시 채울 수 있다. 반대로
    // 로그인을 막으면 사용자는 들어올 방법이 아예 없어진다.
    //
    // ⚠ authorization_code 는 **5분·1회용**이라 지금 교환하지 않으면 영영 못 쓴다.
    if (parsed.data.authorization_code) {
      // ⚠ **설정 생성까지 try 안에 둔다**(코덱스 #730 3차). `appleSignInConfig` 는 PEM 이
      //   잘려 있으면 **던진다.** 밖에 두면 그 예외가 바깥 catch 로 빠져나가 **모든 애플
      //   로그인이 `AUTH_APPLE_FAILED`** 가 된다 — 사용자 행은 이미 만들어졌는데도.
      //   정상 로그인은 언제나 `authorization_code` 를 실어 보내므로, 시크릿이 잘린
      //   순간부터 고칠 때까지 **아무도 애플로 못 들어온다.**
      //   바로 위 주석대로 이 블록은 **최선 노력**이고, 로그인이 본 목적이다.
      //   (같은 헬퍼를 쓰는 파기 크론은 2차에서 이미 이렇게 고쳤다 — `index.ts`.)
      try {
        const signInConfig = appleSignInConfig(c.env, c.env.APPLE_BUNDLE_ID);
        if (signInConfig) {
          const { refreshToken } = await exchangeAppleAuthorizationCode(
            signInConfig,
            parsed.data.authorization_code,
          );
          if (refreshToken) {
            await db.execute({
              sql: `UPDATE users SET apple_refresh_token = ? WHERE id = ?`,
              args: [refreshToken, userId],
            });
          }
        }
      } catch (err) {
        logRouteError(c, err);
      }
    }

    return await completeSocialSignIn(c, db, {
      provider: 'apple',
      userId,
      email: account.effectiveEmail,
      rawPlan: account.rawPlan,
      tokenEpoch: account.tokenEpoch,
      observedDeletionRequestedAt: account.observedDeletionRequestedAt,
    });
  } catch (err) {
    return socialSignInFailure(
      c,
      err,
      'apple',
      (detail) =>
        detail.includes('Apple token') ||
        detail.includes('Apple signing key') ||
        detail.includes('Apple identity token') ||
        detail.includes('issuer') ||
        detail.includes('audience') ||
        detail.includes('expired') ||
        detail.includes('nonce') ||
        detail.includes('Token'),
      'AUTH_APPLE_FAILED',
      'Apple sign-in failed',
    );
  }
});

// 카카오 로그인(2026-11-14). 구조는 POST /apple 과 같고 식별자 칸만 kakao_id 다.
//
// 카카오 고유의 두 가지:
//  1) **토큰을 카카오에 묻는다.** 앱은 카카오 SDK 의 액세스 토큰을 보내고, 서버가 카카오 API 로 우리 앱의 토큰인지와
//     회원번호·이메일을 확인한다(`lib/kakao-oauth.ts`). 비밀값이 필요 없다.
//  2) **카카오가 인증한 이메일일 때만 기존 계정에 붙인다.** 이메일은 필수 동의라 거의 언제나 오지만, 인증되지 않은
//     주소로 `email = ?` 에 붙이면 남의 이메일을 적어 둔 카카오계정이 그 계정을 차지한다. 인증되지 않았으면 회원번호로만
//     찾고, 새로 만들 때는 애플처럼 합성 주소(`<회원번호>@kakao.local`)를 쓴다.
auth.post('/kakao', async (c) => {
  const parsed = await parseAuthBody(c, KakaoLoginRequestSchema);
  if (!parsed.ok) return parsed.response;

  const db = getDB(c.env);

  try {
    // 구성 가드 — 애플의 번들 ID 와 같은 이유로 fail-closed. 앱 ID 를 모르면 **다른 카카오 앱용으로 발급된 유효한
    // 토큰**도 통과해 그 앱 사용자가 우리 계정을 차지할 수 있다.
    const kakaoAppId = c.env.KAKAO_APP_ID?.trim();
    if (!kakaoAppId) {
      return jsonError(c, 500, 'AUTH_KAKAO_CONFIG_MISSING', 'Kakao app ID is not configured');
    }

    const kakao = await verifyKakaoAccessToken(parsed.data.access_token, kakaoAppId);
    const kakaoId = kakao.kakaoId;
    const email = kakao.verifiedEmail ?? `${kakaoId}@kakao.local`;

    // 인증된 이메일이면 그 주소의 기존 계정(이메일 가입·구글·애플)에도 붙는다 — 구글·애플과 같다. 회원번호로 이미 붙은
    // 행이 있으면 그 행이 이긴다(두 행이 걸리면 회원번호 쪽). email 은 애플 경로와 같이 덮어쓰지 않는다.
    const account = await findOrCreateSocialUser(db, 'kakao_id', kakaoId, email, {
      matchEmail: Boolean(kakao.verifiedEmail),
      preferIdMatch: true,
    });

    return await completeSocialSignIn(c, db, {
      provider: 'kakao',
      userId: account.userId,
      email: account.effectiveEmail,
      rawPlan: account.rawPlan,
      tokenEpoch: account.tokenEpoch,
      observedDeletionRequestedAt: account.observedDeletionRequestedAt,
    });
  } catch (err) {
    // 토큰이 틀린 것(카카오가 400·401 로 거절했거나 다른 앱의 토큰)은 `Kakao token` 으로 시작하는 메시지라 401, 그 밖(카카오
    // 장애·DB)은 500 이다(`lib/kakao-oauth.ts`).
    return socialSignInFailure(
      c,
      err,
      'kakao',
      (detail) => detail.startsWith('Kakao token'),
      'AUTH_KAKAO_FAILED',
      'Kakao sign-in failed',
    );
  }
});

auth.get('/me', async (c) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return jsonError(c, 401, 'AUTH_MISSING', 'Authorization header required');
  }
  const token = authHeader.slice(7);
  // **검증 실패와 그 뒤의 장애를 구조로 가른다.** 하나의 try 로 묶으면 DB 오류까지 401 로
  // 나가고, 클라는 그걸 '세션 만료' 로 읽어 로그아웃시킨다 — /auth/me 는 rolling refresh 때문에
  // 앱을 열 때마다 도는 자리라 피해가 크다. 메시지 문자열로 가르는 것도 틀렸다:
  // `no such column: token_epoch` 같은 스키마 스큐 오류에 token 이 들어간다(Codex #665 P1).
  // authMiddleware 가 이미 같은 구조를 쓴다.
  let payload: Awaited<ReturnType<typeof verifyAppJwt>>;
  try {
    payload = await verifyAppJwt(token, c.env.JWT_SECRET);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return jsonError(c, 401, 'AUTH_INVALID_TOKEN', detail);
  }
  try {
    const db = getDB(c.env);
    const result = await db.execute({
      sql: `SELECT id, email, plan, token_epoch, deletion_status, dynamic_prompt_settings_json
            FROM users WHERE id = ? LIMIT 1`,
      args: [payload.sub],
    });
    if (result.rows.length === 0) {
      return jsonError(c, 404, 'AUTH_USER_NOT_FOUND', 'User not found');
    }
    const row = typedRow<
      {
        id: string;
        email: string;
        plan: 'free' | 'plus' | null;
        token_epoch: number | string | null;
        deletion_status: string | null;
      } & Record<string, unknown>
    >(result.rows[0]!);
    // 토큰 폐기 검사(authMiddleware 와 동일): JWT epoch 가 users.token_epoch 보다 낮으면
    // 로그아웃(전 기기)/비밀번호 재설정으로 무효화된 구 토큰 → 401. /auth/me 가 세션
    // 검증 역할을 하므로 보호 API 도달 전에 여기서 막아 폐기된 세션 재저장을 방지한다.
    if ((payload.epoch ?? 0) < Number(row.token_epoch ?? 0)) {
      // ⚠ **탈퇴 유예라 끊긴 토큰이면 유예 코드로 답한다**(코덱스 #904 — `authMiddleware` 와 같은 이유). 탈퇴 신청은
      //   모든 기기의 세션을 끊는데, 401 이면 다른 기기는 자동 만료로 읽어 알람 예약을 남긴다 — 유예 코드여야 그
      //   기기도 알람까지 정리하고 떠난다. 계정 내용은 싣지 않는다(폐기된 토큰이다).
      //   (옛 앱(Android ≤33·iOS 빌드 ≤10)용으로 예전 유예 화면 모양을 주던 갈래는 2026-10-16 에 지웠다 — Android 는
      //   `minSupported` 34 로 막았고 iOS 는 실사용자가 없다.)
      if (row.deletion_status === 'pending_deletion') {
        return jsonError(c, 403, 'ACCOUNT_PENDING_DELETION', 'Account is scheduled for deletion');
      }
      return jsonError(c, 401, 'TOKEN_REVOKED', 'Token has been revoked');
    }
    const dynamicPromptSettings = dynamicPromptSettingsFromRow(row);
    // 접속 기록 — 계정 확인 워커가 앱을 안 열어도 부르는 곳이다(`recordAppPresence`).
    recordAppPresence(c, String(row.id));
    // 세션을 굴린다(rolling refresh). 여기까지 온 토큰은 서명·만료·폐기 검사를 모두
    // 통과했으므로, 같은 수명의 새 토큰을 발급해 앱이 갈아 끼우게 한다. 앱을 열 때마다
    // 만료가 뒤로 밀려 "업데이트했더니 로그아웃돼 있다"가 사라진다.
    //
    // sub 은 payload.sub 이 아니라 **row.id** 다. sub 이 google_id 인 구 토큰을 들고 온
    // 경우 여기서 users.id 로 갈아 끼워진다 — 발급 경로가 이미 users.id 로 통일돼 있어
    // (b05c6c19) 새 토큰만 그 규약을 따르면 된다.
    //
    // 재발급이 실패해도 200 은 유지한다. /auth/me 는 본래 사용자 정보를 주는 자리라,
    // 토큰을 못 갱신했다고 로그인 자체를 깨뜨릴 이유가 없다 — 클라는 token 이 없으면
    // 쓰던 토큰을 그대로 쓰고 다음 기회에 다시 시도한다.
    const rolledToken = await signAppJwt(
      {
        sub: String(row.id),
        // 익명 계정의 자리표시 주소는 싣지 않는다(`publicEmail`).
        email: publicEmail(row.email),
        epoch: Number(row.token_epoch ?? 0),
      },
      c.env.JWT_SECRET,
    ).catch(() => null);
    return c.json({
      ...(rolledToken ? { token: rolledToken } : {}),
      user: {
        ...userJson({ id: row.id, email: row.email, plan: row.plan, dynamicPromptSettings }),
        // 탈퇴 유예 상태 — 클라가 복구 전용 화면 게이팅에 쓴다(누락 시 active 로 오인해 진입).
        deletion_status: (row.deletion_status as string | null) ?? 'active',
      },
    });
  } catch (err) {
    // 토큰 검증은 위에서 이미 통과했다 — 여기 오는 건 DB 등 인프라 장애뿐이다. 503 으로 돌려
    // 클라가 세션을 지우지 않고 다음 기회에 다시 시도하게 한다. 내부 예외 메시지는 반사하지
    // 않고 서버 로그에만 남긴다.
    const detail = err instanceof Error ? err.message : String(err);
    logStructured('error', { at: 'auth.me', error: detail });
    return jsonError(c, 503, 'ACCOUNT_STATUS_UNVERIFIED', 'Unable to verify account status');
  }
});

// ── 설치 식별자 계정(2026-12-30 오너, 1.5 — `docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」) ──
//
// 앱에 로그인이 없다. 앱이 처음 열릴 때 만든 무작위 UUID(설치 식별자)를 보내면 그 설치의 계정 토큰을 준다. 서버는 식별자의
// SHA-256 만 저장하고(`app_installs`, 마이그레이션 #164) 원문을 로그에 남기지 않는다. 옛 로그인 라우트는 옛 앱(1.4.x) 때문에
// 그대로 둔다(스펙 「단계」 — 3단계에서 지운다).

/** 설치 바디 검증 실패 — 설치 식별자가 틀렸으면 `INSTALL_ID_INVALID`, 그 밖(플랫폼 등)은 `AUTH_VALIDATION_FAILED`. */
function installBodyInvalid(
  c: AuthContext,
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }>,
): Response | undefined {
  return issues.some((issue) => issue.path[0] === 'install_id')
    ? jsonError(c, 400, 'INSTALL_ID_INVALID', 'install_id must be a UUID')
    : undefined;
}

/** 설치 해시로 찾은 계정 — 설치 행은 있는데 계정 행이 없으면(`id` null) 버려진 설치다. */
type InstallAccountRow = {
  install_user_id: string;
  id: string | null;
  email: string | null;
  plan: 'free' | 'plus' | null;
  token_epoch: number | string | null;
  deletion_status: string | null;
} & Record<string, unknown>;

async function findInstallAccount(db: Client, installHash: string): Promise<InstallAccountRow | null> {
  const res = await db.execute({
    sql: `SELECT ai.user_id AS install_user_id, u.id, u.email, u.plan, u.token_epoch, u.deletion_status,
                 u.dynamic_prompt_settings_json
          FROM app_installs ai
          LEFT JOIN users u ON u.id = ai.user_id
          WHERE ai.install_hash = ?
          LIMIT 1`,
    args: [installHash],
  });
  return res.rows.length > 0 ? typedRow<InstallAccountRow>(res.rows[0]!) : null;
}

/** 경쟁(같은 식별자의 첫 호출 둘)에서 진 쪽이 다시 읽는 횟수의 상한. 한 번이면 이긴 쪽의 행이 보인다. */
const INSTALL_ATTEMPTS = 3;

/**
 * POST /auth/install `{ install_id, platform }` — 인증 없음(`/api/auth/*` 한도). 응답 `{ token, user, created }`.
 *
 * - 해시로 설치를 찾아 **살아 있는 계정**이면 그 계정의 토큰(지금 세대)을 준다(`created: false`). 세션이 끊긴 앱(만료·폐기)도
 *   같은 식별자로 다시 불러 조용히 돌아온다.
 * - 없으면 **익명 계정 + 설치 행**을 만든다(`created: true` — 약관 동의부터 받는다). `users.email` 은 자리표시 값
 *   `<id>@anonymous.invalid` 이고 응답·JWT 에는 싣지 않는다.
 * - 찾은 계정이 탈퇴 유예(또는 행이 없음)면 그 설치 행을 지우고 **새 계정**을 만든다 — 탈퇴는 되돌리지 않는다.
 *
 * ⚠ **경쟁에 안전하다.** 같은 식별자의 첫 호출 둘이 동시에 오면 둘 다 '없음' 을 읽는다. 만들기는 한 batch(한 트랜잭션)의
 *   두 문장이다 — 계정 행은 그 설치가 아직 없을 때만, 설치 행은 방금 그 계정 행이 생겼을 때만 넣는다. 진 쪽은 두 문장 모두
 *   0행이라 아무것도 남기지 않고, 다시 읽어 이긴 쪽의 계정을 받는다. 계정은 언제나 하나로 끝난다.
 * ⚠ 마이그레이션 #164 전(배포 직후 창)에는 표가 없어 500 이다 — 앱은 다시 시도하면 된다(fail-closed, CLAUDE.md).
 */
auth.post('/install', async (c) => {
  const parsed = await parseAuthBody(c, InstallSessionRequestSchema, {
    onInvalid: (issues) => installBodyInvalid(c, issues),
  });
  if (!parsed.ok) return parsed.response;
  const { install_id: installId, platform } = parsed.data;
  const db = getDB(c.env);
  try {
    const installHash = await hashInstallId(installId);
    for (let attempt = 0; attempt < INSTALL_ATTEMPTS; attempt++) {
      const found = await findInstallAccount(db, installHash);
      if (found?.id && found.deletion_status !== 'pending_deletion') {
        await db.execute({
          sql: `UPDATE app_installs SET last_seen_at = datetime('now') WHERE install_hash = ?`,
          args: [installHash],
        });
        const email = publicEmail(found.email);
        const token = await signAppJwt(
          { sub: found.id, email, epoch: Number(found.token_epoch ?? 0) },
          c.env.JWT_SECRET,
        );
        return c.json({
          token,
          user: userJson({
            id: found.id,
            email,
            plan: found.plan,
            dynamicPromptSettings: dynamicPromptSettingsFromRow(found),
          }),
          created: false,
        });
      }
      if (found) {
        // 탈퇴 유예이거나 계정 행이 없다 — 그 설치를 떼고 새 계정을 만든다. 그 계정 id 에 묶인 행만 지운다(그 사이 다른
        // 요청이 이미 새 계정을 붙였으면 건드리지 않는다).
        await db.execute({
          sql: `DELETE FROM app_installs WHERE install_hash = ? AND user_id = ?`,
          args: [installHash, found.install_user_id],
        });
        logStructured('info', { at: 'auth.install', op: 'stale_install_released' });
      }
      const userId = crypto.randomUUID();
      const [, linked] = await db.batch(
        [
          {
            sql: `INSERT INTO users (id, email)
                  SELECT ?, ?
                  WHERE NOT EXISTS (SELECT 1 FROM app_installs WHERE install_hash = ?)`,
            args: [userId, anonymousEmailFor(userId), installHash],
          },
          {
            sql: `INSERT INTO app_installs (install_hash, user_id, platform)
                  SELECT ?, ?, ?
                  WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
                    AND NOT EXISTS (SELECT 1 FROM app_installs WHERE install_hash = ?)`,
            args: [installHash, userId, platform, userId, installHash],
          },
        ],
        'write',
      );
      if ((linked?.rowsAffected ?? 0) > 0) {
        logStructured('info', { at: 'auth.install', op: 'account_created', platform });
        const token = await signAppJwt({ sub: userId, epoch: 0 }, c.env.JWT_SECRET);
        return c.json({
          token,
          user: userJson({
            id: userId,
            email: null,
            plan: 'free',
            dynamicPromptSettings: EMPTY_DYNAMIC_PROMPT_SETTINGS,
          }),
          created: true,
        });
      }
      // 같은 식별자의 다른 요청이 먼저 만들었다 — 다시 읽어 그 계정을 준다.
    }
    throw new Error('install account did not settle');
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_INSTALL_FAILED', 'Failed to resolve install account');
  }
});

/** adopt 트랜잭션의 결과 — 끊을 소셜 연결은 지우기 **전에** 읽어 둔다(커밋 뒤 그 값으로 끊는다). */
type AdoptOutcome =
  | { kind: 'conflict' }
  | { kind: 'missing' }
  | { kind: 'adopted'; appleRefreshToken: string | null; kakaoId: string | null };

/**
 * POST /auth/install/adopt `{ install_id, platform }` — 앱 JWT. 응답 `{ token, user }`.
 *
 * **옛 로그인 계정을 익명 계정으로 바꾼다**(스펙 「옛 로그인 계정 → 익명 계정」 — 업데이트한 첫 실행). 한 트랜잭션에서:
 * 설치 행을 붙이고, `email` 을 자리표시 값으로, `password_hash`·`google_id`·`apple_id`·`apple_refresh_token`·`kakao_id` 를
 * NULL 로 바꾼다. 계정 행·목소리·동의·한도 기록은 그대로다.
 *
 * - 해시가 **다른 살아 있는 계정**에 붙어 있으면 409 `INSTALL_ALREADY_LINKED`(아무것도 바꾸지 않는다). 붙은 계정이 탈퇴
 *   유예거나 없으면 `/auth/install` 과 같이 버려진 설치로 보고 떼어 낸다.
 * - 이미 이 계정에 붙어 있으면 멱등이다 — 다시 불러도 같은 답이다(재시도 안전).
 * - 애플·카카오 연결은 커밋 **뒤** 끊는다(애플 `revokeAppleToken`, 카카오 어드민 키 `unlinkKakaoUser`). 실패해도 바꾸기는
 *   되돌리지 않고 기록만 남긴다 — 값은 이미 지웠다(재시도용 토큰을 남겨 두지 않는다). 구글은 서버에 토큰이 없어 앱이 끊는다.
 * - 토큰 세대는 올리지 않는다 — 같은 계정의 다른 기기도 자기 세션으로 adopt 를 불러야 한다(올리면 그 기기는 401 을 받고
 *   새 계정으로 갈라진다).
 */
const installAdopt = new Hono<AppEnv>();
installAdopt.use('*', authMiddleware);
installAdopt.post('/', async (c) => {
  const parsed = await parseAuthBody(c as unknown as AuthContext, InstallAdoptRequestSchema, {
    onInvalid: (issues) => installBodyInvalid(c as unknown as AuthContext, issues),
  });
  if (!parsed.ok) return parsed.response;
  const { install_id: installId, platform } = parsed.data;
  const userPk = c.get('userIdPK');
  const db = getDB(c.env);
  let outcome: AdoptOutcome;
  try {
    const installHash = await hashInstallId(installId);
    outcome = await withWriteTransaction(db, async (tx): Promise<AdoptOutcome> => {
      const [linkedRes, accountRes] = await tx.batch([
        {
          sql: `SELECT ai.user_id, u.deletion_status
                FROM app_installs ai
                LEFT JOIN users u ON u.id = ai.user_id
                WHERE ai.install_hash = ?
                LIMIT 1`,
          args: [installHash],
        },
        {
          sql: `SELECT apple_refresh_token, kakao_id FROM users WHERE id = ? LIMIT 1`,
          args: [userPk],
        },
      ]);
      const account = accountRes?.rows[0];
      if (!account) return { kind: 'missing' };
      const linked = linkedRes?.rows[0];
      if (linked && String(linked.user_id) === userPk) {
        await tx.execute({
          sql: `UPDATE app_installs SET last_seen_at = datetime('now') WHERE install_hash = ?`,
          args: [installHash],
        });
      } else {
        if (linked) {
          const linkedStatus = (linked.deletion_status as string | null) ?? null;
          if (linkedStatus !== null && linkedStatus !== 'pending_deletion') return { kind: 'conflict' };
          // 탈퇴 유예거나 계정 행이 없는 설치다 — 떼어 내고 이 계정에 붙인다.
          await tx.execute({
            sql: `DELETE FROM app_installs WHERE install_hash = ? AND user_id = ?`,
            args: [installHash, String(linked.user_id)],
          });
        }
        await tx.execute({
          sql: `INSERT INTO app_installs (install_hash, user_id, platform) VALUES (?, ?, ?)`,
          args: [installHash, userPk, platform],
        });
      }
      await tx.execute({
        sql: `UPDATE users
              SET email = ?,
                  password_hash = NULL,
                  google_id = NULL,
                  apple_id = NULL,
                  apple_refresh_token = NULL,
                  kakao_id = NULL
              WHERE id = ?`,
        args: [anonymousEmailFor(userPk), userPk],
      });
      const appleRefreshToken = (account.apple_refresh_token as string | null) ?? null;
      const kakaoId = account.kakao_id == null ? null : String(account.kakao_id);
      return {
        kind: 'adopted',
        appleRefreshToken: appleRefreshToken && appleRefreshToken.trim() !== '' ? appleRefreshToken : null,
        kakaoId: kakaoId && kakaoId.trim() !== '' ? kakaoId : null,
      };
    });
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_INSTALL_FAILED', 'Failed to adopt install');
  }
  if (outcome.kind === 'missing') {
    return jsonError(c, 401, 'AUTH_USER_NOT_FOUND', 'User not found');
  }
  if (outcome.kind === 'conflict') {
    return jsonError(c, 409, 'INSTALL_ALREADY_LINKED', 'Install is linked to another account');
  }

  // 커밋 뒤 소셜 연결을 끊는다 — 실패해도 바꾸기는 되돌리지 않는다(기록만). 오류 문구에는 상태 코드만 실린다.
  if (outcome.appleRefreshToken) {
    // `appleSignInConfig` 는 PEM 이 잘려 있으면 던진다 — 설정 생성까지 try 안에 둔다(파기 크론과 같은 이유).
    try {
      const signInConfig = appleSignInConfig(c.env, c.env.APPLE_BUNDLE_ID);
      if (!signInConfig) throw new Error('Apple sign-in is not configured: Apple revoke skipped');
      await revokeAppleToken(signInConfig, outcome.appleRefreshToken);
      logStructured('info', { at: 'auth.install_adopt', op: 'apple_revoked' });
    } catch (err) {
      logRouteError(c, err);
    }
  }
  if (outcome.kakaoId) {
    try {
      const adminKey = c.env.KAKAO_ADMIN_KEY?.trim();
      if (!adminKey) throw new Error('KAKAO_ADMIN_KEY unset: Kakao unlink skipped');
      await unlinkKakaoUser(adminKey, outcome.kakaoId);
      logStructured('info', { at: 'auth.install_adopt', op: 'kakao_unlinked' });
    } catch (err) {
      logRouteError(c, err);
    }
  }

  try {
    const session = await issueAccountSession(db, c.env.JWT_SECRET, userPk);
    if (!session) return jsonError(c, 401, 'AUTH_USER_NOT_FOUND', 'User not found');
    logStructured('info', { at: 'auth.install_adopt', op: 'adopted', platform });
    return c.json(session);
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_INSTALL_FAILED', 'Failed to adopt install');
  }
});
auth.route('/install/adopt', installAdopt);

// POST /auth/logout — 전 기기 로그아웃(sign-out-all-devices). authMiddleware 를 통과한
// 사용자의 users.token_epoch 를 +1 하여, 현재까지 발급된 모든 앱 JWT(이전 epoch)를
// 즉시 폐기한다. 다음 로그인 시 새 epoch 가 박힌 토큰이 발급된다.
// NOTE: 비밀번호 재설정 라우트는 아직 없다. 추가될 경우, 재설정 성공 시에도 반드시
//       동일하게 token_epoch 를 +1 하여 유출된 기존 세션을 무효화해야 한다.
// authMiddleware 가 userIdPK/userId 를 심으므로 별도 AppEnv 서브앱으로 마운트한다.
const logout = new Hono<AppEnv>();
logout.use('*', authMiddleware);
logout.post('/', async (c) => {
  const userPk = c.get('userIdPK');
  const db = getDB(c.env);
  try {
    await db.execute({
      sql: `UPDATE users
            SET token_epoch = token_epoch + 1
            WHERE id = ?`,
      args: [userPk],
    });
    return c.json({ success: true });
  } catch (err) {
    logRouteError(c, err);
    return jsonError(c, 500, 'AUTH_LOGOUT_FAILED', 'Logout failed');
  }
});
auth.route('/logout', logout);

export default auth;
