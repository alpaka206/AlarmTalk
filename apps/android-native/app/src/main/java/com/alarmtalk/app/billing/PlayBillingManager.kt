package com.alarmtalk.app.billing

import android.app.Activity
import android.content.Context
import android.util.Log
import com.alarmtalk.app.R
import com.alarmtalk.app.core.AlarmTalkLog.TAG
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import com.android.billingclient.api.queryProductDetails
import com.android.billingclient.api.queryPurchasesAsync
import com.alarmtalk.app.core.sha256Hex
import kotlin.coroutines.resume
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout

/** Play Console 에 등록된 구독 상품 ID 모음 (월간만 판매). */
object PlayBillingProducts {
    const val PERSONAL_MONTHLY = "personal_monthly"

    // ⚠ **앱이 파는 것은 개인 월간 구독 하나뿐이다.** 서버도 다른 상품 ID 를 `UNKNOWN_PRODUCT`(400)로
    // 거절한다 — acknowledge 가 없으니 Play 가 자동 환불한다. 선물 상품(1회성 인앱)은 App Store 지침 3.1.1
    // 반려로 없앴다 — 되살리지 말 것. 할인·무료 이용은 스토어 오퍼 코드(App Store 오퍼 코드 · Play 프로모션
    // 코드)로 준다 — 우리 코드 체계를 다시 만들지 말 것.
    val all: List<String> = listOf(PERSONAL_MONTHLY)

    /** 이용권 plan key("personal") → Play 상품 ID. */
    fun productIdFor(planKey: String): String? = when (planKey) {
        "personal" -> PERSONAL_MONTHLY
        else -> null
    }

    /** 위의 역 — Play 상품 ID → plan key. 스토어가 준 구매를 등급으로 옮길 때 쓴다. */
    fun planKeyFor(productId: String): String? = when (productId) {
        PERSONAL_MONTHLY -> "personal"
        else -> null
    }
}

/**
 * 구매에 든 상품 ID — billing 9.2 가 폐기 예고한 `Purchase.products` 를 **여기서만** 부른다.
 *
 * ⚠ 9.2 의 대체(`Purchase.productsList` → `Purchase.Product.productId`)로 옮기지 않은 이유: 폐기 예고된 쪽은 8.x 와
 * **같은 칸**(구매 JSON 의 `productIds`)을 그대로 읽는다. 새 쪽은 Play 가 새로 싣는 `products` 배열을 먼저 보고 없을 때만
 * 옛 칸으로 물러난다 — 실결제로 확인하지 못한 채 읽는 칸을 바꾸지 않는다(2026-12-31 billing 9 로 올리며). 옮길 때는 실기기
 * 결제 하나로 두 값이 같은지 본 뒤 이 함수 하나만 바꾼다. 회귀 `PlayPurchaseFieldsTest`.
 */
@Suppress("DEPRECATION")
internal val Purchase.productIds: List<String>
    get() = products

/**
 * 자동 갱신 중인가 — billing 9.2 가 폐기 예고한 `Purchase.isAutoRenewing` 을 **여기서만** 부른다. 9.2 부터 이 값은 첫 상품의
 * `Purchase.Product.isAutoRenewing` 을 먼저 보고, 그게 없으면(옛 구매 JSON) 예전처럼 구매의 `autoRenewing` 칸을 읽는다
 * (AAR 바이트코드로 확인). 상품 하나짜리 구독이라 두 칸은 같은 값이어야 한다.
 */
@Suppress("DEPRECATION")
internal val Purchase.renewsAutomatically: Boolean
    get() = isAutoRenewing

/**
 * Google Play Billing 연동 매니저.
 *
 * - BillingClient 연결/재연결, 구독 상품 조회, 결제 플로우 실행을 담당한다.
 * - 구매 완료(PURCHASED) 콜백을 받으면 [Listener.onPurchaseReady] 로 넘긴다.
 *   서버가 Play Developer API 로 검증·acknowledge 하므로 클라이언트는
 *   acknowledgePurchase 를 직접 호출하지 않는다.
 * - 앱 시작 시 [resendUnconfirmedPurchases] 로 아직 서버 검증(acknowledge)이
 *   끝나지 않은 구매를 다시 흘려보내 유실을 막는다.
 */
