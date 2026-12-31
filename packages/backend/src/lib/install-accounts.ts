/**
 * **설치 식별자 계정**(2026-12-30 오너, 1.5 — `docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」).
 *
 * 앱에 로그인이 없다. 앱이 처음 열릴 때 만든 무작위 UUID(설치 식별자)의 SHA-256 이 `app_installs` 한 줄로 계정 하나를
 * 가리킨다(마이그레이션 #164). 이 파일은 세 라우트가 같이 쓰는 규칙을 한 곳에 둔다:
 *  - `POST /auth/install`·`/auth/install/adopt`(`routes/auth.ts`) — 해시·자리표시 이메일·응답 모양,
 *  - 결제 확정의 구매 복원(`routes/billing-apple.ts`·`billing-google.ts`) — 설치를 결제의 주인 계정으로 옮기기.
 *
 * ⚠ 설치 식별자 원문은 **비밀번호처럼** 다룬다 — 이것만 있으면 그 계정의 세션을 받는다. 저장·로그에는 해시만 쓴다.
 */
import type { ErrorCode } from '@alarmtalk/shared';
import { sha256Hex } from './jose';
import { signAppJwt } from './jwt';
import type { DbExecutor } from './transactions';
import { dynamicPromptSettingsFromRow } from './dynamic-prompt-settings';

/**
 * 익명 계정의 `users.email` 자리표시 값의 도메인. `email` 칸이 NOT NULL·UNIQUE 라 무엇이든 넣어야 한다 — `.invalid` 는
 * 절대 배달되지 않는 예약 도메인이다(RFC 2606). 3단계에서 칸째 지운다.
 */
export const ANONYMOUS_EMAIL_DOMAIN = 'anonymous.invalid';

/** 익명 계정의 자리표시 이메일 — `<users.id>@anonymous.invalid`. id 가 UUID 라 UNIQUE 와 부딪히지 않는다. */
export function anonymousEmailFor(userId: string): string {
  return `${userId}@${ANONYMOUS_EMAIL_DOMAIN}`;
}

/** 저장된 이메일이 자리표시 값인가(대소문자·앞뒤 공백 무시). */
export function isAnonymousEmail(email: unknown): boolean {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith(`@${ANONYMOUS_EMAIL_DOMAIN}`);
}

/**
 * 응답·JWT 에 실을 이메일. **자리표시 값은 싣지 않는다**(null) — 앱이 그 가짜 주소를 사람의 이메일로 보여 주거나
 * 저장하지 않게. 옛 로그인 계정(아직 바꾸지 않은)은 저장된 주소 그대로다.
 */
export function publicEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  return isAnonymousEmail(email) ? null : email;
}

/**
 * 설치 식별자의 저장 키 — 소문자로 바꾼 UUID 의 SHA-256(hex). iOS 의 `UUID().uuidString` 은 대문자라, 바꾸지 않으면 같은
 * 설치가 두 해시로 갈라진다.
 */
export function hashInstallId(installId: string): Promise<string> {
  return sha256Hex(installId.trim().toLowerCase());
}

/** 응답의 `user` — 로그인·가입·설치·`/auth/me`·구매 복원이 같은 모양으로 싣는다(`/auth/me` 는 `deletion_status` 를 하나 더). */
export function userJson(user: {
  id: unknown;
  email: unknown;
  plan: unknown;
  dynamicPromptSettings: unknown;
}) {
  return {
    id: user.id,
    // 이메일이 없으면(익명 계정) 빈 문자열이다 — null 이 아니다. 옛 앱(1.4.x)이 이 칸을 필수 문자열로 읽어서, 같은 계정을 쓰는
    // 다른 기기의 옛 앱이 null 에서 디코딩에 실패하지 않게.
    email: publicEmail(user.email) ?? '',
    plan: user.plan ?? 'free',
    dynamic_prompt_settings: user.dynamicPromptSettings,
  };
}

/** 세션을 서명하는 데 필요한 계정 행 — `loadAccountSessionRow` 가 읽는다. */
export type AccountSessionRow = Record<string, unknown> & { id: unknown; email: unknown; plan: unknown; token_epoch: unknown };

/**
 * 세션을 서명할 계정 행을 읽는다(없으면 null). 구매 복원은 **결제 반영과 같은 트랜잭션 안에서** 읽어 둔다 — 커밋 뒤에는
 * DB 를 다시 부르지 않고 서명만 하도록(커밋 뒤 읽기가 실패하면 호출자 계정은 이미 유예인데 새 토큰을 못 받는다).
 */
export async function loadAccountSessionRow(
  db: Pick<DbExecutor, 'execute'>,
  userPk: string,
): Promise<AccountSessionRow | null> {
  const res = await db.execute({
    sql: `SELECT id, email, plan, token_epoch, dynamic_prompt_settings_json FROM users WHERE id = ? LIMIT 1`,
    args: [userPk],
  });
  return (res.rows[0] as AccountSessionRow | undefined) ?? null;
}

/**
 * 계정 행으로 **지금 세대**의 토큰과 `user` 를 만든다. 세대(`token_epoch`)는 올리지 않는다 — 부르는 쪽이 이미 올렸으면
 * 올린 값이 읽혀 있다. 이메일은 자리표시 값이면 싣지 않는다(`publicEmail`).
 */
