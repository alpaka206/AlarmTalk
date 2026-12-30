/**
 * 인증 미들웨어. 모든 보호 라우트(`/api/*`)는 이 미들웨어를 통과한다.
 *
 * **앱 JWT 전용(B5).** 과거에는 Google ID Token 을 Bearer 로 직접 받아
 * 검증했으나, provider ID 토큰을 그대로 통과시키면 (a) 폐기/로그아웃 불가
 * (token_epoch 가 없음) (b) audience/만료가 provider 정책에 종속되는 문제가 있다.
 * 이제 provider 토큰은 오직 /auth/google 교환 엔드포인트에서만 쓰이고,
 * 그 외 모든 보호 라우트는 자체 발급 앱 JWT(APP_JWT_ISSUER) 만 받는다.
 *
 * 검증 후 `users` 행을 해석해(없으면 401) `userIdPK`(FK 기준 식별자)를
 * 컨텍스트에 심고, (1) JWT epoch < users.token_epoch 이면 폐기된 토큰으로 보아
 * 401(TOKEN_REVOKED), (2) 탈퇴 유예(pending_deletion) 계정은 본인조회/철회 외
 * API 를 막는다.
 */
import type { Context, Next } from 'hono';
import type { ErrorCode } from '@alarmtalk/shared';
import type { AppEnv } from '../types';
import type { ResultSet } from '@libsql/client';
import { jsonError } from '../lib/api-error';
import { verifyAppJwt } from '../lib/jwt';
import { getDB } from '../lib/db';
import { latestConsentsFromRows, latestConsentsStatement } from '../lib/consent';
import { logStructured } from '../lib/logger';

interface TokenPayload {
  sub: string;
  email?: string;
  iss: string;
  aud: string;
  exp: number;
  epoch: number;
}

/**
 * 앱 JWT 전용 인증 미들웨어 (provider ID 토큰 직접 수용 제거됨).
 */
