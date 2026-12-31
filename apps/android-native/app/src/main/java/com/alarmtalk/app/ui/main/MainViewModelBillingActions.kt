package com.alarmtalk.app

import com.alarmtalk.app.billing.productIds
import com.alarmtalk.app.billing.renewsAutomatically
import com.alarmtalk.app.network.AlarmTalkApiClient
import com.alarmtalk.app.data.DowngradeNoticeStore
import android.app.Application
import android.util.Log
import androidx.lifecycle.viewModelScope
import com.alarmtalk.app.core.AlarmTalkLog
import com.alarmtalk.app.core.AlarmTalkLog.TAG
import com.alarmtalk.app.network.apiError
import com.alarmtalk.app.network.apiErrorCode
import com.alarmtalk.app.network.BillingSubscriptionResponse
import com.alarmtalk.app.network.CancelSubscriptionRequest
import com.alarmtalk.app.network.GooglePlayConfirmRequest
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock


/**
 * **스토어에 지금 유효한 구독을 묻고 등급을 갱신한다** — 「스토어가 권위다」를 앱에서 실제로
 * 지키는 자리(2026-08-31).
 *
 * 함께 `restorePurchases()` 를 돌려 **서버 화해까지** 시킨다. 예전에는 앱 시작 시
 * `resendUnconfirmedPurchases()` 만 돌았는데 그건 **미승인 건만** 고른다 — 자동갱신된 구독은
 * 이미 승인돼 있어 **영원히 걸리지 않았다.** 그래서 스토어는 갱신됐는데 서버는 옛 만료시각을
 * 들고 있는 상태가 스스로 낫지 않았다. `restorePurchases` 는 멱등하다(서버가
 * `/billing/google/confirm` 으로 검증해 `expires_at` 을 스토어 값으로 맞춘다).
 *
 * 실패해도 조용히 넘어간다 — 스토어를 못 읽은 것은 '무료' 가 아니라 '모름' 이고,
 * 판정기(`resolvePaidVoiceAccess`)가 서버 스냅샷으로 내려간다.
 */
/**
 * Play 에 지금 구독을 물어 캐시·state 를 갱신한다.
 *
 * ⚠ **한 번에 하나만 돈다**(2026-09-01 리뷰). 시작 경로와 탭 진입 경로가 각각 이 함수를
 * 던져 조회가 겹치는데, 계정 가드는 둘 다 통과시킨다. 예전에는 '세대' 로 밀려난 쪽을
 * 버렸는데 그러면 **나중에 시작해 실패한 조회가 먼저 시작한 성공까지 버리게** 만들어,
 * 그 회차에는 아무도 발행하지 못했다(확인 미완으로 남거나 옛 유료 캐시가 그대로 산다).
 * 직렬화하면 각 조회가 자기 잠금 안에서 **물어본 시점의 값**을 온전히 발행하고, 마지막에
 * 도는 조회가 가장 신선하다 — 버려지는 결과가 없다.
 */