class PlayBillingManager(
    context: Context,
    private val listener: Listener,
) : PurchasesUpdatedListener {

    interface Listener {
        /** PURCHASED 상태 구매 도착. 백엔드 검증(/billing/google/confirm)은 호출자 책임. */
        fun onPurchaseReady(purchaseToken: String, productId: String)

        /**
         * **사용자가 방금 산 것이 아닌** 기존 구매의 정합화(restore). 검증 경로는 같지만
         * 성공 UI 를 내지 않는다.
         *
         * [userInitiated] 가 참이면 **사용자가 '이전 구매 복원' 을 눌러서** 온 것이다 —
         * 결과(성공/실패)를 반드시 화면에 말해야 한다. 거짓이면 앱 시작·탭 진입마다 도는
         * 자동 정합화라 아무 말도 하지 않는다.
         *
         * ⚠ **[onPurchaseReady] 로 합치지 말 것**(2026-09-01 리뷰). 그 핸들러는
         * "이용권이 적용됐어요" 를 띄운다. 정합화는 앱 시작·탭 진입마다 도는데 그걸 그대로
         * 태우면, 이미 이용권을 쓰는 사람에게 **앱을 켤 때마다** 그 안내가 뜬다.
         */
        fun onPurchaseRestored(
            purchaseToken: String,
            productId: String,
            userInitiated: Boolean,
            /** 복원을 **시작한** 계정. 조회 중 전환됐을 수 있어 호출부가 잡아 넘긴다. */
            ownerUserId: String?,
        )

        /** 결제 수단 승인 대기 등 보류(PENDING) 상태 구매. 승인되면 다시 onPurchaseReady 로 들어온다. */
        fun onPurchasePending(productId: String)

        /** 결제 실패/취소. [userMessage] 가 null 이면 사용자 취소(별도 안내 불필요). */
        fun onPurchaseFailed(userMessage: String?)
    }

    private val appContext: Context = context.applicationContext

    private val billingClient: BillingClient = BillingClient.newBuilder(context.applicationContext)
        .setListener(this)
        // ⚠ **`enableOneTimeProducts()` 는 선물(1회성 상품)의 잔재가 아니다 — 지우지 말 것.**
        // 1회성 상품을 하나도 팔지 않아도 billing 8.0.0~9.2.1 의 `PendingPurchasesParams.Builder.build()` 가
        // 이게 없으면 `IllegalArgumentException`("Pending purchases for one-time products must be
        // supported.")을 던진다 — 결제 매니저를 만드는 순간 앱이 죽는다.
        .enablePendingPurchases(
            PendingPurchasesParams.newBuilder().enableOneTimeProducts().build(),
        )
        .build()

    private val connectionMutex = Mutex()

    /** ITEM_ALREADY_OWNED 복구처럼 콜백(비-suspend)에서 suspend 조회를 돌릴 때 쓰는 스코프. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** 앱 시작 시 미리 받아두는 상품 정보 — 구매 시트가 추가 네트워크 없이 바로 뜨게 한다. */
    private val productDetailsCache = mutableMapOf<String, ProductDetails>()

    /** 연결을 보장한다. 이미 연결돼 있으면 즉시 true. */
    private suspend fun ensureConnected(): Boolean = connectionMutex.withLock {
        if (billingClient.isReady) return true
        // 콜백이 전혀 오지 않는 극단 케이스에도 mutex 가 영구 점유되지 않도록 타임아웃으로 감싼다.
        try {
            withTimeout(CONNECT_TIMEOUT_MS) {
                suspendCancellableCoroutine { continuation ->
                    billingClient.startConnection(object : BillingClientStateListener {
                        override fun onBillingSetupFinished(billingResult: BillingResult) {
                            if (continuation.isActive) {
                                continuation.resume(billingResult.responseCode == BillingClient.BillingResponseCode.OK)
                            }
                        }

                        override fun onBillingServiceDisconnected() {
                            // 핸드셰이크 완료 전 서비스가 끊기면 continuation 을 재개해 mutex 를 풀어준다.
                            // (재개 안 됐을 때만; isActive 가드가 onBillingSetupFinished 후속 도착 시 이중 resume 을 막는다.)
                            // 다음 호출의 ensureConnected 에서 startConnection 을 재시도한다.
                            if (continuation.isActive) {
                                continuation.resume(false)
                            }
                            Log.w(TAG, "Play billing service disconnected")
                        }
                    })
                }
            }
        } catch (e: TimeoutCancellationException) {
            Log.w(TAG, "Play billing connect timed out")
            false
        }
    }

    /** 구독 상품 정보를 조회한다. 연결 실패 시 빈 목록. */
    suspend fun queryProductDetails(
        productIds: List<String> = PlayBillingProducts.all,
    ): List<ProductDetails> {
        if (!ensureConnected()) return emptyList()
        val params = QueryProductDetailsParams.newBuilder()
            .setProductList(
                productIds.map { productId ->
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(productId)
                        .setProductType(BillingClient.ProductType.SUBS)
                        .build()
                },
            )
            .build()
        val result = billingClient.queryProductDetails(params)
        if (result.billingResult.responseCode != BillingClient.BillingResponseCode.OK) {
            Log.w(
                TAG,
                "queryProductDetails failed code=${result.billingResult.responseCode} message=${result.billingResult.debugMessage}",
            )
            return emptyList()
        }
        return result.productDetailsList.orEmpty().also { list ->
            list.forEach { productDetailsCache[it.productId] = it }
        }
    }

    /** 앱 시작 시 호출: 연결 + 전체 구독 상품 정보를 캐시에 적재한다. 실패해도 무해. */
    suspend fun preloadProducts() {
        queryProductDetails()
    }

    /**
     * planKey 의 Play 실제 표시가격(ProductDetails.formattedPrice). 결제 국가/통화가 반영된
     * 권위 가격이다. 미로딩/미조회면 null → UI 는 문자열 리소스로 폴백한다.
     * (하드코딩 가격은 청구 통화·금액과 어긋나 Play 정책 위반 소지 → 실가격 표기 필수)
     *
     * 표시가는 '기본 구독가' = 무한 반복(INFINITE_RECURRING) 페이즈의 가격이다. 첫 페이즈를 쓰면
     * Play Console 에 무료체험/인트로 오퍼를 추가하는 순간 표시가가 '₩0/인트로가'로 깨진다 —
     * 어떤 오퍼든 페이즈 목록의 마지막은 기본 구독가로 끝나므로 무한 반복 페이즈(폴백: 마지막)를 쓴다.
     */
    fun formattedPriceForPlan(planKey: String): String? {
        val productId = PlayBillingProducts.productIdFor(planKey) ?: return null
        val phases = productDetailsCache[productId]
            ?.subscriptionOfferDetails?.firstOrNull()
            ?.pricingPhases?.pricingPhaseList
            ?: return null
        val basePhase = phases.lastOrNull {
            it.recurrenceMode == ProductDetails.RecurrenceMode.INFINITE_RECURRING
        } ?: phases.lastOrNull()
        return basePhase?.formattedPrice
    }

    /**
     * 이 사용자가 지금 받을 수 있는 **무료 체험 기간**(ISO 8601 `P1M` 등) — 첫 페이즈가 0원인 오퍼가 있을 때만. 없으면 null.
     *
     * Play 는 자격 있는 오퍼만 돌려준다(체험 오퍼 `free-trial-1m` 의 대상은 '이 구독을 산 적 없는 사용자'). 그래서 이 값이
     * 있다 = 결제하면 체험으로 시작한다([launchPurchase] 가 첫 페이즈가 가장 싼 오퍼를 고른다). 화면은 이 값으로 체험
     * 조건(기간·이후 가격·자동 결제·해지)을 보여 준다(`docs/spec/plan-gates.md` 「신규 1개월 무료 — 스토어 무료 체험」).
     */
    fun freeTrialPeriodForPlan(planKey: String): String? {
        val productId = PlayBillingProducts.productIdFor(planKey) ?: return null
        return productDetailsCache[productId]
            ?.subscriptionOfferDetails
            ?.firstNotNullOfOrNull { offer ->
                offer.pricingPhases.pricingPhaseList.firstOrNull()
                    ?.takeIf { it.priceAmountMicros == 0L && it.billingPeriod.isNotBlank() }
                    ?.billingPeriod
            }
    }

    // ⚠ **1회성(INAPP) 결제 시트(`launchOneTimePurchase`)는 선물과 함께 2026-10-14 에 지웠다 —
    // 되살리지 말 것.** 그 시트가 팔던 것은 선물 상품 하나였고, 선물은 App Store 지침 3.1.1 두 번째
    // 반려로 없앴다(위 `PlayBillingProducts`). 할인·무료 이용은 스토어 오퍼 코드로 준다.

    /**
     * 결제 시트를 띄운다. 결과(성공/보류/취소)는 [PurchasesUpdatedListener] 로 비동기 전달된다.
     *
     * @param userId 로그인 세션 사용자 id(서버 users.id 와 동일한 값). 구매를 앱 계정에
     *   바인딩하기 위해 SHA-256 hex 로 obfuscatedAccountId 에 실린다. null/공백이면 생략
     *   (레거시 허용 — 서버도 부재 시 허용).
     * @return 결제 플로우 실행에 성공했으면 true. false 면 시트 자체가 뜨지 않은 것.
     */
    /** 마지막으로 연 결제 시트의 (상품, 스토어 조건). 사용 기록 전용 — 결제 판정에 쓰지 않는다. */
    @Volatile
    var lastLaunchedOffer: Pair<String, String>? = null
        private set

    suspend fun launchPurchase(
        activity: Activity,
        productId: String,
        userId: String? = null,
        mayLaunch: () -> Boolean = { true },
    ): Boolean {
        val productDetails = productDetailsCache[productId]
            ?: queryProductDetails(listOf(productId)).firstOrNull()
            ?: run {
                Log.w(TAG, "Play product not found productId=$productId")
                return false
            }
        // Play 는 이 사용자가 '자격 있는' 오퍼만 돌려준다. 여러 개면(기본가 + 무료체험/인트로 오퍼)
        // 첫 페이즈 가격이 가장 싼 오퍼를 고른다 — 체험이 있으면 체험으로 시작하는 게 사용자에게 유리.
        // firstOrNull 은 임의 선택이라 체험이 있어도 기본가부터 청구될 수 있다.
        val chosenOffer = productDetails.subscriptionOfferDetails
            ?.minByOrNull { offer ->
                offer.pricingPhases.pricingPhaseList.firstOrNull()?.priceAmountMicros ?: Long.MAX_VALUE
            }
        val offerToken = chosenOffer?.offerToken ?: run {
            Log.w(TAG, "Play subscription offer not found productId=$productId")
            return false
        }
        // 사용 기록(`store_purchase_verified` 의 `store_offer`)용 — 이 시트가 **어떤 조건으로 열렸는가**. Play 는 구매 결과에
        // 체험 여부를 싣지 않으므로 고른 오퍼의 첫 페이즈로 가른다(0원 = 무료 체험, 뒤 페이즈보다 싸면 첫 구독 할인).
        lastLaunchedOffer = productId to chosenOffer.pricingPhases.pricingPhaseList.let { phases ->
            val first = phases.firstOrNull()?.priceAmountMicros
            val last = phases.lastOrNull()?.priceAmountMicros
            when {
                first == null -> com.alarmtalk.app.data.UsageEventProps.OFFER_UNKNOWN
                first == 0L -> com.alarmtalk.app.data.UsageEventProps.OFFER_FREE_TRIAL
                last != null && first < last -> com.alarmtalk.app.data.UsageEventProps.OFFER_INTRO
                else -> com.alarmtalk.app.data.UsageEventProps.OFFER_NONE
            }
        }
        val flowParamsBuilder = BillingFlowParams.newBuilder()
            .setProductDetailsParamsList(
                listOf(
                    BillingFlowParams.ProductDetailsParams.newBuilder()
                        .setProductDetails(productDetails)
                        .setOfferToken(offerToken)
                        .build(),
                ),
            )
        // 구매-계정 바인딩(서버와 공유하는 계약: SHA-256 hex 소문자 64자, 입력은 로그인 사용자 id).
        // 서버가 confirm/RTDN 검증 시 어느 계정의 구매인지 대조할 수 있게 한다.
        val accountHash = userId?.takeIf { it.isNotBlank() }?.let { sha256Hex(it) }
        if (accountHash != null) {
            flowParamsBuilder.setObfuscatedAccountId(accountHash)
        }
        // 상품 조회도 중단점이다. 실제 SDK 호출 직전에 세션과 화면을 확인한다.
        kotlinx.coroutines.currentCoroutineContext().ensureActive()
        if (activity.isDestroyed || activity.isFinishing || !mayLaunch()) return false
        val result = billingClient.launchBillingFlow(activity, flowParamsBuilder.build())
        if (result.responseCode != BillingClient.BillingResponseCode.OK) {
            Log.w(TAG, "launchBillingFlow failed code=${result.responseCode} message=${result.debugMessage}")
            return false
        }
        return true
    }

    /** 스토어가 아는 구독 구매 목록. 답이 OK 가 아니면 [label] 로 남기고 null — 호출부가 저마다의 '모른다' 로 끝낸다. */
    private suspend fun querySubscriptionPurchases(label: String = "queryPurchasesAsync"): List<Purchase>? {
        val result = billingClient.queryPurchasesAsync(
            QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.SUBS)
                .build(),
        )
        if (result.billingResult.responseCode != BillingClient.BillingResponseCode.OK) {
            Log.w(TAG, "$label failed code=${result.billingResult.responseCode}")
            return null
        }
        return result.purchasesList
    }

    /**
     * **이 계정의 살아 있는 구독 구매** — 스토어가 답하는 권위 신호.
     *
     * iOS `Transaction.currentEntitlements` 의 Play 대응물이다. 예전에는 이 조회가 등급 판정에
     * 쓰이지 못해 앱이 보는 구독 상태가 100% 서버 응답이었고, 스토어가 자동갱신했는데
     * 서버 반영이 늦으면 **돈을 내는 사용자가 잠겼다**(2026-08-31).
     *
     * ⚠ **계정 대조를 반드시 함께 한다.** 같은 구글 계정에 **다른 AlarmTalk 계정**으로 결제된
     * 구독이 있을 수 있는데, 그걸 세면 공용 폰에서 남의 구독이 이 계정의 등급을 올린다.
     * 비로그인(accountHash == null)은 아예 못 묻는다(`null`).
     * 식별자가 없는 레거시 구매는 **세지도, 버리지도 않고** [ActiveSubscriptionQuery.unattributed]
     * 로 따로 준다 — 버리면 빈 목록이 되어 "스토어가 없다고 했다" 로 읽히기 때문이다.
     *
     * ⚠ **반환값 `null` 과 빈 리스트는 뜻이 다르다**(2026-08-31 리뷰).
     * `null` = **못 물어봤다**(연결 실패·응답 오류·비로그인), `emptyList` = **스토어가 없다고
     * 답했다**. 둘을 같게 다루면 오프라인 한 번에 결제 중인 사용자의 신호가 지워진다.
     */
    suspend fun queryActiveSubscriptions(accountHash: String?): ActiveSubscriptionQuery? {
        if (accountHash == null) return null
        if (!ensureConnected()) return null
        val purchases = querySubscriptionPurchases() ?: return null
        val purchased = purchases.filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }
        return ActiveSubscriptionQuery(
            mine = purchased.filter { it.accountIdentifiers?.obfuscatedAccountId == accountHash },
            unattributed = purchased.filter { it.accountIdentifiers?.obfuscatedAccountId == null },
        )
    }

    /**
     * 스토어가 답한 활성 구독 — **내 것**과 **임자를 알 수 없는 것**을 나눠 준다.
     *
     * ⚠ **둘을 합치지도, 뒤엣것을 버리지도 말 것**(2026-09-01 리뷰). `obfuscatedAccountId`
     * 를 붙이기 **전에** 산 구독에는 식별자가 없다. 그걸 그냥 걸러 내면 결과가 빈 목록,
     * 즉 "스토어가 없다고 했다" 가 되어 **확인 완료로 표시하고 캐시까지 지운다** — RTDN 을
     * 놓쳐 서버 기간이 만료돼 있으면 그 길로 되돌릴 수 없는 잠금이 걸린다. 반대로 내 것으로
     * 세면 같은 기기의 다른 계정이 남의 구독을 물려받는다.
     * 그래서 '모른다' 로 남기고 [Listener] 복원으로 서버에 붙여 판정을 서버에 맡긴다.
     */
    data class ActiveSubscriptionQuery(
        val mine: List<Purchase>,
        val unattributed: List<Purchase>,
    )

    /** 계정 식별자 해시 — 호출부가 같은 계약으로 만들 수 있게 연다(서버와 공유하는 SHA-256 hex). */
    fun accountHashFor(userId: String?): String? =
        userId?.takeIf { it.isNotBlank() }?.let { sha256Hex(it) }

    /**
     * 앱 시작 시 호출: 결제는 됐지만 아직 서버 검증(acknowledge)이 끝나지 않은 구매를
     * 다시 [Listener.onPurchaseReady] 로 흘려 재전송한다. (결제 직후 앱 종료/네트워크 실패 대비)
     *
     * @return 재전송한 미확인 구매 수. 0 이면 재전송할 대상이 없었던 것.
     */
    suspend fun resendUnconfirmedPurchases(): Int {
        if (!ensureConnected()) return 0
        // ⚠ **구독(SUBS)만 본다 — 1회성(INAPP) 조회를 되살리지 말 것**(2026-10-14). 1회성 상품은
        // 선물 하나뿐이었고, 선물은 App Store 지침 3.1.1 두 번째 반려로 없앴다(위 `PlayBillingProducts`).
        // 남은 선물 구매를 다시 보내면 서버가 `UNKNOWN_PRODUCT` 로 거절하는데, 이 재전송은 사용자
        // 구매 갈래(`onPurchaseReady`)를 타므로 **앱을 켤 때마다** 결제 확인 실패 문구와 오류 보고가
        // 쌓인다. 승인되지 않은 그 구매는 Play 가 3일 뒤 자동 환불한다.
        // (예전에는 선물 소비 재시도 때문에 INAPP 도 봤다 — 2026-08-18 Codex #697 P1.)
        val purchases = querySubscriptionPurchases() ?: return 0
        var resent = 0
        purchases
            .filter { it.purchaseState == Purchase.PurchaseState.PURCHASED && !it.isAcknowledged }
            .forEach { purchase ->
                val productId = purchase.productIds.firstOrNull() ?: return@forEach
                Log.i(TAG, "Resending unconfirmed Play purchase productId=$productId")
                listener.onPurchaseReady(purchase.purchaseToken, productId)
                resent++
            }
        return resent
    }

    /**
     * **이전 구매 복원** — 스토어에 남아 있는 활성 구독을 서버로 다시 보낸다.
     *
     * [resendUnconfirmedPurchases] 와 딱 하나 다르다: **acknowledge 여부를 보지 않는다.**
     * 그 함수는 '결제 직후 앱이 죽어 서버 검증을 못 한 건' 을 위한 것이라 미확인 건만
     * 고르는데, 복원이 필요한 상황은 대개 반대다 — 스토어에는 정상 구독(acknowledge 됨)이
     * 있는데 **우리 서버에 그 기록이 없는** 경우(계정 갈아타기·서버 쪽 유실·재설치 후 다른
     * 경로로 로그인)라, 미확인만 보내면 복원 버튼이 늘 "복원할 구매가 없어요" 를 낸다.
     *
     * 서버가 같은 토큰을 여러 번 받아도 안전하다(멱등) — 검증 후 같은 구독으로 수렴한다.
     *
     * @return 서버로 보낸 구매 수. 0 이면 스토어가 **활성 구독이 없다고 답했다.** null 이면 **스토어에 묻지 못했다**(연결·조회
     *   실패) — 둘을 같게 다루면 Play 가 잠깐 안 붙은 것뿐인데 사용자는 "복원할 구매가 없어요" 를 듣고 구독이 사라진 줄 안다
     *   (2026-11-22 두 앱 통일 — [queryActiveSubscriptions] 와 같은 구분이다).
     */
    suspend fun restorePurchases(userInitiated: Boolean = false, ownerUserId: String? = null): Int? {
        if (!ensureConnected()) return null
        val purchases = querySubscriptionPurchases("restorePurchases query") ?: return null
        var sent = 0
        purchases
            .filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }
            .forEach { purchase ->
                val productId = purchase.productIds.firstOrNull() ?: return@forEach
                Log.i(TAG, "Restoring Play purchase productId=$productId")
                listener.onPurchaseRestored(purchase.purchaseToken, productId, userInitiated, ownerUserId)
                sent++
            }
        return sent
    }

    override fun onPurchasesUpdated(billingResult: BillingResult, purchases: List<Purchase>?) {
        when (billingResult.responseCode) {
            BillingClient.BillingResponseCode.OK -> {
                purchases.orEmpty().forEach { purchase ->
                    val productId = purchase.productIds.firstOrNull() ?: return@forEach
                    when (purchase.purchaseState) {
                        Purchase.PurchaseState.PURCHASED ->
                            listener.onPurchaseReady(purchase.purchaseToken, productId)

                        Purchase.PurchaseState.PENDING ->
                            listener.onPurchasePending(productId)

                        else ->
                            Log.w(TAG, "Ignoring purchase state=${purchase.purchaseState} productId=$productId")
                    }
                }
            }

            BillingClient.BillingResponseCode.USER_CANCELED ->
                listener.onPurchaseFailed(null)

            BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED ->
                // confirm 실패로 미acknowledge 로 남은 구매가 있으면 재전송해 세션 내 복구를 시도하고,
                // 재전송할 대상이 없을 때만 기존 '이미 구독 중' 안내를 노출한다.
                scope.launch {
                    if (resendUnconfirmedPurchases() == 0) {
                        listener.onPurchaseFailed(appContext.getString(R.string.r3misc_billing_already_owned))
                    }
                }

            else -> {
                Log.w(
                    TAG,
                    "Play purchase failed code=${billingResult.responseCode} message=${billingResult.debugMessage}",
                )
                listener.onPurchaseFailed(appContext.getString(R.string.r3misc_billing_purchase_failed))
            }
        }
    }

    /** 더 이상 사용하지 않을 때 연결을 정리한다. */
    fun release() {
        scope.cancel()
        runCatching { billingClient.endConnection() }
    }

    companion object {
        /** startConnection 콜백이 전혀 오지 않는 극단 케이스 방어용 연결 타임아웃(ms). */
        private const val CONNECT_TIMEOUT_MS = 10_000L
    }
}
