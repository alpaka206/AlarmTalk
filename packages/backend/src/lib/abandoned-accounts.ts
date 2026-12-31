/**
 * **앱을 지운 사람의 계정 정리**(2026-12-30 오너 — "삭제를 기준으로 하고 싶은데 설치된 채로 방치되는 거는 냅두고").
 *
 * 로그인이 없어서(`docs/spec/session-and-auth.md` 「로그인 없음」) 앱을 지우면 그 계정에 다시 들어갈 길이 없다. 그렇다고
 * "오래 안 열었다" 로 지우면 안 된다 — 알람 앱은 몇 달씩 안 열고 알람만 쓰는 사람이 흔하다. 그래서 **앱이 지워졌다는
 * 신호**를 기준으로 삼는다: 알림 서비스가 "이 기기 등록은 해제됐다" 고 답하는 것이다.
 *
 * - FCM: `UNREGISTERED`(404) — "This error can be caused by missing registration tokens, or unregistered tokens."
 *   공식 토큰 관리 문서는 그 응답이 꾸준히 조금씩 나는 것이 "normal as users uninstall your app or devices become
 *   inactive" 라고 적는다. 안드로이드 기기가 270일 동안 FCM 에 붙지 않아도 등록이 만료된다.
 * - APNs: 410 `Unregistered` — "The device token is inactive for the specified topic."
 *
 * 그 응답은 **보낼 때만** 온다. 그래서 두 단계다.
 *  1. `probeIdleDevices` — 30일 동안 서버 연결이 없는 무료 계정의 기기에 **보이지 않는 확인 신호**(`presence_probe`)를
 *     보낸다. 기기마다 7일에 한 번. 등록이 해제됐다는 답이 오면 기존 정리(`pruneStaleTokens`·`pruneDeadApnsTokens`)가 그
 *     토큰을 지운다. 앱은 이 신호를 받아도 아무것도 하지 않는다(모르는 type 은 두 앱 모두 건너뛴다 — 옛 앱 포함).
 *  2. `markAbandonedAccounts` — **남은 기기 등록이 하나도 없고 90일 동안 연결이 없는** 무료 계정을 탈퇴 유예(파기 기한 =
 *     지금)로 바꾼다. 실제 삭제는 평소 파기 cron 이 같은 절차로 한다(결제 기록 가명 보관·애플·카카오 연결 해제 포함).
 *
 * 남기는 것:
 *  - **시스템 계정**(기본 목소리의 주인 `SYSTEM_VOICE_LIBRARY_USER_ID` · 시스템 목소리를 가진 계정) — 앱으로 연결하는 일이 없고
 *    기기도 없어서 아래 조건에 그대로 걸린다. 지우면 기본 목소리가 통째로 사라진다.
 *  - 유료 계정(활성 구독 또는 `users.plan` 유료) — 쓰든 안 쓰든 돈을 내는 사람의 목소리를 지우지 않는다.
 *  - 기기 등록이 하나라도 살아 있는 계정 — 설치된 채로 둔 것이다.
 *  - 90일 안에 한 번이라도 연결한 계정(`user_app_presence` — 인증 API 요청마다 적힌다, `app_installs.last_seen_at`).
 *
 * ⚠ 기기 등록이 처음부터 없던 계정(옛 앱에서 로그아웃해 토큰을 지운 경우 등)도 90일 연결이 없으면 지운다. 그 계정은
 *   새 앱에서 다시 들어갈 길이 없다(로그인이 없고, 새 앱은 저장된 세션만 바꿔 쓴다).
 */
import type { Client } from '@libsql/client';
import type { Env } from '../types';
import { apnsConfigFromEnv, sendApnsNotifications, type ApnsMessage } from './apns';
import { pruneDeadApnsTokens, pruneStaleTokens, sendPushNotifications, type FcmMessage } from './fcm';
import { logStructured } from './logger';
import { SYSTEM_VOICE_LIBRARY_USER_ID } from './stock-clips';

/** 이 기간 동안 연결이 없으면 확인 신호를 보낸다. */
export const PROBE_AFTER_IDLE_DAYS = 30;
/** 같은 기기에 확인 신호를 다시 보내기까지. */
export const PROBE_INTERVAL_DAYS = 7;
/** 기기 등록이 모두 해제되고 이 기간 동안 연결이 없으면 지운다. */
export const ABANDONED_AFTER_IDLE_DAYS = 90;
/**
 * 정리를 시작하는 날. 1.5 배포 전에는 `GET /auth/me`(안드로이드 계정 확인 워커 — 앱을 안 열어도 15분마다)가 접속 기록에 남지
 * 않았다. 배포 직후 첫 cron 이 곧바로 돌면, 푸시 토큰이 없는 폰(구글 서비스 없는 안드로이드)이 다음 확인을 보내기 전에 정리될
 * 수 있다. 기록이 쌓이고 확인 신호가 한 바퀴(7일) 돌 시간을 둔다.
 */
export const ABANDONED_MARKING_STARTS_AT = Date.parse('2027-02-01T00:00:00.000Z');
/** 한 틱(5분)에 보내는 확인 신호 — 한 실행의 하위 요청 한도(~50) 안에 넉넉히. */
const PROBES_PER_TICK = 20;
/** 한 틱에 유예로 바꾸는 계정 — 실제 파기는 파기 cron 이 틱당 2건씩 한다. */
const MARKS_PER_TICK = 20;