internal suspend fun MainViewModel.refreshStoreEntitlement() {
    // 표는 Play 조회 **전에** 뜬다 — 조회가 중단점이다.
    val ticket = accessTicket() ?: return
    val userId = ticket.userId
    storeRefreshMutex.withLock {
    runCatching {
        val hash = playBilling.accountHashFor(userId)
        // ⚠ **null 은 '구독 없음' 이 아니라 '못 물어봤다' 다**(2026-08-31 리뷰).
        // 오프라인·연결 실패에서 신호를 지우면, 서버 스냅샷이 갱신 전 만료시각을 들고 있는
        // **결제 중인 사용자가 곧바로 무료로 떨어진다.** 못 물어봤으면 **이전 값을 그대로 둔다** —
        // 그 값에는 기한이 붙어 있어 오래 살아남지도 않는다(`STORE_ENTITLEMENT_TTL_MILLIS`).
        val query = playBilling.queryActiveSubscriptions(hash) ?: return@runCatching
        // ⚠ **임자를 알 수 없는 구독이 있으면 '확인했다' 고 하지 않는다**(2026-09-01 리뷰).
        // `obfuscatedAccountId` 를 붙이기 **전에** 산 구독에는 식별자가 없어 내 것으로도
        // 남의 것으로도 셀 수 없다. 그걸 그냥 걸러 내면 결과가 빈 목록 — "스토어가 없다고
        // 했다" 가 되어 확인 완료 표시를 세우고 캐시까지 지운다. RTDN 을 놓쳐 서버 기간이
        // 만료돼 있으면 그 길로 **되돌릴 수 없는 잠금**이 걸린다. 돈을 내고 있는 사용자에게.
        // 그래서 여기서는 아무것도 확정하지 않고, 복원만 보내 **서버가 붙여 판정하게** 한다.
        if (query.mine.isEmpty() && query.unattributed.isNotEmpty()) {
            android.util.Log.i(
                "MainViewModel",
                "Store has unattributed subscriptions; leaving entitlement undetermined",
            )
            // ⚠ **자동 정합화도 시작 계정을 들고 간다**(2026-09-01 리뷰). 안 넘기면
            // `confirmGooglePurchase` 가 콜백 시점의 계정을 시작 계정으로 잡는다 —
            // 조회 중 A→B 전환이면 A 의 구매가 B 의 인가로 제출돼 서버가 거절하고,
            // 정작 A 를 위한 정합화는 사라진다(수동 복원에만 넣어 뒀던 가드다).
            runCatching { playBilling.restorePurchases(ownerUserId = userId) }
            return@runCatching
        }
        val purchases = query.mine
        val nextKey = purchases
            .flatMap { it.productIds }
            .firstNotNullOfOrNull { com.alarmtalk.app.billing.PlayBillingProducts.planKeyFor(it) }
        // ⚠ **해지 예약된 구독은 TTL 로 늘리지 않는다**(2026-09-01 리뷰). TTL 은 '언제
        // 물어봤는가' 에서 시작하므로, 기간 말 해지를 만료 하루 전에 확인하면 그 뒤 **39일**
        // 을 로컬에서 유료로 통과시킨다 — 이 신호는 서버 만료보다 위라, 확정된 만료도
        // `plan_changed` 도 그 통행증을 못 끊는다.
        // `Purchase.isAutoRenewing == false` 면 이번 기간으로 끝난다는 뜻이니, 서버가 아는
        // 기간 말로 상한을 둔다. 자동갱신 중이면 갱신이 기간을 늘리므로 TTL 그대로 둔다
        // (그게 「스토어가 권위다」를 지키는 쪽이다).
        val ttlUntil = System.currentTimeMillis() + STORE_ENTITLEMENT_TTL_MILLIS
        val willNotRenew = purchases.isNotEmpty() && purchases.none { it.renewsAutomatically }
        val serverPeriodEnd = subscriptionResponse?.subscription?.expiresAt?.let { raw ->
            runCatching { java.time.Instant.parse(raw).toEpochMilli() }.getOrNull()
        }
        // ⚠ **이미 지난 기간으로 상한을 두면 신호가 태어나자마자 죽는다**(2026-09-01 리뷰).
        // RTDN 이 갱신을 놓쳐 서버가 **지난 기간 말**을 들고 있는데 사용자가 자동갱신을 끄면,
        // 방금 Play 로 확인한 유료 신호가 그 옛 시각으로 잘려 곧바로 만료된다 — 그리고 판정은
        // 같은 만료 구독으로 내려가 **돈 내는 사용자를 이번 기간 내내 막는다.**
        // 상한은 **미래인 기간 말**일 때만 쓴다.
        val futurePeriodEnd = serverPeriodEnd?.takeIf { it > System.currentTimeMillis() }
        val until = nextKey?.let {
            if (willNotRenew && futurePeriodEnd != null) minOf(ttlUntil, futurePeriodEnd) else ttlUntil
        }
        // ⚠ **조회 중 계정이 바뀌었으면 버린다**(2026-08-31 리뷰). 조회는 비동기라 A 가
        // 로그아웃하고 B 가 들어온 뒤에 A 의 결과가 도착할 수 있다 — 그대로 쓰면 무료 B 가
        // A 의 등급을 물려받아 편집기·목소리·저장 게이트를 전부 통과한다.
        if (authSession?.user?.id != userId) {
            android.util.Log.i("MainViewModel", "Dropping stale store entitlement: account changed")
            return@runCatching
        }
        // ⚠ **확인 완료 표시는 계정 가드를 통과한 뒤에만 세운다**(2026-08-31 리뷰).
        // 앞에서 세우면 A 의 결과를 버리면서도 **B 의 확인이 끝난 것으로 표시**되어,
        // B 의 서버 구독이 만료돼 있고 B 자신의 조회는 아직인 사이 되돌릴 수 없는 강등이 걸린다.
        //
        // ⚠ **메모리 사본도 문을 지난 뒤에만 발행한다**(2026-09-02 리뷰). 위 `userId` 가드는
        // **계정만** 보는데 `EntitlementWriter.write` 는 **세대(epoch)** 까지 본다 — 같은
        // 사람이 로그아웃하고 다시 들어오면 id 는 같고 세대만 바뀐다. 그때 write 는 정확히
        // 거절하는데 여기서 먼저 발행해 버리면 **새 세션이 옛 등급을 그대로 쓴다.**
        // `storeEntitlementChecked` 가 특히 위험하다 — 그게 서면 되돌릴 수 없는 무료 강등
        // (`billingNotEntitled` 잠금)이 걸릴 수 있다.
        // 판정은 캐시 쓰기와 **같은 답**이어야 하므로 문의 결과 하나로 가른다.
        //
        // 울림 경로는 BillingClient 를 못 붙인다 — 캐시에 적어 둬야 그때도 스토어를 존중한다.
        val storeWrite = entitlementWriter.write(ticket, "play entitlement") {
            it.copy(storePlanKey = nextKey, storeEntitlementUntilMillis = until)
        }
        if (storeWrite != EntitlementWrite.Applied) return@runCatching
        storeEntitlementChecked = true
        storePlanKey = nextKey
        storeEntitlementUntilMillis = until
        if (purchases.isNotEmpty()) {
            // 서버가 아직 모를 수 있다 — 멱등이므로 매번 보내도 안전하다.
            // 시작 계정을 함께 넘긴다(위 갈래와 같은 이유).
            runCatching { playBilling.restorePurchases(ownerUserId = userId) }
        }
    }.onFailure { error ->
        android.util.Log.w("MainViewModel", "Failed to refresh store entitlement", error)
    }
    }
}

internal fun MainViewModel.refreshBilling() {
    refreshBillingData(showMessage = true)
    // 서버 조회와 **같이** 스토어에도 묻는다 — Play 에는 iOS `Transaction.updates` 같은 푸시가
    // 없으므로 전경 진입마다 도는 이 자리가 폴링 지점이다(iOS `resyncEntitlements` 대응).
    viewModelScope.launch { refreshStoreEntitlement() }
}

/**
 * **이전 구매 복원.** 스토어에 남아 있는 활성 구독을 서버로 다시 보내 이용권을 되찾는다.
 *
 * 왜 버튼이 필요한가: 결제는 스토어가 권위인데(`docs/spec/billing-lifecycle.md`), 우리
 * 서버에 그 기록이 없는 상태가 생길 수 있다 — 기기를 바꾸거나 다른 경로로 로그인한 경우다.
 * 그때 사용자가 할 수 있는 일이 '다시 결제' 뿐이면 **같은 구독을 두 번 사게 된다.**
 * 애플이 심사 지침(3.1.1)으로 이 버튼을 요구하는 이유이고, 플레이에도 같은 기능이 있다.
 *
 * 복원 결과는 [MainViewModel.confirmGooglePurchase] 가 처리한다(성공하면 이용권이 갱신되고
 * 그쪽이 안내를 낸다). 여기서는 **보낼 것이 없었을 때만** 따로 알려 준다 — 아무 일도 일어나지
 * 않는 것과 구분되지 않기 때문이다.
 */
