// Apple 결제(StoreKit 2) 확인 라우트.
//
// 구조는 `billing-google.ts` 의 confirm 과 같다:
//   클라 주장 무시 → 스토어 API 로 검증 → applyStoreEntitlement 로 구독 반영.
// 다른 점은 애플이 purchaseToken 대신 **transactionId** 를 쓴다는 것뿐이다.
//
// ⚠ 기존 구글 경로는 이 파일과 완전히 분리돼 있다. 공유하는 것은 provider 를 인자로 받는
// `applyStoreEntitlement` 뿐이고, 그건 이미 provider-agnostic 하게 짜여 있었다.
import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { jsonError } from '../lib/api-error';
import { getDB } from '../lib/db';
import {
  cancelSubscriptionImmediate,
  findActiveSubscriptionsByUserPk,
  hasActivePaidEntitlement,
  findStoreTransactionsForSubscriptions,
  notifyBillingStateChanged,
  schedulePaidVoiceRetention,
  storeRenewalProvidersOf,
  type ActiveSubscription,
} from '../lib/billing-cancel';
import { logStructured } from '../lib/logger';
import { withWriteTransaction, type DbExecutor } from '../lib/transactions';
import { BillingStateChangedError } from '../lib/billing-reconciliation';
import { applyStoreEntitlement, loadPlanByKey } from '../lib/store-billing';
import { AllowAccountMoveSchema } from '@alarmtalk/shared';
import {
  AccountMoveAbort,
  loadAccountSessionRow,
  moveInstallsToOwner,
  signAccountSession,
  type AccountSessionRow,
} from '../lib/install-accounts';
import {
  appleStoreKitConfigFromEnv,
  applePlanKeyFromProductId,
  fetchAppleTransaction,
  fetchAppleSubscriptionStatus,
  APPLE_SUBSCRIPTION_STATUS,
  AppleTransactionNotFoundError,
  type AppleTransactionInfo,
} from '../lib/apple-storekit';

/** App Store 오퍼 코드로 시작한 트랜잭션의 `offerType`(`AppleTransactionInfo.offerType`). */
const APPLE_OFFER_TYPE_OFFER_CODE = 3;

const billingApple = new Hono<AppEnv>();

interface ConfirmRequest {
  transaction_id: string;
  /** '구매 복원' 을 눌렀을 때만 true — 결제의 주인이 다른 살아 있는 계정이면 이 설치를 그 계정으로 옮긴다. */
  allow_account_move: boolean;
}

function parseConfirmRequest(raw: unknown): ConfirmRequest | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Body must be a JSON object' };
  const body = raw as Record<string, unknown>;
  const transactionId = typeof body.transaction_id === 'string' ? body.transaction_id.trim() : '';
  if (!transactionId) return { error: 'transaction_id is required' };
  // 길이 상한은 서버에도 둔다(CLAUDE.md 입력 규약) — 거대한 문자열이 URL·조회로 흘러가지 않게.
  if (transactionId.length > 128) return { error: 'transaction_id is too long' };
  const allowAccountMove = AllowAccountMoveSchema.safeParse(body.allow_account_move);
  if (!allowAccountMove.success) return { error: 'allow_account_move must be a boolean' };
  return { transaction_id: transactionId, allow_account_move: allowAccountMove.data === true };
}