type ProbeEnv = Partial<
  Pick<
    Env,
    | 'FIREBASE_PROJECT_ID'
    | 'FIREBASE_SERVICE_ACCOUNT_JSON'
    | 'APNS_KEY_ID'
    | 'APNS_PRIVATE_KEY'
    | 'APPLE_TEAM_ID'
    | 'APPLE_BUNDLE_ID'
    | 'ENVIRONMENT'
  >
>;

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

/**
 * "이 계정은 `since` 뒤로 서버에 연결한 적이 없고 무료다" — 두 단계가 같은 조건을 쓴다. `u` 는 users 별칭.
 * 값은 `idleSinceArgs` 순서대로 `?` 에 바인딩한다.
 */
const IDLE_FREE_ACCOUNT_SQL = `u.deletion_status = 'active'
  AND u.id <> '${SYSTEM_VOICE_LIBRARY_USER_ID}'
  AND NOT EXISTS (SELECT 1 FROM voice_profiles v WHERE v.user_id = u.id AND v.is_system = 1)
  AND COALESCE(u.plan, 'free') = 'free'
  AND datetime(u.created_at) < datetime(?)
  AND NOT EXISTS (SELECT 1 FROM user_app_presence p WHERE p.user_id = u.id AND datetime(p.last_seen_at) >= datetime(?))
  AND NOT EXISTS (SELECT 1 FROM app_installs i WHERE i.user_id = u.id AND datetime(i.last_seen_at) >= datetime(?))
  AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id AND s.status = 'active'
                    AND datetime(s.expires_at) > datetime(?))`;

function idleSinceArgs(now: Date, idleDays: number): string[] {
  const since = daysBefore(now, idleDays);
  return [since, since, since, now.toISOString()];
}

/** 1단계 — 오래 연결이 없는 무료 계정의 기기에 확인 신호를 보내고, 등록이 해제된 기기의 토큰을 지운다. */
export async function probeIdleDevices(db: Client, env: ProbeEnv, now: Date): Promise<{ probed: number }> {
  const due = await db.execute({
    sql: `SELECT t.id, t.token, t.platform FROM push_tokens t JOIN users u ON u.id = t.user_id
          WHERE t.platform IN ('android', 'ios')
            AND (t.probed_at IS NULL OR datetime(t.probed_at) < datetime(?))
            AND ${IDLE_FREE_ACCOUNT_SQL}
          ORDER BY t.probed_at IS NOT NULL, t.probed_at, t.id
          LIMIT ${PROBES_PER_TICK}`,
    args: [daysBefore(now, PROBE_INTERVAL_DAYS), ...idleSinceArgs(now, PROBE_AFTER_IDLE_DAYS)],
  });
  if (due.rows.length === 0) return { probed: 0 };

  // 보내기 전에 적는다 — 발송이 중간에 죽어도 다음 틱이 같은 기기에 곧바로 다시 보내지 않게.
  const ids = due.rows.map((r) => String(r.id));
  await db.execute({
    sql: `UPDATE push_tokens SET probed_at = ? WHERE id IN (${ids.map(() => '?').join(', ')})`,
    args: [now.toISOString(), ...ids],
  });

  const data = { type: 'presence_probe' };
  const fcmMessages: FcmMessage[] = [];
  const apnsMessages: ApnsMessage[] = [];
  for (const row of due.rows) {
    const token = String(row.token);
    if (row.platform === 'ios') apnsMessages.push({ token, title: '', body: '', data, silent: true });
    else fcmMessages.push({ token, title: '', body: '', data, priority: 'NORMAL' });
  }
  // 등록 해제라고 **답한 것만** 지운다(네트워크·설정 오류로는 지우지 않는다 — 두 정리 함수의 규칙 그대로).
  if (fcmMessages.length > 0) await pruneStaleTokens(db, await sendPushNotifications(fcmMessages, env));
  if (apnsMessages.length > 0) {
    const config = apnsConfigFromEnv(env);
    if (config) await pruneDeadApnsTokens(db, await sendApnsNotifications(apnsMessages, config));
  }
  logStructured('info', { at: 'abandoned_accounts.probe', android: fcmMessages.length, ios: apnsMessages.length });
  return { probed: due.rows.length };
}

/** 2단계 — 기기 등록이 모두 해제되고 90일 동안 연결이 없는 무료 계정을 파기 대상(유예, 기한 = 지금)으로 바꾼다. */
export async function markAbandonedAccounts(db: Client, now: Date): Promise<{ marked: number }> {
  if (now.getTime() < ABANDONED_MARKING_STARTS_AT) return { marked: 0 };
  const iso = now.toISOString();
  const res = await db.execute({
    sql: `UPDATE users
          SET deletion_status = 'pending_deletion',
              deletion_requested_at = ?,
              deletion_purge_at = ?,
              token_epoch = token_epoch + 1
          WHERE id IN (
            SELECT u.id FROM users u
            WHERE ${IDLE_FREE_ACCOUNT_SQL}
              AND NOT EXISTS (SELECT 1 FROM push_tokens t WHERE t.user_id = u.id)
            ORDER BY u.created_at, u.id
            LIMIT ${MARKS_PER_TICK}
          )`,
    args: [iso, iso, ...idleSinceArgs(now, ABANDONED_AFTER_IDLE_DAYS)],
  });
  const marked = Number(res.rowsAffected ?? 0);
  if (marked > 0) logStructured('info', { at: 'abandoned_accounts.mark', marked });
  return { marked };
}