internal fun MainViewModel.restorePurchases() {
    val app = getApplication<android.app.Application>()
    bearerOrMessage(app.getString(R.string.msg_gb_login_required_billing_info)) ?: return
    if (billingBusy) return
    billingBusy = true
    message = app.getString(R.string.billing_restore_checking)
    viewModelScope.launch {
        // ⚠ **조회 전에 잡은 계정을 콜백까지 들고 간다**(2026-09-01 리뷰).
        // `restorePurchases` 안의 `queryPurchasesAsync` 가 중단점이라, 그 사이 A→B 전환이
        // 일어나면 콜백에서 `confirmGooglePurchase` 가 **B 를 시작 계정으로 잡는다** — 가드가
        // B==B 로 통과해 A 의 구매가 B 의 인가로 제출되고 결과·에러가 B 화면에 뜬다.
        val restoreOwnerUserId = authSession?.user?.id
        // null = 스토어에 묻지 못했다(연결·조회 실패, 예외 포함) — '없음'(0)과 다르다([restoreResultMessageRes]).
        val restored = runCatching {
            playBilling.restorePurchases(userInitiated = true, ownerUserId = restoreOwnerUserId)
        }
            .onFailure { error -> AlarmTalkLog.reportError("Failed to restore Play purchases", error) }
            .getOrNull()
        // ⚠ **busy 는 이 함수가 소유한다**(2026-09-01 리뷰). 예전에는 보낸 게 있으면
        // `confirmGooglePurchase` 콜백이 풀어 줬는데, 정합화를 조용하게 만들면서 그 콜백이
        // 더는 풀지 않는다 — 사용자가 '이전 구매 복원' 을 누르면 결제 UI 가 **뷰모델이 다시
        // 만들어질 때까지 잠긴 채** 남았다. 확인 요청은 이미 다 보냈고 결과는 구독 재조회로
        // 화면에 드러나므로, 여기서 풀어 주는 것이 맞다.
        billingBusy = false
        // 보낸 게 있으면 문구는 그대로 두고 **확인 결과가 덮어쓴다**(성공이면 '이용권이
        // 적용됐어요', 실패면 그 사유) — 그래서 복원은 `UserRestore` 로 보낸다.
        restoreResultMessageRes(restored)?.let { res -> message = app.getString(res) }
    }
}

/**
 * '이전 구매 복원' 에서 **보낸 구매가 없을 때** 무엇을 말하는가(보냈으면 null — 확인 결과가 말한다).
 *
 * 스토어에 묻지 못한 것(null — Play 연결·조회 실패)과 스토어가 없다고 답한 것(0)을 가른다(2026-11-22 두 앱 통일). 예전에는
 * 둘 다 "복원할 구매가 없어요" 였다 — Play 가 잠깐 안 붙었을 뿐인데 결제한 사용자가 구독이 사라진 줄 안다.
 */
@androidx.annotation.StringRes
internal fun restoreResultMessageRes(sent: Int?): Int? = when {
    sent == null -> R.string.billing_restore_failed
    sent == 0 -> R.string.billing_restore_none
    else -> null
}

/**
 * Play 상품(가격·무료 체험)을 다시 받는다 — 앱을 시작할 때와 **이용권 화면에 들어올 때**(2026-11-22 두 앱 통일 — iOS 는 그
 * 화면에 들어올 때 받는다). 시작할 때 한 번만 받으면 그때 실패한 기기는 앱을 다시 켤 때까지 폴백 가격으로 남고, 체험 자격이
 * 바뀐 것(결제한 뒤 체험 오퍼가 빠진다)도 화면에 늦게 실린다.
 *
 * 못 받으면 받아 둔 값을 그대로 둔다 — 상품 캐시는 받은 것만 덮는다(`PlayBillingManager.queryProductDetails`). 카드는 값이
 * 없어도 언제나 그려지고(폴백 가격), 시작 버튼은 누르는 순간 상품을 다시 받는다(`PlayBillingManager.launchPurchase`).
 */
internal fun MainViewModel.reloadPlayProducts() {
    viewModelScope.launch {
        runCatching { playBilling.preloadProducts() }
            .onSuccess {
                billingPlanPrices = listOf("personal")
                    .mapNotNull { key -> playBilling.formattedPriceForPlan(key)?.let { key to it } }
                    .toMap()
                billingPlanTrials = listOf("personal")
                    .mapNotNull { key -> playBilling.freeTrialPeriodForPlan(key)?.let { key to it } }
                    .toMap()
            }
            .onFailure { error -> Log.w(TAG, "Failed to load Play products", error) }
    }
}

internal fun MainViewModel.preloadBilling() {
    if (authSession == null || billingRefreshing || billingBusy) return
    refreshBillingData(showMessage = false)
}

// read-only 새로고침은 billingRefreshing 만 올린다 — billingBusy 를 쓰면 패널 진입
// 직후 구매 버튼이 네트워크 호출이 끝날 때까지 비활성화되는 문제가 있었다.
private fun MainViewModel.refreshBillingData(showMessage: Boolean) {
    // ⚠ **도는 조회가 있으면 버리지 않고 끝난 뒤 한 번 더 받는다**(2026-10-29 두 앱 비교). 서버가 플랜을 바꾸고 보낸
    //   `plan_changed` 가 바꾸기 전에 떠난 조회와 겹치면, 예전에는 이 요청이 버려지고 그 조회의 옛 답이 남았다(만료된 구독이
    //   화면에 유료로 남는다). 결제가 도는 동안(`billingBusy`)은 예전처럼 버린다 — 결제 확인·해지는 끝나며 구독을 다시
    //   받는다(`refreshBillingAfterMutation`).
    if (billingRefreshing) {
        billingRefreshQueued = true
        return
    }
    if (billingBusy) return
    val authorization = bearerOrMessage(str(R.string.msg_gb_login_required_billing_info)) ?: return
    // ⚠ **표는 요청 전에**(2026-09-02). 예전에는 이 경로에 소유자 가드가 아예 없어,
    // 조회 중 계정이 바뀌면 A 의 구독이 B 의 화면·스냅샷에 실렸다.
    val ticket = accessTicket() ?: return
    billingRefreshing = true
    val answerSeq = billingAnswers.begin()
    viewModelScope.launch {
        try {
            runCatching {
                api.getSubscription(authorization)
            }.onSuccess { subscription ->
                applySubscriptionResponse(ticket, subscription, answerSeq)
            }.onFailure { error ->
                AlarmTalkLog.reportError("Failed to load billing", error)
                if (showMessage) message = userFacingError(error, str(R.string.msg_gb_billing_info_load_failed))
            }
        } finally {
            billingRefreshing = false
            if (billingRefreshQueued) {
                billingRefreshQueued = false
                refreshBillingData(showMessage = false)
            }
        }
    }
}