billingApple.post('/apple/confirm', async (c) => {
  // 구성 가드 — 구글 경로와 동일하게 503 fail-closed.
  // App Store Connect 값(Issuer ID / Key ID / .p8 / 번들 ID)이 없으면 애플에 물어볼 수 없고,
  // 물어보지 못한 채로 통과시키면 클라 주장을 그대로 믿는 것이 된다.
  const config = appleStoreKitConfigFromEnv(c.env);
  if (!config) {
    return jsonError(
      c,
      503,
      'APPLE_BILLING_UNCONFIGURED',
      'Apple billing is not configured on the server',
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = parseConfirmRequest(body);
  if ('error' in parsed) {
    return jsonError(c, 400, 'INVALID_REQUEST', parsed.error);
  }

  // 인증 미들웨어가 이미 users 행을 확인하고 PK 를 심었다(`middleware/auth.ts`).
  const callerPk = c.get('userIdPK');
  // 결제를 반영할 계정. 구매 복원으로 계정을 옮기면(아래 `accountMoveFromPk`) 결제의 주인 계정이 된다.
  let userPk = callerPk;
  // 구매 복원으로 옮길 때 — 설치를 떼어 낼 호출자 계정. 옮기지 않으면 null.
  let accountMoveFromPk: string | null = null;

  // 애플에 직접 조회한다. 클라가 보낸 것은 transaction id 문자열 하나뿐이고,
  // 상품·만료·소유 여부는 전부 이 응답이 권위다.
  let info;
  try {
    info = await fetchAppleTransaction(parsed.transaction_id, config);
  } catch (err) {
    if (err instanceof AppleTransactionNotFoundError) {
      return jsonError(c, 404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');
    }
    logStructured('error', {
      at: 'billing.apple.confirm',
      step: 'lookup',
      error: String(err),
    });
    return jsonError(c, 502, 'APPLE_VERIFICATION_FAILED', 'Apple verification failed');
  }

  // ⚠ **선물 상품(소모성 `com.alarmtalk.app.personal_gift_1m`)은 2026-10-14 에 없앴다 — 되살리지
  //   말 것**(App Store 심사 지침 3.1.1, 두 번째 반려 — `docs/spec/plan-gates.md` 「선물 코드 — 폐지」). 상품 목록에서
  //   빠졌으므로 그 결제는 **여기서** 모르는 상품으로 끝난다 — 아래 환불 회수·체인 조회·계정 바인딩·
  //   발급 어디에도 닿지 않는다. 예전 선물 갈래(코드 발급·결제 연결·환불 회수)는 통째로 지웠다.
  //   할인·무료 이용은 스토어 오퍼 코드로 준다.
  const planKey = applePlanKeyFromProductId(info.productId);
  if (!planKey) {
    return jsonError(c, 400, 'UNKNOWN_PRODUCT', `Unknown Apple product id: ${info.productId}`);
  }

  const db0 = getDB(c.env);

  // 환불·취소된 트랜잭션으로 권한을 얻을 수 없게 한다.
  //
  // ⚠ **거절만 하면 이미 준 권한이 그대로 남는다**(코덱스 #730 3차). 기간 중 환불의 통보는
  //   둘이다 — 애플 서버 알림(`REFUND`·`REVOKE`, `routes/billing-apple-notifications.ts`)과 클라가
  //   `Transaction.updates` 로 물어다 준 이 요청. 알림은 URL 설정·전달 실패로 빠질 수 있으니 이
  //   갈래도 회수한다. 여기서 400 만 돌려주면, 알림이 빠졌을 때 만료 크론이 재조회할 때까지 —
  //   즉 저장된 `expires_at` 까지 — 환불받은 계정이 계속 유료로 남는다.
  //
  //   회수 대상은 **그 트랜잭션에 묶인 구독**이지 요청을 보낸 계정이 아니다. 환불은
  //   애플이 확인해 준 사실이고(`fetchAppleTransaction` 이 검증한다), 그 구독은 누가
  //   알려 주든 끊기는 것이 맞다.
  if (info.revocationDate) {
    // 판정·회수는 서버 알림(`routes/billing-apple-notifications.ts`)의 환불 갈래와 같은 함수다 — 아래
    // `revokeAppleRefund` 주석.
    const outcome = await revokeAppleRefund(db0, c.env, config, info, 'billing.apple.confirm');
    if (outcome === 'unknown') {
      // ⚠ **판정을 못 했으면 판정한 척하지 않는다**(코덱스 #733 8차). 400 은 앱이
      //   **최종 판정**으로 읽어 환불 큐에서 지우고 트랜잭션을 끝낸다 — 그러면 다시 올릴
      //   경로가 사라지고, 정작 회수는 하지 않은 채다. 재시도 가능한 502 로 돌려준다
      //   (`adjudicatedStatuses` 에 없으므로 앱이 큐에 남긴다).
      return jsonError(c, 502, 'APPLE_VERIFICATION_FAILED', 'Apple verification failed');
    }
    if (outcome === 'changed') {
      return jsonError(
        c,
        502,
        'APPLE_VERIFICATION_FAILED',
        'Subscription changed during verification',
      );
    }
    return jsonError(c, 400, 'TRANSACTION_REVOKED', 'Transaction was revoked');
  }

  // ⚠ **자동갱신 구독은 앱이 보낸 트랜잭션이 아니라 _체인의 현재 상태_ 로 판정한다**
  //   (2026-09-20, `docs/spec/billing-lifecycle.md` 「애플 결제 확정」). 스토어가 진실이다.
  //
  //   앱이 올리는 id 는 애플이 **재전달한 옛 갱신**일 수 있다. 그 한 건만 보면 체인은 살아
  //   있는데 만료(400)로 거절하고, 표식도 옛 주인 것을 읽는다 — 돈을 내고 있는 사용자가
  //   "결제가 한 번에 안 된다" 로 겪었다(2026-09-19 운영 로그). 그래서 보낸 id 는 **어느
  //   체인인지 찾는 열쇠**로만 쓰고, 표식·상품·만료는 전부 애플이 돌려준 **가장 최근
  //   트랜잭션**에서 읽는다. 어느 트랜잭션이 올라오든 답이 같다.
  let effective: AppleTransactionInfo = info;
  let chainStatus: number | null = null;
  let chainGraceExpiresDate: number | undefined;
  try {
    const chain = await fetchAppleSubscriptionStatus(info.originalTransactionId, config);
    effective = chain.latest;
    chainStatus = chain.status;
    chainGraceExpiresDate = chain.gracePeriodExpiresDate;
  } catch (err) {
    if (!(err instanceof AppleTransactionNotFoundError)) {
      // 판정을 못 했으면 판정한 척하지 않는다 — 재시도 가능한 502.
      logStructured('error', {
        at: 'billing.apple.confirm',
        step: 'chain_status',
        error: String(err),
      });
      return jsonError(c, 502, 'APPLE_VERIFICATION_FAILED', 'Apple verification failed');
    }
    // 체인을 못 찾았다(방금 조회된 트랜잭션인데 상태 API 에만 없다) — 보낸 트랜잭션으로
    // 판정한다. 예전 동작 그대로라 잃는 것이 없다.
  }
  const subscriptionPlanKey = applePlanKeyFromProductId(effective.productId);
  if (!subscriptionPlanKey) {
    return jsonError(c, 400, 'UNKNOWN_PRODUCT', `Unknown Apple product id: ${effective.productId}`);
  }

  // ⚠ **이 결제가 이 계정 것인지 확인한다**(2026-08-18 Codex #697 P1).
  // 구글 갈래는 `obfuscatedExternalAccountId` 로 처음부터 이 검사를 했는데 애플에는
  // 없었다. 애플은 **끝내지 않은 트랜잭션을 재전달**하므로, 서버 확정에
  // 실패한 채 같은 기기에서 다른 AlarmTalk 계정으로 로그인하면 그 트랜잭션이 **새 세션의
  // 토큰으로** 다시 올라온다 — 검사가 없으면 나중 계정이 구독을 가져간다.
  //
  // 대조 값은 클라가 구매 시 `appAccountToken` 에 실은 우리 쪽 사용자 id(UUID)다.
  // 구글이 해시를 쓰는 것과 달리 애플은 **UUID 만** 허용해 그대로 싣는다.
  // ⚠ 표식은 **체인의 최신 트랜잭션**에서 읽는다(위 `effective`). 보낸 트랜잭션의 표식을
  //   읽으면, 이미 다른 계정에게 넘어간 체인을 앞 주인이 옛 영수증으로 도로 가져간다.
  const appleAccountToken = effective.appAccountToken?.trim().toLowerCase();
  // 스토어가 찍어 준 표식이 **호출자 본인**인가. 아래 검사를 통과한 뒤에도 쓴다.
  let purchaserVerified = false;
  if (appleAccountToken) {
    const candidates = [c.get('userLoginId'), c.get('userId'), userPk]
      .map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
      .filter((v) => v.length > 0);
    purchaserVerified = candidates.includes(appleAccountToken);
    if (!purchaserVerified) {
      // ⚠ **표식이 가리키는 계정이 이미 없으면 막지 않는다**(2026-09-19).
      //
      //   애플 구독은 **App Store 계정**에 달려 있고 앱 계정이 사라져도 자동 갱신이 계속된다.
      //   그래서 탈퇴했다가 같은 사람이 다시 가입하면, 새 계정으로는 그 구독을 영원히
      //   되찾을 수 없었다 — 결제 화면은 애플이 "이미 구독 중" 이라 새 결제를 만들어 주지
      //   않고, 서버는 표식이 다르다며 403 으로 막는다. 사용자가 할 수 있는 일이 없다.
      //   (2026-09-18 테스트에서 이 고리가 실제로 재현됐다.)
      //
      //   표식의 주인이 **살아 있을 때만** 막는 것이 이 검사의 본래 뜻이다 — 두 계정이
      //   같은 결제를 다투는 상황 말이다. 주인이 없으면 다툴 상대가 없다.
      //   (예전에는 선물(소모성)만 주인이 없어도 막았다 — 코드를 새로 발행하는 일이라서. 선물은
      //   2026-10-14 에 없앴고 그 상품은 위 `UNKNOWN_PRODUCT` 에서 끝나 여기 오지 않는다.)
      const ownerAlive = await db0.execute({
        // id 로 맞은 행을 먼저 본다(옛 결제는 google_id 를 표식으로 실었다).
        sql: `SELECT id, deletion_status FROM users
              WHERE lower(id) = ? OR lower(google_id) = ?
              ORDER BY CASE WHEN lower(id) = ? THEN 0 ELSE 1 END
              LIMIT 1`,
        args: [appleAccountToken, appleAccountToken, appleAccountToken],
      });
      const owner = ownerAlive.rows[0];
      // ⚠ **구매 복원은 결제의 주인 계정으로 옮긴다**(2026-12-30, 1.5 — `docs/spec/session-and-auth.md` 「구매 복원」).
      //   로그인이 없어 다시 깐 앱·바꾼 폰은 새 익명 계정이다. 사용자가 '구매 복원' 을 눌렀을 때만(`allow_account_move`)
      //   403 대신 이 설치를 주인 계정으로 옮긴다 — 앱 시작의 자동 대조는 싣지 않는다(모르는 사이 계정이 바뀌면 안 된다).
      //   ⚠ **가족 공유로 받은 결제는 옮기지 않는다**(`inAppOwnershipType = FAMILY_SHARED`). 가족 구성원이 복원을 누르면
      //   결제한 사람의 계정(목소리)을 가져가 버린다. 주인이 탈퇴 유예여도 옮기지 않는다(곧 파기될 계정이다).
      const familyShared =
        effective.inAppOwnershipType === 'FAMILY_SHARED' || info.inAppOwnershipType === 'FAMILY_SHARED';
      if (
        owner &&
        parsed.allow_account_move &&
        !familyShared &&
        owner.deletion_status !== 'pending_deletion'
      ) {
        accountMoveFromPk = callerPk;
        userPk = String(owner.id);
        // 스토어가 체인의 최신 결제에 찍은 표식이 옮겨 갈 계정이다.
        purchaserVerified = true;
        logStructured('info', {
          at: 'billing.apple.confirm',
          step: 'account_binding',
          note: 'restore moves install to the purchase owner',
        });
      } else if (owner) {
        logStructured('warn', {
          at: 'billing.apple.confirm',
          step: 'account_binding',
          error: 'appAccountToken mismatch',
        });
        return jsonError(
          c,
          403,
          'TRANSACTION_ACCOUNT_MISMATCH',
          'Purchase is bound to another account',
        );
      }
      if (!owner) {
        // 주인 없는 표식이다 — 지금 계정이 이어받는다. 추적할 수 있게 기록은 남긴다.
        logStructured('warn', {
          at: 'billing.apple.confirm',
          step: 'account_binding',
          error: 'appAccountToken points to a deleted account; adopting',
        });
      }
    }
  } else {
    // 식별자가 없는 **최초 청구**는 거절한다(구글 갈래와 같은 규칙 — 유출 토큰
    // first-claim 구멍을 막는다). 이미 바인딩된 트랜잭션의 재전송은 통과시킨다.
    // iOS 는 첫 공개 빌드(1.2.8, 2026-09-22 게재)보다 앞선 2026-08-18 부터 모든 구매에
    // appAccountToken 을 싣는다(`SubscriptionManager.purchase`) — 식별자 없는 옛 클라 구매가
    // 존재하지 않으므로 엄격해도 안전하다.
    const boundRes = await db0.execute({
      sql: `SELECT user_id FROM store_transactions
            WHERE provider = 'apple' AND provider_transaction_id = ?`,
      args: [info.originalTransactionId],
    });
    // ⚠ **오퍼 코드로 시작한 구독은 예외다**(2026-12-29, `docs/spec/plan-gates.md` 「스토어 오퍼 코드」).
    //   사용자가 App Store 에서 코드를 넣으면 구독이 **앱 밖에서** 생겨 표식이 없다. 막으면 코드를 쓴
    //   사람이 스토어에서는 체험 중인데 앱은 무료로 남는다. 첫 연결은 그 트랜잭션을 올린 계정에 준다 —
    //   오퍼 코드 트랜잭션은 그 기기의 StoreKit 만 배달한다. 체험 뒤 갱신분만 올라오면 표식도 오퍼도
    //   없어 여전히 막힌다(체험 기간 안에 앱을 열면 리스너가 올린다).
    const viaOfferCode =
      info.offerType === APPLE_OFFER_TYPE_OFFER_CODE ||
      effective.offerType === APPLE_OFFER_TYPE_OFFER_CODE;
    if (boundRes.rows.length === 0 && viaOfferCode) {
      logStructured('info', {
        at: 'billing.apple.confirm',
        step: 'account_binding',
        note: 'first claim via offer code',
      });
    } else if (boundRes.rows.length === 0) {
      logStructured('warn', {
        at: 'billing.apple.confirm',
        step: 'account_binding',
        error: 'appAccountToken missing on first claim',
      });
      return jsonError(
        c,
        403,
        'TRANSACTION_ACCOUNT_UNVERIFIED',
        'Purchase is missing the account identifier',
      );
    }
  }

  // 자동 갱신 구독은 expiresDate 가 반드시 있다. 없으면 우리가 파는 상품이 아니다
  // (소모품·비소모품). 만료를 모르면 언제까지 권한을 줄지도 모르므로 거절한다.
  if (!effective.expiresDate) {
    return jsonError(c, 400, 'TRANSACTION_NOT_SUBSCRIPTION', 'Transaction has no expiry');
  }
  // 권한의 끝 — 유예 중이면 결제된 기간의 끝이 아니라 **유예의 끝**이다(재조회와 같은 규칙).
  const expiresAt = new Date(
    chainStatus === APPLE_SUBSCRIPTION_STATUS.IN_GRACE_PERIOD
      ? (chainGraceExpiresDate ?? Number.NaN)
      : effective.expiresDate,
  );
  // 애플이 말한 상태로 가른다. `null` 은 체인을 못 찾아 보낸 트랜잭션으로 판정하는 경우다.
  const entitledByStore =
    chainStatus === null ||
    chainStatus === APPLE_SUBSCRIPTION_STATUS.ACTIVE ||
    chainStatus === APPLE_SUBSCRIPTION_STATUS.IN_GRACE_PERIOD;
  const endedByStore =
    chainStatus === APPLE_SUBSCRIPTION_STATUS.EXPIRED ||
    chainStatus === APPLE_SUBSCRIPTION_STATUS.REVOKED ||
    chainStatus === APPLE_SUBSCRIPTION_STATUS.IN_BILLING_RETRY;
  if (!entitledByStore && !endedByStore) {
    // 모르는 상태값이다 — 권한 부여 근거도, 거절 근거도 아니다. 재시도 가능한 실패로 둔다.
    logStructured('error', {
      at: 'billing.apple.confirm',
      step: 'chain_status',
      error: `unknown Apple subscription status ${String(chainStatus)}`,
    });
    return jsonError(c, 502, 'APPLE_VERIFICATION_FAILED', 'Apple verification failed');
  }
  if (chainStatus !== null && entitledByStore) {
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      // 애플은 유효하다는데 끝 시각을 못 읽었다 — 언제까지 줄지 모르는 채로 주지 않는다.
      logStructured('error', {
        at: 'billing.apple.confirm',
        step: 'chain_status',
        error: 'entitled status without a future expiry',
        status: chainStatus,
      });
      return jsonError(c, 502, 'APPLE_VERIFICATION_FAILED', 'Apple verification failed');
    }
  }
  if (endedByStore || expiresAt.getTime() <= Date.now()) {
    // ⚠ **어느 결제가 만료였는지 남긴다**(2026-09-19). 이 거절이 반복될 때 로그만 보고는
    //   "앱이 새 결제를 만든 것인가, 옛 갱신을 다시 올린 것인가" 를 가릴 수 없었다 —
    //   실기기에서 그 구분이 안 돼 원인을 좁히는 데 하루가 걸렸다. 결제 번호·만료 시각은
    //   개인정보가 아니고, 애플 콘솔·서버 API 조회의 유일한 열쇠다.
    logStructured('warn', {
      at: 'billing.apple.confirm',
      step: 'expired',
      // 앱이 올린 것과 애플이 말한 최신 것을 **둘 다** 남긴다 — 다르면 재전달된 옛 갱신이다.
      sent_transaction_id: info.transactionId,
      transaction_id: effective.transactionId,
      original_transaction_id: effective.originalTransactionId,
      apple_status: chainStatus,
      expires_at: Number.isFinite(expiresAt.getTime()) ? expiresAt.toISOString() : null,
    });
    return jsonError(c, 400, 'SUBSCRIPTION_EXPIRED', 'Subscription already expired');
  }

  const db = getDB(c.env);

  // ⚠ **빠른 거절일 뿐, 권위는 아니다**(코덱스 #733 6차). 진짜 판정은
  //   `applyStoreEntitlement` 가 **쓰기 트랜잭션 안에서** 한다 — 여기서만 보면 두 스토어의
  //   확정이 동시에 들어올 때 둘 다 통과한다. 이 검사는 애플 호출·플랜 조회를 아끼는 용도다.
  //
  // ⚠ **다른 스토어가 아직 갱신을 쥐고 있으면 여기서 거절한다**(코덱스 #733 4차).
  //   앱도 막지만 그 판정은 **캐시된 스냅샷**이라, 같은 계정이 다른 기기에서 방금 Play
  //   구독을 시작한 경우를 못 본다(구매자 본인은 `plan_changed` 대상도 아니다). 그대로
  //   확정하면 `applyStoreEntitlement` 가 **우리 DB 의 Play 구독 행만** 취소하고 Play 는
  //   계속 갱신한다 — 두 곳에서 청구되고, 행이 사라져 앱에서 Play 를 관리할 입구도 없다.
  //
  //   거절해도 잃는 것은 없다: 스토어 트랜잭션은 그대로 남아 있으므로 Play 를 해지한 뒤
  //   앱이 다시 올리면(`resyncEntitlements`) 그때 통과한다.
  const activeSubscriptions = await findActiveSubscriptionsByUserPk(db, userPk);
  const renewalProviders = storeRenewalProvidersOf(
    await findStoreTransactionsForSubscriptions(
      db,
      // 해지 예약된 구독은 갱신 주인이 아니다 — 트랜잭션 안의 판정과 같은 규칙이어야
      // 두 곳이 다른 답을 내지 않는다.
      activeSubscriptions.filter((sub) => !sub.cancelAtPeriodEnd).map((sub) => sub.subscriptionId),
    ),
  );
  if (renewalProviders.includes('google')) {
    logStructured('warn', {
      at: 'billing.apple.confirm',
      step: 'cross_store_renewal',
      userPk,
    });
    return jsonError(
      c,
      409,
      'CROSS_STORE_RENEWAL_ACTIVE',
      'A Google Play subscription is still renewing for this account',
    );
  }

  const plan = await loadPlanByKey(db, subscriptionPlanKey);
  if (!plan) {
    return jsonError(c, 400, 'PLAN_NOT_FOUND', 'Plan not found');
  }

  // 구매 복원으로 옮기면 주인 계정의 세션 행을 같은 트랜잭션에서 읽어 둔다 — 커밋 뒤에는 서명만 한다.
  let movedSession: AccountSessionRow | null = null;
  let result: Awaited<ReturnType<typeof applyStoreEntitlement>>;
  try {
    result = await withWriteTransaction(db, async (txDb) => {
      // ⚠ **옮기기와 결제 반영은 한 트랜잭션이다** — 결제가 거절되면 옮기기도 되돌린다(호출자 계정이 유예로 남지 않게).
      if (accountMoveFromPk) {
        const moved = await moveInstallsToOwner(txDb, accountMoveFromPk, userPk, new Date());
        if (moved !== 'moved') throw new AccountMoveAbort(moved);
      }
      const applied = await applyStoreEntitlement(txDb, {
        userPk,
        provider: 'apple',
        // ⚠ originalTransactionId 를 쓴다. transactionId 는 **갱신마다 바뀌므로**
        // 그걸 키로 삼으면 매달 새 구독이 생긴다. originalTransactionId 는 구독 수명 동안
        // 고정이라 구글의 purchaseToken 과 같은 역할을 한다.
        providerTransactionId: effective.originalTransactionId,
        // 애플이 **체인의 최신 결제**에 호출자의 표식을 찍었을 때만 true(위 계정 바인딩 검사
        // 통과분). 체인의 소유권을 호출자에게 옮기는 근거다 — `lib/store-billing.ts` 주석.
        purchaserVerified,
        productId: effective.productId,
        plan,
        startsAt: new Date(effective.purchaseDate),
        // 애플은 이 트랜잭션의 결제 시각을 준다 — 서버 시각보다 정확하다.
        lastPaidAt: new Date(effective.purchaseDate),
        expiresAt,
        rawPayload: JSON.stringify({
          transactionId: effective.transactionId,
          type: effective.type,
          environment: effective.environment ?? null,
        }),
      });
      if (accountMoveFromPk) {
        if (!applied.ok) throw new AccountMoveAbort('entitlement_rejected', applied);
        movedSession = await loadAccountSessionRow(txDb, userPk);
        if (!movedSession) throw new AccountMoveAbort('owner_unavailable');
      }
      return applied;
    });
  } catch (err) {
    if (!(err instanceof AccountMoveAbort)) throw err;
    if (err.rejection) {
      return jsonError(c, err.rejection.status, err.rejection.errorCode, 'Purchase belongs to another account');
    }
    // 옮길 수 없다(주인이 그 사이 유예가 됐거나, 호출자 계정에 구독·목소리가 있다) — 예전처럼 막는다.
    logStructured('warn', {
      at: 'billing.apple.confirm',
      step: 'account_binding',
      error: `account move refused: ${err.reason}`,
    });
    return jsonError(c, 403, 'TRANSACTION_ACCOUNT_MISMATCH', 'Purchase is bound to another account');
  }

  if (!result.ok) {
    return jsonError(c, result.status, result.errorCode, 'Purchase belongs to another account');
  }

  // 체인을 넘겨준 앞 주인처럼 이 결제로 등급이 바뀐 사람에게 알린다.
  // (FCM 은 트랜잭션 안에서 쏘지 않는다 — 커밋 뒤 여기서.)
  await notifyBillingStateChanged(db, c.env, result.planChangedUserIds);

  // 옮겼으면 주인 계정의 토큰을 준다 — 앱은 세션을 갈아 끼우고 화면을 다시 불러온다(`account_moved`).
  const moved = movedSession ? await signAccountSession(c.env.JWT_SECRET, movedSession) : null;
  return c.json({
    success: true,
    plan_key: subscriptionPlanKey,
    subscription: result.subscription,
    ...(moved ? { token: moved.token, user: moved.user, account_moved: true } : {}),
  });
});

type AppleRefundOutcome = 'revoked' | 'chain_live' | 'unknown' | 'changed';

/**
 * **환불·회수 통보 하나를 처리한다** — 확정 라우트(앱이 `Transaction.updates` 로 물어다 준 환불)와 서버 알림
 * (`REFUND`·`REVOKE`)이 같이 쓰는 유일한 갈래다. 둘이 따로 판정하면 한쪽만 고쳐지는 사고가 난다.
 *
 * 1. 매핑된 활성 구독의 스냅샷을 먼저 읽고(`readRefundedMapping`),
 * 2. 애플에 **체인의 현재 상태**를 묻는다(`appleChainStatus`). ⚠ **체인이 아직 살아 있으면 손대지 않는다**(코덱스
 *    #733 2차) — 자동갱신 구독은 갱신마다 트랜잭션이 새로 나지만 `originalTransactionId` 는 **체인 전체가 공유**한다.
 *    옛 갱신 한 건이 뒤늦게 환불되면 그 id 로 **지금 살아 있는 구독 행**을 집어 취소하게 된다 — 돈을 내고 있는
 *    사람의 권한이 끊긴다(`chain_live`). 못 물어보면 `unknown`(호출부가 재시도 가능한 응답을 낸다).
 * 3. 끝난 체인이면 `revokeRefundedAppleSubscription` 이 쓰기 트랜잭션 안에서 스냅샷을 다시 대조하고 회수한다 — 그 사이
 *    새 갱신이 반영됐으면 `changed`(재시도).
 *
 * 남은 유료 권한(다른 스토어 구독)은 회수 안의 `hasActivePaidEntitlement`·
 * `cancelSubscriptionImmediate` 가 지킨다 — 여기서 따로 보지 않는다.
 */
export async function revokeAppleRefund(
  db: ReturnType<typeof getDB>,
  env: AppEnv['Bindings'],
  config: Parameters<typeof fetchAppleSubscriptionStatus>[1],
  info: { originalTransactionId: string; transactionId: string },
  logAt: string,
): Promise<AppleRefundOutcome> {
  const refundSnapshot = await readRefundedMapping(db, info);
  const chain = await appleChainStatus(config, info.originalTransactionId, logAt);
  if (chain === 'unknown') return 'unknown';
  if (chain === 'live') {
    logStructured('info', {
      at: logAt,
      step: 'revoked_stale_renewal',
      note: 'chain still live — skipping cleanup',
    });
    return 'chain_live';
  }
  try {
    await revokeRefundedAppleSubscription(db, env, info, refundSnapshot, logAt);
  } catch (error) {
    if (!(error instanceof BillingStateChangedError)) throw error;
    return 'changed';
  }
  return 'revoked';
}

/**
 * **이 구독 체인이 아직 살아 있는가** — 환불 통보 하나로 취소해도 되는지 가르는 자리다.
 *
 * `originalTransactionId` 는 체인 전체가 공유하므로, 옛 갱신이 환불됐다고 해서 **지금**
 * 구독이 끝났다는 뜻은 아니다.
 *
 * ⚠ **끝난 상태를 목록으로 적는다(허용 목록의 반대가 아니라).** 예전에는 `!== EXPIRED` 로
 * 썼는데, **지금 구독 자체가 환불되면 애플은 만료(2)가 아니라 `REVOKED`(5)** 를 준다 —
 * 그 한 글자 때문에 주 경로인 "지금 구독 환불" 이 통째로 새어 나갔다(코덱스 #733 3차).
 * 목록에 없는 값(애플이 나중에 늘릴 수도 있다)은 **살아 있다고 본다.**
 *
 * 재시도(3)·유예(4)는 회복형이라 여기서 끊지 않는다 — 만료 크론의 보류 갈래가 다룬다.
 * (`reconcileStoreSubscription`은 반대로 '권한 있는 상태'를 목록으로 적는다. 묻는 것이
 * 달라서 목록도 다르다: 저기는 "지금 유료인가", 여기는 "끝났는가" 다.)
 *
 * ⚠ **못 물어보면 `unknown` 이다 — '살아 있다' 로 접지 않는다**(코덱스 #733 8차).
 * 정리를 건너뛰는 것까지는 맞지만, 그때 라우트가 400(최종 판정)을 돌려주면 앱이 환불 큐에서
 * 지워 **다시 올릴 경로가 사라진다.** 호출부가 재시도 가능한 응답을 내야 한다.
 * (잘못 취소하는 쪽이 더 나쁘다는 판단은 그대로다 — 돈을 내고 있는 사람의 권한을 끊게 된다.)
 */
const APPLE_TERMINATED_STATUSES: readonly number[] = [
  APPLE_SUBSCRIPTION_STATUS.EXPIRED,
  APPLE_SUBSCRIPTION_STATUS.REVOKED,
];

async function appleChainStatus(
  config: Parameters<typeof fetchAppleSubscriptionStatus>[1],
  originalTransactionId: string,
  logAt: string,
): Promise<'live' | 'terminated' | 'unknown'> {
  try {
    const status = await fetchAppleSubscriptionStatus(originalTransactionId, config);
    return APPLE_TERMINATED_STATUSES.includes(status.status) ? 'terminated' : 'live';
  } catch (err) {
    logStructured('warn', {
      at: logAt,
      step: 'chain_status',
      error: String(err),
    });
    return 'unknown';
  }
}

async function readRefundedMapping(
  db: DbExecutor,
  info: { originalTransactionId: string; transactionId: string },
) {
  const result = await db.execute({
    sql: `SELECT st.user_id, st.subscription_id, st.last_paid_at, st.expires_at AS store_expires_at,
                 st.product_id, s.expires_at, s.updated_at,
                 s.plan_id, p.plan_type, p.key AS plan_key
          FROM store_transactions st
          JOIN subscriptions s ON s.id = st.subscription_id
          JOIN plans p ON p.id = s.plan_id
          WHERE st.provider = 'apple'
            AND st.provider_transaction_id IN (?, ?)
            AND s.status = 'active'`,
    args: [info.originalTransactionId, info.transactionId],
  });
  return result.rows[0];
}

/**
 * **환불된 애플 결제의 권한을 회수한다.**
 *
 * Play 의 RTDN `deactivate` 갈래와 같은 정리다(`billing-google-rtdn.ts`) — 매핑된 구독
 * 한 건만 취소하고, 목소리는 지우지 않고 보관 유예를 건다(재구독하면 entitle 경로가
 * 유예를 푼다). 강등되는 당사자에게 알린다.
 *
 * 구독만 처리한다. 예전에는 선물(소모성) 환불을 따로 회수했는데, 선물은 2026-10-14 에 없앴고
 * 그 상품은 라우트 앞의 `UNKNOWN_PRODUCT` 에서 끝나 여기 오지 않는다(되살리지 말 것 — App Store
 * 심사 지침 3.1.1).
 */
async function revokeRefundedAppleSubscription(
  db: ReturnType<typeof getDB>,
  env: AppEnv['Bindings'],
  info: { originalTransactionId: string; transactionId: string },
  expected: Awaited<ReturnType<typeof readRefundedMapping>>,
  logAt: string,
): Promise<void> {
  const now = new Date();
  // ⚠ **조회를 쓰기 트랜잭션 안에서 한다**(코덱스 #733). 밖에서 읽으면 그 사이에 같은
  //   사용자가 재구매·플랜 변경을 할 수 있고, 그러면 이 행은 이미 취소된 채 새 구독이
  //   권한을 쥐고 있다. 낡은 행으로 정리를 돌리지 않는다.
  const mapped = await withWriteTransaction(db, async (tx) => {
    const row = await readRefundedMapping(tx, info);
    // Apple 왕복 중 새 갱신이 같은 체인에 반영됐으면, 옛 종료 응답으로 회수하지 않는다.
    if (JSON.stringify(row) !== JSON.stringify(expected)) throw new BillingStateChangedError();
    if (!row) return null; // 매핑된 활성 구독이 없다 — 이미 정리됐거나 반영한 적이 없다.

    const refunded: ActiveSubscription = {
      subscriptionId: String(row.subscription_id),
      userPk: String(row.user_id),
      planId: String(row.plan_id),
      planType: String(row.plan_type),
      planKey: String(row.plan_key),
      // 환불 회수는 이 값을 보지 않는다 — 어차피 지금 끊는다.
      cancelAtPeriodEnd: false,
    };
    await cancelSubscriptionImmediate(tx, refunded, now, { deleteVoiceData: false });
    // ⚠ **아직 유료면 보관 유예를 걸지 않는다**(코덱스 #733 6차). 환불된 애플 구독이 이
    //   계정의 **여러 활성 구독 중 하나**일 수 있다(구글 구독·프로모가 남아 있는 경우) —
    //   `cancelSubscriptionImmediate` 는 살아남은 유료 플랜을 일부러 보존한다. 그런데
    //   유예 행을 무조건 깔면, 돈을 내고 있는 사용자에게 **"목소리가 3일 뒤 삭제돼요"**
    //   가 나간다. 스윕이 나중에 취소해 주긴 하지만, 그때는 이미 놀란 뒤다.
    const stillPaid = await hasActivePaidEntitlement(tx, refunded.userPk);
    if (!stillPaid) await schedulePaidVoiceRetention(tx, refunded.userPk, now);
    return refunded;
  });
  if (!mapped) return;
  logStructured('info', {
    at: logAt,
    step: 'revoked_cleanup',
    userPk: mapped.userPk,
    subscriptionId: mapped.subscriptionId,
  });
  // 푸시는 커밋 뒤에(트랜잭션 안에서 네트워크를 쓰지 않는다).
  //
  // ⚠ **여기서 던지면 라우트가 500 이 된다 — 정리는 이미 커밋됐는데.**(코덱스 #733 2차)
  //   그러면 앱은 `TRANSACTION_REVOKED` 를 못 받아 권위 상태를 다시 읽는 경로를 놓치고,
  //   푸시까지 못 받았으면 **회수가 끝났는데도 유료 상태를 그대로 들고 있다.**
  //   통지는 즉시성만 담당하고 정확성은 클라의 재조회가 보장한다 — 최선 노력으로 둔다.
  try {
    // `notifyBillingStateChanged` 는 **유예 행이 있는 사람만** 예고하므로, 아직 유료인
    // 사람은 알아서 빠진다(신호만 받는다).
    await notifyBillingStateChanged(db, env, [mapped.userPk]);
  } catch (err) {
    logStructured('error', {
      at: logAt,
      step: 'revoked_notify',
      error: String(err),
    });
  }
}

export default billingApple;