export async function authMiddleware(c: Context<AppEnv>, next: Next) {
  const authHeader = c.req.header('Authorization');
  if (!authHeader) {
    return jsonError(c, 401, 'AUTH_MISSING', 'Authorization header required');
  }
  if (!authHeader.startsWith('Bearer ')) {
    return jsonError(c, 401, 'AUTH_INVALID_SCHEME', 'Authorization header must use Bearer scheme');
  }

  const token = authHeader.slice(7);
  if (!token) {
    return jsonError(c, 401, 'AUTH_EMPTY_TOKEN', 'Token is empty');
  }
  if (!c.env?.JWT_SECRET) {
    return jsonError(c, 503, 'INTERNAL_ERROR', 'Authentication is temporarily unavailable');
  }

  try {
    // 앱 JWT 만 수용한다. provider(Google) ID 토큰은 여기서 거부되고,
    // /auth/google 교환 라우트(authMiddleware 비적용)에서만 처리된다.
    // verifyAppJwt 가 iss/aud/exp/서명을 모두 검증하며 실패 시 throw → 401.
    const app = await verifyAppJwt(token, c.env.JWT_SECRET);
    const verified: TokenPayload = {
      sub: app.sub,
      email: app.email,
      iss: app.iss,
      aud: app.aud,
      exp: app.exp,
      epoch: app.epoch ?? 0,
    };

    // 토큰이 담고 있던 로그인 식별자. 아래에서 users.id 로 해석한 뒤 userId 는 PK 로
    // 덮어쓴다. 이 값은 결제-계정 바인딩 대조(옛 앱이 구매 표식에 실은 로그인 id)에만 쓴다.
    c.set('userLoginId', verified.sub);
    c.set('userId', verified.sub);

    // `userId`(JWT sub)와 `userIdPK`(users.id)는 이제 같은 값이다 — sub 이 users.id 로
    // 통일됐다(auth.ts). FK 참조(voice_profiles.user_id, messages.user_id, ...)에는
    // `userIdPK` 를 쓴다.
    try {
      const db = getDB(c.env);
      // sub 은 언제나 users.id 다(2026-07-28 b05c6c195). 그 전에 sub = google_id 로 발급된 토큰을 받던 폴백
      // (`OR google_id = ?`)은 2026-12-18 에 걷었다 — 그 토큰들은 수명이 7일이던 때 발급돼 2026-08-05 에 모두 끝났다.
      // 동의 미들웨어가 곧 읽을 동의 기록을 같은 왕복에 싣는다 — 요청마다 DB 를 두 번 오가던 것을 한 번으로.
      const [found, consentRows] = (await db.batch(
        [
          { sql: 'SELECT id, google_id, deletion_status, token_epoch FROM users WHERE id = ?', args: [verified.sub] },
          latestConsentsStatement(verified.sub),
        ],
        'read',
      )) as [ResultSet, ResultSet];
      let pk: string;
      let googleId: string | null = null;
      let deletionStatus = 'active';
      let tokenEpoch = 0;
      if (found.rows.length > 0) {
        pk = String(found.rows[0]!.id);
        googleId = (found.rows[0]!.google_id as string | null) ?? null;
        deletionStatus = String(found.rows[0]!.deletion_status ?? 'active');
        tokenEpoch = Number(found.rows[0]!.token_epoch ?? 0);
      } else {
        // 사용자 행이 없으면 401 이다. 과거에는 여기서 users 행을 즉석 생성했는데,
        // 계정 행은 /auth/* 교환·가입 라우트가 이미 만들어 주므로 이 경로에 도달한다는 건
        // (a) 계정이 파기됐거나 (b) 토큰이 우리 DB 와 무관하다는 뜻이다. 자동 생성은
        // 탈퇴한 계정을 남은 토큰으로 되살리고, google_id = id = sub 인 행을 만들어
        // 식별자 규약(google_id 는 구글 계정 식별자 전용)을 다시 깨뜨렸다.
        return jsonError(c, 401, 'AUTH_USER_NOT_FOUND', 'User not found');
      }
      c.set('userIdPK', pk);
      c.set('requestStartConsents', latestConsentsFromRows(consentRows.rows));
      // 호환 식별자는 토큰의 sub 이 아니라 DB 의 google_id 다. sub 은 이제 항상 users.id 라,
      // sub 만으로는 옛 앱이 구매 표식(obfuscatedAccountId·appAccountToken)에 실었을 수 있는
      // google_id 를 알 수 없다. 구글 계정이 아니면(google_id 없음) sub 을 그대로 쓴다.
      // ⚠ 소유권 판정에는 쓰지 않는다 — 자식 행의 user_id 는 언제나 users.id 다(2026-12-30 dev·prod 전수 확인).
      if (googleId && googleId.trim() !== '') c.set('userLoginId', googleId);
      c.set('userId', pk);

      // 탈퇴 유예(pending_deletion) 계정은 **모든** 인증 API 사용을 차단한다(개인정보보호법 제21조, migrations #41 주석).
      // 예외는 없다 — 옛 앱의 철회 버튼(`DELETE /user/me/deletion`)·삭제 뒤 푸시 해제 예외는 2026-10-16 에 지웠다(그 앱들은
      // `minSupported` 로 막았고, 지금 앱은 둘 다 부르지 않는다 — 신청이 그 계정의 푸시 등록을 서버에서 지운다).
      // 앱은 이 코드를 받으면 **이 기기에서 그 계정을 떠난다**(알람까지 끄는 명시적 로그아웃) — 다시 로그인하면
      // 서버가 탈퇴를 철회한다(`cancelPendingDeletionOnSignIn`).
      //
      // ⚠ **폐기 검사보다 먼저 본다**(2026-10-15, 코덱스 #904). 탈퇴 신청은 `token_epoch` 를 올려 모든 기기의 세션을
      //   끊는데, 폐기 검사가 먼저면 다른 기기는 `TOKEN_REVOKED`(401) 를 받고 그것을 **자동 만료**로 읽는다 — 자동
      //   만료는 같은 사람이 다시 로그인할 것으로 보고 알람 예약을 남기므로, 로그인 화면 뒤에서 보이지도 끌 수도 없는
      //   알람이 운다. 유예 코드를 받아야 그 기기도 알람까지 정리하고 떠난다.
      if (deletionStatus === 'pending_deletion') {
        return jsonError(c, 403, 'ACCOUNT_PENDING_DELETION', 'Account is scheduled for deletion');
      }

      // 토큰 폐기 검사(B5): JWT epoch 가 현재 users.token_epoch 보다 낮으면, 로그아웃
      // (전 기기) 또는 비밀번호 재설정으로 무효화된 구(舊) 토큰이다. 만료 전이라도 거부.
      if (verified.epoch < tokenEpoch) {
        return jsonError(c, 401, 'TOKEN_REVOKED', 'Token has been revoked');
      }
      c.set('tokenEpoch', verified.epoch);
    } catch (err) {
      // 사용자 행 해석에 실패하면 탈퇴 유예(pending_deletion) 여부를 확인할 수 없다.
      // 이때 요청을 계속 처리(fail-open)하면 유예 계정이 차단을 우회할 수 있으므로,
      // 상태 확인 불가 시에는 요청을 거부한다(fail-closed). PII 는 로그에 남기지 않는다.
      logStructured('error', {
        at: 'auth.user_resolve',
        error: err instanceof Error ? err.message : String(err),
      });
      return jsonError(c, 503, 'ACCOUNT_STATUS_UNVERIFIED', 'Unable to verify account status');
    }

    await next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    const code: ErrorCode = message.includes('expired')
      ? 'AUTH_TOKEN_EXPIRED'
      : message.includes('audience')
        ? 'AUTH_AUDIENCE_MISMATCH'
        : message.includes('issuer')
          ? 'AUTH_INVALID_ISSUER'
          : message.includes('format')
            ? 'AUTH_MALFORMED_TOKEN'
            : 'AUTH_VERIFICATION_FAILED';
    // 검증 실패 상세(토큰 발급자/audience)·구성 단서(GOOGLE_CLIENT_ID 설정 여부)를
    // 평문 콘솔에 남기면 토큰 위조 탐색에 악용될 수 있어, 코드만 구조화 로그로 남긴다.
    logStructured('warn', { at: 'auth.verify_failed', code });
    return jsonError(c, 401, code, message);
  }
}