/**
 * ⚠ **표를 받는다**(2026-09-02). 예전에는 응답 뒤에 지금 계정으로 키를 잡아,
 * 조회 중 A→B 전환이면 **A 의 구독이 B 의 스냅샷과 화면에** 실렸다.
 * 문이 거절하면 화면 상태도 건드리지 않는다.
 */
private fun MainViewModel.applySubscriptionResponse(
    ticket: AccessTicket,
    subscription: BillingSubscriptionResponse,
    answerSeq: Int,
) {
    // ⚠ **앞서 떠난 조회의 답이 늦게 와 새 상태를 덮지 않게 한다**(2026-10-29). 결제 탭 진입 조회가 느린 사이 해지하면, 해지 뒤
    //   재조회('언제 끝나요')가 먼저 실리고 늦게 온 진입 조회가 '이용 중'·해지 버튼으로 되돌렸다. 더 나중에 떠난 답이 실렸으면 버린다.
    if (!billingAnswers.isCurrent(answerSeq)) return
    if (saveSubscriptionSnapshot(ticket, subscription) != EntitlementWrite.Applied) return
    billingAnswers.markApplied(answerSeq)
    subscriptionResponse = subscription
    subscriptionAnsweredThisRun = true
    // 받았던 알람의 2단계는 이용권 답을 기다린다 — 목록·매니페스트보다 늦게 오면 여기서 다시 본다.
    promoteFormerReceivedAlarms(ticket.userId)
}

/**
 * 변경 뒤 결제 상태 재조회.
 *
 * ⚠ **시작할 때 뜬 표를 넘겨라**(2026-09-01 리뷰). 이 함수 안에 **또 하나의 중단점**
 * 이 있다 — 호출부에서 계정을 확인했더라도 여기서 요청을 기다리는 사이 A→B 전환이
 * 일어날 수 있고, 그러면 `saveSubscriptionSnapshot` 이 A 의 구독을 **지금 계정 B** 키로
 * 저장한다.
 */
private suspend fun MainViewModel.refreshBillingAfterMutation(
    authorization: String,
    reason: String,
    /** 뮤테이션을 **시작할 때** 뜬 표. 문이 계정·세대를 함께 본다. */
    ticket: AccessTicket?,
) {
    val answerSeq = billingAnswers.begin()
    runCatching {
        api.getSubscription(authorization)
    }.onSuccess { subscription ->
        if (ticket == null) {
            Log.i(TAG, "Dropping billing snapshot after $reason: no session ticket")
            return@onSuccess
        }
        applySubscriptionResponse(ticket, subscription, answerSeq)
    }.onFailure { error ->
        Log.w(TAG, "Failed to refresh billing after $reason", error)
    }
}

/**
 * 결제 확인·해지가 거절됐을 때의 문구 — **이 화면의 표 → 공용 표(`apiErrorMessage`) → [fallback]** 차례로 고른다(층 규칙은
 * `network/ApiErrorMessages.kt` 머리말). 2026-11-22 두 앱 통일 전에는 공용 표를 건너뛰어, 문구가 정해진 코드
 * (`CROSS_STORE_RENEWAL_ACTIVE`·`RATE_LIMITED` 등)도 기본 문구로 뭉개졌다. iOS `SubscriptionManager` 와 같은 차례다.
 *
 * 부르는 자리는 둘이다 — 결제 확인(`POST /billing/google/confirm`)과 해지(`POST /billing/cancel`). 표에는 그 둘이 실제로
 * 돌려주는 코드만 둔다: `PLAN_NOT_FOUND`(확인)·`NO_ACTIVE_SUBSCRIPTION`(해지)·영수증 주인 둘(확인). 결제 시작(checkout)
 * 전용 코드(`PLAN_INACTIVE`·`FREE_NOT_BILLABLE`)와 서버가 내지 않는 `SAME_PLAN`·`USER_NOT_FOUND` 갈래는 2026-12-17 에 지웠다.
 */
internal fun billingFailureMessage(context: android.content.Context, errorCode: String?, fallback: String): String =
    when (errorCode) {
        "NO_ACTIVE_SUBSCRIPTION" -> context.getString(R.string.msg2_billing_fail_no_active_subscription)
        "PLAN_NOT_FOUND" -> context.getString(R.string.msg2_billing_fail_plan_not_found)
        // 같은 영수증이 다른 계정에 이미 묶인 경우다(`lib/store-billing.ts` 의 409).
        // 재설치·계정 갈아타기에서 실제로 나오고, 사용자가 할 수 있는 일이 있으므로
        // 기본 문구로 흘리지 않는다 — 그 계정으로 로그인하면 된다.
        "TRANSACTION_OWNED_BY_OTHER_USER" ->
            context.getString(R.string.msg2_billing_fail_transaction_owned_by_other_user)
        // 이 결제는 **살아 있는 다른 계정**이 샀다(서버 403). 다시 시도해도 같다 — 할 일을 말한다(iOS 와 같은 문장).
        "TRANSACTION_ACCOUNT_MISMATCH" ->
            context.getString(R.string.msg2_billing_fail_transaction_account_mismatch)
        else -> com.alarmtalk.app.network.apiErrorMessage(context, errorCode) ?: fallback
    }

// ⚠ **코드를 쳐서 유료 기능을 여는 길(초대·선물·프로모 코드 등록)과 선물 이용권 구매를 되살리지
// 말 것** — App Store 지침 3.1.1(`docs/spec/plan-gates.md`). 앱이 파는 것은 구독뿐이다(`startPlayPurchase`).
// 할인·무료 이용은 스토어 오퍼 코드(App Store 오퍼 코드 · Play 프로모션 코드)로 준다.

/**
 * **결제를 시작해도 되는가** — 막아야 하면 보여 줄 문구 리소스, 진행해도 되면 null.
 *
 * ⚠ **캐시된 `subscriptionResponse` 로 판단하지 않는다.** 같은 계정이 **다른 기기에서 방금**
 * App Store 구독을 시작한 경우는 갱신 신호조차 오지 않는다(구매자 본인은 `plan_changed`
 * 대상이 아니다). 그래서 여기서 서버에 직접 묻는다.
 *
 * 구버전 응답(권한·갱신 주인 필드 없음)도 확인 실패로 처리한다.
 */