export async function signAccountSession(
  jwtSecret: string,
  row: AccountSessionRow,
): Promise<{ token: string; user: ReturnType<typeof userJson> }> {
  const email = publicEmail(row.email);
  const token = await signAppJwt(
    { sub: String(row.id), email, epoch: Number(row.token_epoch ?? 0) },
    jwtSecret,
  );
  return {
    token,
    user: userJson({
      id: String(row.id),
      email,
      plan: row.plan,
      dynamicPromptSettings: dynamicPromptSettingsFromRow(row),
    }),
  };
}

/** 계정 행을 읽어 세션을 만든다(`loadAccountSessionRow` + `signAccountSession`). 행이 없으면 null. */
export async function issueAccountSession(
  db: Pick<DbExecutor, 'execute'>,
  jwtSecret: string,
  userPk: string,
): Promise<{ token: string; user: ReturnType<typeof userJson> } | null> {
  const row = await loadAccountSessionRow(db, userPk);
  return row ? signAccountSession(jwtSecret, row) : null;
}

/** 구매 복원으로 설치를 옮긴 결과. */
export type AccountMoveOutcome =
  /** 호출자의 설치를 주인 계정으로 옮기고, 호출자 계정을 곧 파기될 탈퇴 유예로 바꿨다. */
  | 'moved'
  /** 주인 계정이 없거나 탈퇴 유예다 — 옮길 곳이 없다(호출부는 예전처럼 403). */
  | 'owner_unavailable'
  /**
   * 호출자 계정이 비어 있지 않다 — 활성 구독이나 저장한 목소리가 있다. 옮기면 호출자 계정을 지우므로 그것들이 사라진다
   * (호출부는 예전처럼 403). 스펙은 '비어 있던 호출자 계정' 만 지운다.
   */
  | 'caller_not_empty';

/**
 * **구매 복원 — 결제가 계정을 데려온다**(스펙 「구매 복원」). 반드시 쓰기 트랜잭션 안에서 부른다 — 결제 반영
 * (`applyStoreEntitlement`)과 함께 커밋되거나 함께 롤백돼야 한다.
 *
 * 1. 주인 계정이 살아 있는지(행이 있고 탈퇴 유예가 아닌지), 호출자 계정이 비어 있는지 **트랜잭션 안에서** 다시 본다.
 * 2. 호출자의 설치 행을 전부 주인 계정으로 옮긴다.
 * 3. 호출자의 푸시 등록을 지우고(그 기기는 새 세션으로 다시 등록한다), 호출자 계정을 **파기 기한 = 지금**인 탈퇴 유예로
 *    바꾸고 세대를 올린다 — 다음 파기 크론이 평소 절차(`purgeUserAccount`)로 지운다. 옮긴 뒤 남은 호출자 토큰은 쓸 수 없다.
 */
export async function moveInstallsToOwner(
  tx: DbExecutor,
  callerPk: string,
  ownerPk: string,
  now: Date,
): Promise<AccountMoveOutcome> {
  if (callerPk === ownerPk) return 'owner_unavailable';
  const [owner, caller] = await tx.batch([
    { sql: `SELECT deletion_status FROM users WHERE id = ? LIMIT 1`, args: [ownerPk] },
    {
      sql: `SELECT
              (SELECT COUNT(*) FROM subscriptions WHERE user_id = ? AND status = 'active') AS active_subscriptions,
              (SELECT COUNT(*) FROM voice_profiles
                WHERE user_id = ? AND COALESCE(is_system, 0) = 0 AND COALESCE(is_draft, 0) = 0) AS saved_voices`,
      args: [callerPk, callerPk],
    },
  ]);
  const ownerRow = owner?.rows[0];
  if (!ownerRow || ownerRow.deletion_status === 'pending_deletion') return 'owner_unavailable';
  const callerRow = caller?.rows[0];
  if (Number(callerRow?.active_subscriptions ?? 0) > 0 || Number(callerRow?.saved_voices ?? 0) > 0) {
    return 'caller_not_empty';
  }
  const nowIso = now.toISOString();
  await tx.batch([
    {
      sql: `UPDATE app_installs SET user_id = ?, last_seen_at = datetime('now') WHERE user_id = ?`,
      args: [ownerPk, callerPk],
    },
    { sql: `DELETE FROM push_tokens WHERE user_id = ?`, args: [callerPk] },
    {
      sql: `UPDATE users
            SET deletion_status = 'pending_deletion',
                deletion_requested_at = ?,
                deletion_purge_at = ?,
                token_epoch = token_epoch + 1
            WHERE id = ?`,
      args: [nowIso, nowIso, callerPk],
    },
  ]);
  return 'moved';
}

/** 구매 복원이 트랜잭션 안에서 멈춰야 할 때 던진다 — 롤백한 뒤 라우트가 예전 응답(403 등)으로 바꾼다. */
export class AccountMoveAbort extends Error {
  constructor(
    readonly reason: 'owner_unavailable' | 'caller_not_empty' | 'entitlement_rejected',
    /** `entitlement_rejected` 일 때 — 결제 반영이 돌려준 거절(예전 응답 그대로 내보낸다). */
    readonly rejection?: { status: 409; errorCode: ErrorCode },
  ) {
    super(`account move aborted: ${reason}`);
    this.name = 'AccountMoveAbort';
  }
}