private suspend fun MainViewModel.crossStoreRenewalBlocked(
    session: com.alarmtalk.app.network.AuthSession,
    ticket: AccessTicket,
): Int? = storeRefreshMutex.withLock {
    // 이전 Play 조회가 무료 preflight의 캐시 무효화를 뒤집지 않도록 요청부터 저장까지
    // 같은 잠금 안에서 수행한다. 이후 Play 조회는 새 구매를 정상 반영할 수 있다.
    if (!responseStillBelongsToRequester(ticket.userId, ticket.epoch) ||
        ticket.userId != session.user.id) return@withLock R.string.msg_gb_billing_info_load_failed
    // 이 응답의 `user_plan` 도 plan 답이다 — `/auth/me` 와 **같은 순번**으로 가른다
    // (`AccountRequestLedger.claimPlanAnswer`, Codex #803). 표는 보내기 직전에 뜬다.
    val planRequest = beginAccountRequest()
    val fresh = try {
        api.getSubscription(AlarmTalkApiClient.bearer(session.token), refreshStore = "1")
    } catch (cancelled: kotlinx.coroutines.CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        AlarmTalkLog.reportError("Failed to preflight cross-store renewal", error)
        return@withLock R.string.msg_gb_billing_info_load_failed
    }
    if (fresh.userPlan == null || fresh.storeRenewalProviders == null) {
        return@withLock R.string.msg_gb_billing_info_load_failed
    }
    // ⚠ **plan 은 순번을 잡은 답만 쓴다**(Codex #803). 먼저 보낸 `/auth/me` 가 늦게 도착해도 이 답을
    // 덮지 못하게 순번을 앞당기고, 반대로 더 새 계정 답이 이미 plan 을 차지했으면 이 답의 plan 은
    // 버리고 구독만 쓴다(방금 산 기능이 옛 plan 으로 닫히지 않게). plan 은 `user_plan` 이 있을 때만
    // 쓰이므로(`AccessSnapshot.withBillingResponse`) 그것만 비운다.
    val planClaimed = accountRequestLedger.claimPlanAnswer(planRequest)
    val toSave = if (planClaimed) fresh else fresh.copy(userPlan = null)
    // 구독과 plan 을 한 번에 저장해야 시트 취소·프로세스 종료 뒤에도 같은 판정이 남는다.
    if (saveSubscriptionSnapshot(ticket, toSave) != EntitlementWrite.Applied) {
        return@withLock R.string.msg_gb_billing_info_load_failed
    }
    if (planClaimed) accountRequestLedger.recordPlanApplied(planRequest)
    subscriptionResponse = fresh
    if (otherStoreOwnsRenewal(fresh)) R.string.msg_cross_store_renewal_active else null
}

/**
 * Google Play 구독 결제를 시작한다. 결제 시트 결과(성공/보류/취소)는
 * [MainViewModel.playBilling] 의 리스너로 비동기 전달되어 [confirmGooglePurchase] 로 이어진다.
 */
internal fun MainViewModel.startPlayPurchase(activity: android.app.Activity, productId: String) {
    val ticket = accessTicket()
    val session = sessionOrMessage(R.string.msg_gb_login_required_purchase_plan) ?: return
    if (billingBusy || ticket == null || ticket.userId != session.user.id) return
    purchaseStartedThisRun = true
    viewModelScope.launch {
        billingBusy = true
        // ⚠ **Play 를 열기 전에 서버에 묻는다**(코덱스 #730 4차). 다른 스토어가 아직 갱신을
        //   쥐고 있으면 서버가 확정을 `CROSS_STORE_RENEWAL_ACTIVE` 로 거절하는데, 그건
        //   **이미 청구된 뒤**다 — 게다가 거절이면 ack 도 하지 않으므로 사용자는 Play 의
        //   3일 자동 환불을 기다려야 한다. 청구가 일어나기 전에 막는 편이 낫다.
        //   iOS 도 StoreKit 을 부르기 직전에 같은 것을 본다(`BillingPanel.confirmAndPurchase`).
        //
        //   ⚠ **못 물어보면 진행하지 않는다** — 캐시로 넘어가면 이 단계를 둔 이유가 사라진다.
        //   사용자는 다시 시도하면 되고, 잃는 것은 한 번의 탭이다.
        val blocked = try {
            crossStoreRenewalBlocked(session, ticket)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            billingBusy = false
            throw cancelled
        }
        if (blocked != null) {
            // 다른 스토어가 갱신을 쥐고 있으면 **알럿**으로 말한다 — 카드의 시작 버튼을 누르는 순간 보는 것과 같은 알럿이다
            // (2026-11-22 두 앱 통일 — iOS `BillingPanel.confirmAndPurchase` 의 `purchaseBlock`). 확인하지 못한 것은 예전처럼 한 줄이다.
            if (blocked == R.string.msg_cross_store_renewal_active) {
                billingCrossStoreBlockOpen = true
            } else {
                message = str(blocked)
            }
            billingBusy = false
            return@launch
        }
        // ⚠ **기다리는 사이 화면이 재생성됐으면 열지 않는다**(코덱스 #734 8차). 이 코루틴은
        //   뷰모델 것이라 살아남지만 `activity` 는 **위에서 잡은 옛 인스턴스**다 — 회전 등으로
        //   그게 파괴됐는데 그대로 `launchBillingFlow` 에 넘기면 **결제 시트가 안 뜨는데
        //   실패도 아닌** 상태가 된다(사용자는 눌렀는데 아무 일도 안 일어난 것으로 본다).
        //   다시 누르면 새 Activity 로 정상 진행된다.
        if (activity.isDestroyed || activity.isFinishing) {
            billingBusy = false
            return@launch
        }
        // ⚠ **여는 순간에도 계정을 한 번 더 본다**(코덱스 #734 9차). 위 조회가 중단점이라,
        //   그 사이 바뀌었으면 **A 의 식별자로 B 의 결제를 여는** 것이 된다.
        if (!responseStillBelongsToRequester(ticket.userId, ticket.epoch)) {
            billingBusy = false
            return@launch
        }
        runCatching {
            // userId(=서버 users.id)는 구매-계정 바인딩용. 비어 있으면(비정상 세션) 바인딩만 생략.
            playBilling.launchPurchase(activity, productId, userId = session.user.id) {
                responseStillBelongsToRequester(ticket.userId, ticket.epoch)
            }
        }.onSuccess { launched ->
            if (!launched) {
                message = str(R.string.msg_gb_google_play_start_failed)
                billingBusy = false
            }
            // launched=true 면 busy 해제는 결제 결과 콜백(onPurchaseReady/Pending/Failed)에서 처리.
        }.onFailure { error ->
            AlarmTalkLog.reportError("Failed to launch Play purchase productId=$productId", error)
            message = str(R.string.msg_gb_google_play_start_failed)
            billingBusy = false
        }
    }
}

/**
 * Play 구매 토큰을 백엔드(/billing/google/confirm)로 보내 검증·acknowledge·구독 반영을 요청한다.
 * 성공 시 기존 구독 로드 경로를 재사용해 구독 상태를 새로고침한다.
 */
/**
 * 이 확인이 **어디서 왔는가**. 셋이 각각 다른 것을 낸다(2026-09-01 리뷰).
 *
 * | | 결과 메시지 | `billingBusy` |
 * | --- | --- | --- |
 * | [UserPurchase] | O | 이 함수가 소유 |
 * | [UserRestore] | O | **호출부가 소유** |
 * | [AutoReconcile] | X | 건드리지 않음 |
 *
 * ⚠ **셋을 하나로 합치지 말 것.** 전부 UI 를 내면 앱 시작·탭 진입마다 도는 정합화가
 * "이용권이 적용됐어요" 를 띄운다. 반대로 전부 조용하게 만들면 **사용자가 누른 복원의
 * 결과를 말해 줄 사람이 없어진다** — 스토어에 구매가
 * 있어도 다른 계정 것이라 서버가 거절하면, 사용자는 "확인하고 있어요…" 만 보고 아무 일도
 * 안 일어난 줄 알고 다시 결제하려 든다.
 */
internal enum class PurchaseConfirmOrigin { UserPurchase, UserRestore, AutoReconcile }

/**
 * 확인이 성공한 뒤의 `/auth/me` 갱신이 **토큰을 굴리는가**(`refreshAppSession(rollToken = …)`).
 *
 * ⚠ **자동 정합화([PurchaseConfirmOrigin.AutoReconcile])는 굴리지 않는다**(효율 감사 H4).
 * 정합화는 사용자가 누른 것이 아니라 앱 시작·알람 탭 진입마다 도는 `refreshBilling` →
 * `refreshStoreEntitlement` → `restorePurchases` 에서 온다. 그 끝에서 토큰을 굴리면 토큰을
 * 키로 쓰던 탭 효과가 다시 돌아 `refreshBilling` 을 또 부르고 — Play 로 결제한 사용자가 홈에
 * 있는 동안 3~5초마다 요청 15건 이상과 서버의 Google API 호출이 되풀이됐다. 탭 효과의 키는
 * 이제 토큰이 아니지만(`SessionEffectKey`), 이 자리에서 굴릴 이유도 없다 — plan 반영은
 * 굴리든 말든 같은 `/auth/me` 응답으로 된다.
 * 사용자가 누른 구매·복원은 그대로 굴린다(예전 동작).
 */
internal fun purchaseConfirmRollsToken(origin: PurchaseConfirmOrigin): Boolean =
    origin != PurchaseConfirmOrigin.AutoReconcile

/**
 * 결제 확정에 `allow_account_move` 를 싣는가 — **사용자가 누른 '구매 복원' 만**이다(`docs/spec/session-and-auth.md`
 * 「구매 복원 — 결제가 계정을 데려온다」). 구매는 이 계정의 결제라 옮길 일이 없고, 앱 시작의 자동 대조([PurchaseConfirmOrigin.AutoReconcile])
 * 가 싣으면 모르는 사이 계정이 바뀐다.
 */
internal fun purchaseConfirmAllowsAccountMove(origin: PurchaseConfirmOrigin): Boolean =
    origin == PurchaseConfirmOrigin.UserRestore

internal fun MainViewModel.confirmGooglePurchase(
    purchaseToken: String,
    productId: String,
    origin: PurchaseConfirmOrigin = PurchaseConfirmOrigin.UserPurchase,
    /**
     * 이 확인을 **시작한** 계정. 스토어 조회에 중단점이 있는 복원 경로가 넘긴다 —
     * 여기서 `authSession` 을 읽으면 이미 전환된 계정이 잡힌다(2026-09-01 리뷰).
     * null 이면 지금 계정을 쓴다(구매 콜백은 동기라 그때가 곧 시작 시점이다).
     */
    startedByUserId: String? = null,
) {
    val showsResult = origin != PurchaseConfirmOrigin.AutoReconcile
    val ownsBusy = origin == PurchaseConfirmOrigin.UserPurchase
    val authorization = bearerOrMessage(str(R.string.msg_gb_login_required_apply_plan)) ?: run {
        if (ownsBusy) billingBusy = false
        return
    }
    // ⚠ **시작한 계정을 잡아 둔다**(2026-09-01 리뷰). 이 확인은 비동기라 그 사이 A→B 계정
    // 전환이 일어날 수 있는데, 아래 `refreshBillingAfterMutation` 은 **A 의 토큰으로 받아
    // 전역 state 에 발행**하고 `saveSubscriptionSnapshot` 은 **지금 계정 B** 로 키를 잡는다 —
    // A 의 구독이 B 화면과 B 의 접근 스냅샷에 박힌다.
    val ownerUserId = startedByUserId ?: authSession?.user?.id
    // 확인이 끝난 뒤의 재조회도 같은 표로 문을 지난다.
    val ownerTicket = accessTicket()?.takeIf { it.userId == ownerUserId }
    // ⚠ **바뀐 계정으로는 아예 보내지 않는다**(2026-09-01 리뷰). 시작 계정을 잡아 두는 것만
    // 으로는 부족하다 — 아래 `authorization` 은 **지금 계정의** 토큰이라, 그대로 보내면
    // A 의 구매가 B 의 인가로 서버에 제출된다(서버가 거절하고 A 의 정합화는 사라진다).
    // 응답을 버리는 게 아니라 **요청을 하지 않는 것**이 맞다.
    if (startedByUserId != null && authSession?.user?.id != startedByUserId) {
        android.util.Log.i("MainViewModel", "Skipping Play confirm: account changed before request")
        if (ownsBusy) billingBusy = false
        return
    }
    viewModelScope.launch {
        if (ownsBusy) billingBusy = true
        runCatching {
            api.confirmGooglePurchase(
                authorization,
                GooglePlayConfirmRequest(
                    purchaseToken = purchaseToken,
                    productId = productId,
                    packageName = getApplication<Application>().packageName,
                    allowAccountMove = purchaseConfirmAllowsAccountMove(origin).takeIf { it },
                ),
            )
        }.onSuccess { response ->
            // 응답이 늦게 온 사이 계정이 바뀌었으면 **아무것도 발행하지 않는다**(위 주석).
            if (authSession?.user?.id != ownerUserId) {
                android.util.Log.i("MainViewModel", "Dropping Play confirm result: account changed")
                return@onSuccess
            }
            // **구매 복원이 결제한 계정을 데려왔다** — 세션을 그 계정으로 갈아 끼우고 화면을 다시 불러온다(알람은 이 기기에 남는다).
            // 이용권 재조회는 새 세션의 효과(계정 + 세대 키)가 다시 돈다 — 옛 토큰으로 받은 결과를 발행하지 않게 여기서 끝낸다.
            val movedToken = response.token
            val movedUser = response.user
            if (response.accountMoved && movedToken != null && movedUser != null) {
                applyMovedAccountSession(movedToken, movedUser)
                message = str(R.string.msg_gb_restore_account_moved)
                return@onSuccess
            }
            recordStorePurchaseVerified(
                origin = origin,
                productId = productId,
                outcome = if (response.success) {
                    com.alarmtalk.app.data.UsageEventProps.OUTCOME_SUCCESS
                } else {
                    com.alarmtalk.app.data.UsageEventProps.OUTCOME_FAILURE
                },
                errorCode = null,
            )
            if (response.success) {
                if (showsResult) {
                    message = str(R.string.msg_gb_plan_applied)
                }
                refreshBillingAfterMutation(authorization, "google play confirm", ownerTicket)
                refreshAppSession(rollToken = purchaseConfirmRollsToken(origin))
            } else if (showsResult) {
                // 결제는 스토어가 받았다 — 서버가 아직 확인하지 못한 것이다. 다시 붙일 길(복원)을 말한다(iOS 와 같은 문장).
                message = str(R.string.msg_gb_payment_confirm_failed_retry)
            }
        }.onFailure { error ->
            AlarmTalkLog.reportError("Failed to confirm Play purchase productId=$productId", error)
            if (error !is kotlinx.coroutines.CancellationException && authSession?.user?.id == ownerUserId) {
                recordStorePurchaseVerified(
                    origin = origin,
                    productId = productId,
                    outcome = com.alarmtalk.app.data.UsageEventProps.OUTCOME_FAILURE,
                    errorCode = com.alarmtalk.app.data.UsageEventProps.code(apiErrorCode(error)) ?: "unexpected",
                )
            }
            if (showsResult && authSession?.user?.id == ownerUserId) {
                // 문구가 정해진 코드가 아니면(네트워크·5xx) 결제는 됐는데 확인만 못 한 것이다 — 복원으로 다시 붙이라고 말한다
                // (2026-11-22 두 앱 통일 — iOS `SubscriptionManager` 의 같은 갈래).
                message = billingFailureMessage(
                    getApplication<android.app.Application>(),
                    apiErrorCode(error),
                    userFacingError(error, str(R.string.msg_gb_payment_confirm_failed_retry)),
                )
            }
        }
        if (ownsBusy) billingBusy = false
    }
}

/**
 * 스토어 구매를 서버가 확인했다(`store_purchase_verified`, `docs/spec/usage-events.md` §7.1). 사용자가 누른 구매·복원만
 * 적는다 — 앱 시작마다 도는 자동 정합화([PurchaseConfirmOrigin.AutoReconcile])는 구매가 아니다. 조건(`store_offer`)은 이번에
 * 연 결제 시트의 오퍼로 가르고, 복원은 모른다(`unknown`) — 지어내지 않는다.
 */
private fun MainViewModel.recordStorePurchaseVerified(
    origin: PurchaseConfirmOrigin,
    productId: String,
    outcome: String,
    errorCode: String?,
) {
    if (origin == PurchaseConfirmOrigin.AutoReconcile) return
    val offer = playBilling.lastLaunchedOffer?.takeIf { origin == PurchaseConfirmOrigin.UserPurchase && it.first == productId }?.second
        ?: com.alarmtalk.app.data.UsageEventProps.OFFER_UNKNOWN
    com.alarmtalk.app.data.UsageSignals.record(
        getApplication(),
        com.alarmtalk.app.data.UsageEvents.STORE_PURCHASE_VERIFIED,
        props = com.alarmtalk.app.data.UsageEventProps(
            outcome = outcome,
            productId = productId,
            storeOffer = offer,
            errorCode = errorCode,
            surface = if (origin == PurchaseConfirmOrigin.UserRestore) "restore" else "purchase",
        ),
    )
}

// 서버가 Play 구독을 직접 해지하지 못해 사용자를 Google Play 구독 관리로 보내야 하는 에러 코드(502). 서버·앱 상태
// 무변경 → 안내 다이얼로그만 띄운다(`PlayStoreManageDialog`).
private val PLAY_MANAGE_REQUIRED_CODES = setOf(
    "PLAY_CANCEL_FAILED",
    "PLAY_REVOKE_FAILED",
)

internal fun MainViewModel.cancelSubscription(atPeriodEnd: Boolean) {
    val authorization = bearerOrMessage(str(R.string.msg_login_required_to_use)) ?: return
    val mode = if (atPeriodEnd) "at_period_end" else "immediate"
    val ownerUserId = authSession?.user?.id
    val ownerTicket = accessTicket()
    viewModelScope.launch {
        billingBusy = true
        runCatching {
            api.cancelSubscription(authorization, CancelSubscriptionRequest(mode = mode))
        }.onSuccess { _ ->
            // ⚠ **시작한 계정을 잡아 두고 발행 전에 본다**(2026-09-01 리뷰). 인자 자리에서
            // `authSession?.user?.id` 를 읽으면 **응답이 온 뒤** 평가돼 B 가 잡히고, 가드가
            // B==B 로 통과해 버린다 — A 의 결제 데이터가 B 화면에 뜨고 B 키로 저장된다.
            if (authSession?.user?.id != ownerUserId) {
                Log.i(TAG, "Dropping subscription cancellation result: account changed")
                return@onSuccess
            }
            // 정책 변경: 해지해도 만든 목소리는 삭제하지 않고 잠근다 — 다시 이용권을 등록하면
            // 그대로 다시 쓸 수 있다(보관 후 삭제 안내 문구 제거).
            message = if (atPeriodEnd) {
                str(R.string.msg_gb_subscription_cancel_at_period_end)
            } else {
                str(R.string.msg_gb_subscription_canceled_voice_locked)
            }
            refreshBillingAfterMutation(authorization, "subscription cancellation", ownerTicket)
            refreshAppSession()
        }.onFailure { error ->
            AlarmTalkLog.reportError("Failed to cancel subscription mode=$mode", error)
            // code 와 manage_url 은 같은 응답의 짝이라 apiError 로 함께 뽑는다.
            val apiFailure = apiError(error)
            if (apiFailure.code == "STORE_CANCEL_UNSUPPORTED") {
                // App Store 로 결제한 구독이다(409) — 서버도 이 기기도 끊을 수 없다. 아이폰에서 해지하라고 말한다
                // (`AppStoreCancelNoticeDialog`). ⚠ 예전에는 응답의 애플 관리 주소를 'Google Play 열기' 알럿에 실어 열었다
                // (2026-11-22 두 앱 통일에서 없앴다). 해지 버튼은 구독 응답의 `store_provider` 로 먼저 막는다 — 여기는 구버전
                // 서버·낡은 응답의 뒷문이다.
                billingAppStoreCancelNoticeOpen = true
            } else if (apiFailure.code in PLAY_MANAGE_REQUIRED_CODES) {
                // 서버·앱 상태 모두 무변경 — 스낵바 대신 Google Play 직접 관리 안내 다이얼로그.
                billingPlayManageUrl = apiFailure.manageUrl
                    ?: playSubscriptionManageUrl(subscriptionResponse?.plan?.key)
            } else {
                message = billingFailureMessage(getApplication<android.app.Application>(), apiFailure.code, userFacingError(error, str(R.string.msg_gb_subscription_cancel_failed)))
            }
        }
        billingBusy = false
    }
}

// 정책 변경: 무료 전환 시 유료 목소리/알람 데이터를 삭제하지 않고, 기존 유료 목소리 알람을
// **기본 목소리 알람으로** '잠근다'(원래 모드는 preLockPlayMode, 원래 목소리는 preLockVoiceJson 에
// 보관 — 2026-09-29 부터. 그전에는 '알람' 모드로 내렸고 리허설에서 무음으로 울렸다). 다시 유료가
// 되면 그대로 복원한다. 규칙: docs/spec/billing-lifecycle.md 「목소리를 못 쓰게 되면」.
// 새 목소리 알람 생성·TTS 합성은 유료 게이트가 이미 막는다.
internal fun MainViewModel.applyFreePlanVoiceLock() {
    // 이 강등을 확정한 계정을 코루틴 **밖에서** 잡아 함께 넘긴다 — 그 사이 계정이 바뀌면
    // 저장소가 그만둔다(Codex #665 P1). 안에서 읽으면 넘기는 값이 '확정한 계정' 이 아니라
    // '지금 계정' 이 되어 가드의 전제가 깨진다.
    val lockOwner = authSession?.user?.id
    viewModelScope.launch {
        runCatching {
            repository.lockPaidAlarmTalks(expectedOwnerUserId = lockOwner)
        }.onSuccess { locked ->
            if (locked > 0) {
                // ⚠ **토스트로 알리지 않는다**(2026-08-11 변경). 강등은 알람이 조용히 바뀌는
                // 큰 사건인데 토스트는 놓치기 쉽고, 이 자리는 화면이 없을 수도 있다.
                // 대기표에 적어 두고 앱이 보여줄 수 있을 때 모달로 띄운다.
                DowngradeNoticeStore(getApplication())
                    .record(lockOwner, DowngradeNoticeStore.Cause.FREE_PLAN, locked)
            }
        }.onFailure { error ->
            AlarmTalkLog.reportError("Failed to lock paid voice alarms on free plan", error)
        }
    }
}

/** 다시 유료가 되면 무료 동안 사운드온리로 잠갔던 목소리 알람을 원래 모드로 복원한다. */
internal fun MainViewModel.restorePaidVoiceAlarmsIfLocked() {
    // ⚠ **유료로 돌아오면 무료 강등 안내만 비운다**(iOS `applyFreePlanVoiceLockIfNeeded` 와
    // 같은 이유). ① 확인 안 한 무료 강등 안내가 남아 있으면 이미 유료가 된 사람에게
    // "무료로 바뀌었어요" 를 띄우게 된다. ② 비워 둬야 다음에 다시 무료가 됐을 때 깨끗이
    // 다시 뜬다.
    // ⚠ **원인을 가려서 지운다**(Codex #703 P2). 예전에는 통째로 비워서, 다른 기기가 적어 둔
    // `VOICE_REPLACED`(이용권으로 복원되지 않는 안내)까지 사용자가 보기도 전에 사라졌다.
    // ⚠ **자격을 확인한 계정을 잡아 둔다**(2026-09-01 리뷰). 코루틴이 돌기 전이나
    // `restoreMutex` 를 기다리는 사이 계정이 바뀌면, A 의 판정으로 B 의 잠긴 알람을
    // 목소리로 되살린다 — B 는 새 세션이라 무료 잠금이 아직 안 돌았을 수 있다.
    val ownerUserId = authSession?.user?.id
    DowngradeNoticeStore(getApplication())
        .clear(ownerUserId, DowngradeNoticeStore.Cause.FREE_PLAN)
    viewModelScope.launch {
        runCatching {
            repository.unlockPaidAlarmTalks(expectedOwnerUserId = ownerUserId)
        }.onFailure { error ->
            AlarmTalkLog.reportError("Failed to restore locked paid voice alarms", error)
        }
    }
}
