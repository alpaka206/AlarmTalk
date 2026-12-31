import Foundation
import StoreKit

/// StoreKit2 기반 인앱 구독 관리자.
///
/// Apple App Store 심사 차단 항목 ("디지털 구독은 IAP 필수") 을 해소하기 위한
/// 단일 진입점. 다음을 책임진다.
///
///   - App Store 로부터 `Product`(개인 월간) fetch.
///   - 사용자 구매 트리거 + 결과 처리 (success/cancelled/pending/failure).
///   - 복원 (Restore Purchases) 흐름.
///   - `Transaction.updates` 비동기 시퀀스 listener — 애플 가족 공유, 환불, 자동 갱신
///     등 외부 트랜잭션이 들어와도 currentTier 가 안전하게 재계산되도록.
///   - 백엔드 entitlement 동기화 (`POST /api/billing/apple/confirm`).
///
/// 백엔드 라우트가 아직 배포되지 않았더라도 클라이언트는 graceful degradation
/// 한다 — Apple StoreKit 영수증이 권위(authoritative) 이고, 백엔드 sync 실패는
/// 화면에 띄우지 않고 다음 foreground 진입 시 자동 재시도된다(구매·복원은 돌려준 `ConfirmOutcome` 으로 말한다).
///
/// Race-safety:
///   - listener task 는 `Task.detached` 로 떠 있고 `for await` 안에서 매 트랜잭션을
///     검증 → 백엔드 sync → `transaction.finish()` 순으로 순차 처리한다. 동시에
///     `purchase()` 가 직접 호출돼도 `purchase()` 가 받은 트랜잭션은 자체적으로
///     finish 하므로 listener 가 같은 트랜잭션을 두 번 보더라도 idempotent.
///   - `currentEntitlements` 재읽기는 `refreshPurchasedProducts()` 안에서 항상
///     fresh set 을 구성한 뒤 atomic 하게 published 프로퍼티에 대입한다.
@MainActor
final class SubscriptionManager: ObservableObject {
    @Published private(set) var products: [Product] = []
    /// 지금 이 Apple ID 가 받을 수 있는 **무료 체험 기간** — 상품 id → 기간. 첫 구독 오퍼가 무료 체험이고
    /// `isEligibleForIntroOffer` 가 참일 때만 들어간다(애플은 그 구독 그룹을 처음 사는 사람에게만 준다). 결제 시트는
    /// 자격이 있으면 체험을 스스로 적용하므로, 이 값은 카드가 체험 조건(기간·이후 가격·자동 결제·해지)을 미리 말하는
    /// 데만 쓴다(`docs/spec/plan-gates.md` 「신규 1개월 무료 — 스토어 무료 체험」, 안드로이드 `freeTrialPeriodForPlan`).
    @Published private(set) var freeTrialPeriods: [String: Product.SubscriptionPeriod] = [:]
    @Published private(set) var currentTier: PlanTier = .free

    /// StoreKit 조회 세대. **나중에 시작한 조회가 이긴다**(2026-09-01 리뷰).
    ///
    /// ⚠ 전경 복귀 갱신과 `Transaction.updates` 갱신이 같은 계정에서 겹칠 수 있다.
    /// 계정 가드는 둘 다 통과시키므로, 그 사이 갱신·해지가 일어나면 **먼저 시작한 쪽이
    /// 늦게 끝나면서 새 `currentTier` 와 캐시를 옛 값으로 덮는다** — 예약 시점 게이트가
    /// 읽는 캐시라 되살아난 통행증이 그대로 알람에 적용된다.
    private var refreshGeneration = 0

    /// 지금 발행돼 있는 등급이 **누구 것인가**(2026-09-01 리뷰).
    ///
    /// ⚠ 계정 가드만으로는 부족하다. 유료 A 가 로그아웃하고 무료 B 가 들어오면 B 의 갱신은
    /// 가드를 통과하지만, `currentEntitlements` 순회가 끝날 때까지 `currentTier` 는 **A 의
    /// 유료 등급 그대로**다 — 그 창에서 목소리 관리 화면이 B 를 유료로 보고 보관된 프로필의
    /// 이름 수정·**삭제**를 열어 준다(삭제는 되돌릴 수 없다).
    private var entitlementOwner: UUID?
    @Published private(set) var hasLoadedEntitlements: Bool = false
    @Published private(set) var isPurchasing: Bool = false
    /// 이번 실행에서 결제(또는 복원)를 시작한 적이 있는가 — 배너 광고가 읽는다(`BannerAdGate`). 결제하고 서버 확인이 끝나기
    /// 전에는 등급이 아직 무료라, 그 틈에 목록으로 돌아오면 방금 결제한 사람에게 광고를 요청한다(Codex CLI 리뷰 6차).
    /// 취소했어도 이번 실행에는 배너를 내지 않는다. 다음 실행에서 다시 판정한다.
    @Published private(set) var purchaseStartedThisRun: Bool = false

    /// 결제를 시작조차 하지 못하는 상태. 지금은 한 갈래뿐이다 — 스토어에 실을 계정 표식을
    /// 만들 수 없는 계정(구 구글 계정은 `users.id` 가 UUID 가 아니다). 표식 없이 결제하면
    /// 서버가 확정을 거절해 **돈만 나간다**(코덱스 #730).
    enum SubscriptionError: LocalizedError {
        case accountNotPurchasable

        var errorDescription: String? {
            switch self {
            case .accountNotPurchasable:
                // ⚠ **"다시 로그인하세요" 라고 하지 말 것**(코덱스 #731). 재로그인은 이
                //   문제를 못 고친다 — `routes/auth.ts` 의 기존 계정 갈래가 `userId = row.id`
                //   로 **같은 비-UUID id 를 그대로 돌려주므로** 무한 루프로 보내는 안내가 된다.
                //   고칠 수 있는 행동이 없으므로 사실만 말하고 문의로 보낸다.
                return String(localized: "이 계정은 결제 처리에 필요한 정보가 없어 결제를 시작할 수 없어요. 고객센터로 문의해 주시면 계정을 옮겨 드릴게요.")
            }
        }
    }

    // ⚠ 상품을 받는 동안·못 받았을 때의 화면 갈래(스켈레톤·'다시 시도' 카드)는 2026-11-22 에 없앴다 — 이용권 화면은
    //   카드를 언제나 그리고(가격은 폴백), 시작 버튼을 누르는 순간 상품을 다시 받는다(`BillingPanel.beginPurchase`).
    //   안드로이드 `SubscriptionPanel` 도 카드를 언제나 그린다. 그 갈래만 쓰던 '시도했나·실패했나' 표시도 함께 지웠다.

    private var transactionListenerTask: Task<Void, Never>? = nil
    private let api: AlarmTalkAPI
    private let authProvider: () -> AuthSession?

    /// **결제 라우트가 이 트랜잭션을 실제로 판정한 응답 상태.**
    ///
    /// ⚠ **범위(`400..<500`)로 두지 말 것.** 401·403·429 는 미들웨어가 라우트 **앞에서**
    /// 막은 것이라 트랜잭션을 본 적이 없다 — 그걸 '판정' 으로 세면 환불 큐에서 지워지고,
    /// 환불된 트랜잭션은 다시 만들 경로가 없어 **영영 서버에 닿지 않는다**(코덱스 #733 6차).
    /// 라우트가 실제로 내는 것만 적는다: 400(TRANSACTION_REVOKED 등) · 404(없는 트랜잭션) ·
    /// 409(다른 계정 소유·교차 스토어).
    static let adjudicatedStatuses: Set<Int> = [400, 404, 409]

    /**
     confirm 한 번의 결과.

     ⚠ **공유 프로퍼티로 주고받지 말 것**(코덱스 #733 6차). `syncWithBackend` 는 MainActor
     격리지만 네트워크 `await` 마다 **재진입**한다 — 구매 경로와 `Transaction.updates`
     리스너가 동시에 돌면 한쪽이 쓴 값을 다른 쪽이 읽는다. 그러면 교차 스토어 거절이
     "결제 완료" 로 보고되거나, 멀쩡한 구매가 **남의 거절 문구**를 뒤집어쓴다.
     */
    struct ConfirmOutcome {
        /// 서버가 이 결제를 **확정했는가**(`success: true`).
        let confirmed: Bool
        /// 서버가 **인정하지 않은** 이유. 있으면 성공이라고 말하지 않는다.
        let rejection: String?
        /// 구매 복원이 결제한 계정을 데려왔다(`account_moved`) — 복원 결과가 그것을 말한다.
        var accountMoved: Bool = false

        static let notConfirmed = ConfirmOutcome(confirmed: false, rejection: nil)
    }

    /// 백엔드 confirm 이 `success: true` 로 응답한 직후 호출되는 훅.
    /// AlarmTalkApp 이 기존 구독 fetch 경로(`BillingViewModel` 의
    /// `GET /api/billing/subscription`)를 연결해 서버 구독 상태를 새로고침한다.
    var onServerEntitlementUpdated: (@MainActor () async -> Void)?
    /// '이전 구매 복원' 이 결제한 계정을 데려왔을 때(`account_moved`) — (그 계정의 세션, 확정을 보낸 토큰).
    /// `AlarmTalkApp` 이 `AuthViewModel.adoptMovedAccount` 를 꽂는다.
    var onAccountMoved: (@MainActor (AuthSession, String) async -> Void)?

    init(
        api: AlarmTalkAPI,
        authProvider: @escaping () -> AuthSession?,
        listenForTransactions: Bool = true
    ) {
        self.api = api
        self.authProvider = authProvider
        if listenForTransactions { startListeningForTransactions() }
    }

    deinit {
        transactionListenerTask?.cancel()
    }

    // MARK: - Public API

    /// 앱 시작 시 1회 호출 — 제품 + 현재 entitlement 상태 동기화.
    func bootstrap() async {
        await fetchProducts()
        await flushPendingRevocations()
        await replayUnfinishedTransactions()
        await refreshPurchasedProducts()
    }

    /**
     **로그아웃 중에 받아 둔 환불 통보를 올린다.**

     ⚠ 부르는 곳이 둘이다 — `bootstrap` 과 계정 변경(`AlarmTalkApp` 의 `.task(id:)`).
     적어 둔 이유가 "그때 로그인돼 있지 않아서" 이므로, **로그인하는 순간**에도 밀어야 한다.

     서버는 호출자가 아니라 트랜잭션에서 대상 구독을 찾으므로 어느 계정으로 올려도 된다.
     */
    func flushPendingRevocations() async {
        let pending = PendingRevokedTransactionStore.ids()
        guard !pending.isEmpty, let session = authProvider() else { return }
        for transactionID in pending {
            do {
                _ = try await api.confirmAppleSubscription(
                    transactionID: transactionID,
                    token: session.token
                )
                // 200 이면 환불이 아니었다는 뜻이다(적어 둘 이유가 사라졌다).
                PendingRevokedTransactionStore.remove(transactionID)
            } catch APIError.server(let status, _, _)
                where Self.adjudicatedStatuses.contains(status) {
                // 서버가 이 트랜잭션을 **판정했다** — 환불 회수든 거절이든 다시 보낼 이유가 없다.
                PendingRevokedTransactionStore.remove(transactionID)
                await onServerEntitlementUpdated?()
            } catch {
                // ⚠ **나머지는 전부 남긴다**(코덱스 #733 5·6차). 401(토큰 거절)·403(동의
                //   필요)·429(요청 제한)는 **결제 라우트가 이 트랜잭션을 보지도 못했다**는
                //   뜻이다 — 미들웨어가 앞에서 막은 것이다. 환불된 트랜잭션은 다시 만들
                //   경로가 없으니, 지우면 그 환불은 영영 서버에 닿지 않는다.
                //   네트워크·5xx 도 같다. 다음 기회에 다시 민다.
            }
        }
    }

    /// **앞 실행이 끝내지 못한 트랜잭션을 다시 올리고 끝낸다.**
    ///
    /// 서버 확정이나 `finish()` 전에 앱이 죽으면 그 트랜잭션은 `Transaction.unfinished` 에 남는다.
    /// 끝내지 않은 채 두면 스토어가 계속 다시 배달하고, `purchase` 가 결제 시트 대신 그 옛것을
    /// 돌려주기도 한다(`purchase` 의 2026-09-19 주석). 서버에 한 번 더 알린 뒤 끝낸다 — 남은
    /// 상품은 전부 자동 갱신 구독이라 `currentEntitlements` 로 회복되므로 확정 여부와 무관하게
    /// 끝내도 잃는 것이 없다.
    ///
    /// ⚠ 이 함수를 처음 둔 이유는 **소모성 선물**이었다(코덱스 #730 2차 — 확정 전에 끝내면 코드를
    /// 영영 못 받았다). 선물하기는 2026-10-14 에 App Store 지침 3.1.1 두 번째 반려로 없앴다 —
    /// 되살리지 말 것. 할인·무료 이용은 스토어 오퍼 코드로 준다. 옛 선물 트랜잭션이 남아 있으면
    /// 서버가 모르는 상품으로 거절하고(`UNKNOWN_PRODUCT`) 여기서 끝낸다 — 재시도해도 결과가 같다.
    ///
    /// ⚠ **부르는 곳이 둘이다 — `bootstrap` 과 계정 변경**(`AlarmTalkApp` 의
    /// `.task(id: auth.session?.user.id)`). 계정이 바뀌면 남은 것을 지금 계정의 토큰으로 다시
    /// 보내 본다(코덱스 #732 P2).
    func replayUnfinishedTransactions() async {
        for await result in Transaction.unfinished {
            guard let transaction = try? checkVerified(result) else { continue }
            // ⚠ **남의 계정 트랜잭션은 보내지도, 끝내지도 않는다**(코덱스 #732 P2).
            //   리스너·재동기화와 **같은 가드**다(`maySyncToBackend`) — 여기만 빠져 있었다.
            //   같은 기기를 A 가 쓰다 B 로 로그인하면, A 가 남긴 미완료 트랜잭션이 **B 의
            //   토큰으로** 올라가 계정 불일치로 거절되고, 구독 갈래는 그걸 **끝내 버려**
            //   A 가 다시 로그인해도 재시도할 것이 남지 않는다.
            //   건너뛴 것은 끝내지 않은 채로 둔다 — 주인이 로그인하면 그때 올라간다.
            // 환불은 주인이 아니어도 전달한다(위 리스너와 같은 이유).
            // ⚠ 리스너와 같은 이유로 **건너뛰지 않는다**(2026-09-19). 판정은 서버가 하고,
            //   결과와 무관하게 끝내 큐가 비게 한다. 자세한 근거는 리스너 주석.
            await syncWithBackend(transaction: transaction)
            await transaction.finish()
        }
    }

    /// App Store 로부터 구독 상품의 제품 정보 fetch.
    /// 실패해도 fatal 이 아니다 — 이용권 화면은 폴백 가격으로 카드를 그대로 그리고, 시작 버튼을 누르면
    /// 다시 받는다(그때도 못 받으면 "이용권 정보를 불러오지 못했어요" 알럿).
    func fetchProducts() async {
        do {
            let allIDs = SubscriptionProduct.allCases.map(\.rawValue)
            let fetched = try await Product.products(for: allIDs)
            self.products = fetched
            var trials: [String: Product.SubscriptionPeriod] = [:]
            for product in fetched {
                guard let subscription = product.subscription,
                      let intro = subscription.introductoryOffer,
                      intro.paymentMode == .freeTrial,
                      await subscription.isEligibleForIntroOffer else { continue }
                trials[product.id] = intro.period
            }
            self.freeTrialPeriods = trials
        } catch {
            // 실패는 여기서 말하지 않는다 — 시작 버튼이 다시 받고, 그때도 못 받으면 그 자리의 알럿이 말한다(위 주석).
        }
    }

    /// productID 로 제품 lookup.
    func product(for plan: SubscriptionProduct) -> Product? {
        products.first { $0.id == plan.rawValue }
    }

    /// 이 등급을 지금 사면 받는 무료 체험 기간 — 없으면 nil.
    func freeTrialPeriod(for tier: PlanTier) -> Product.SubscriptionPeriod? {
        SubscriptionProduct.make(tier: tier).flatMap { freeTrialPeriods[$0.rawValue] }
    }

    /// 체험 기간 표기("1개월"·"7일"·"1주"·"1년") — 기기 언어로.
    static func trialPeriodLabel(_ period: Product.SubscriptionPeriod) -> String {
        switch period.unit {
        case .day: return String(localized: "\(Int(period.value))일")
        case .week: return String(localized: "\(Int(period.value))주")
        case .month: return String(localized: "\(Int(period.value))개월")
        case .year: return String(localized: "\(Int(period.value))년")
        @unknown default: return String(localized: "\(Int(period.value))개월")
        }
    }

    /// 사용자가 결제 트리거. UIKit/SwiftUI 어디서든 호출 가능.
    /// 반환값으로 호출자가 UI 토스트/배너를 띄우면 된다.
    func purchase(_ plan: SubscriptionProduct) async -> PurchaseResult {
        guard let product = product(for: plan) else {
            // 결제 시트를 열 수 없다 — 안드로이드 `msg_gb_google_play_start_failed` 와 같은 문장(스토어 이름만 다르다).
            return .failure(reason: String(localized: "App Store 결제를 시작하지 못했어요. 잠시 후 다시 시도해 주세요."))
        }
        guard !isPurchasing else {
            return .failure(reason: String(localized: "결제가 진행 중이에요."))
        }
        isPurchasing = true
        purchaseStartedThisRun = true
        defer { isPurchasing = false }
        do {
            // ⚠ **이 결제가 누구 것인지 스토어에 새긴다**(2026-08-18 Codex #697 P1).
            // 애플은 끝내지 않은 트랜잭션을 재전달하므로, 서버 확정에 실패한 채 같은
            // 기기에서 다른 계정으로 로그인하면 그 트랜잭션이 **새 세션의 토큰으로** 다시
            // 올라간다 — 서버가 대조할 값이 없으면 나중 계정이 구독을 가져간다.
            // 안드로이드는 `setObfuscatedAccountId(sha256(userId))` 로 처음부터 했다.
            // 애플은 해시가 아니라 **UUID 만** 받으므로 사용자 id 를 그대로 싣는다.
            // 구매를 시작한 계정 — 확인 기록도 이 계정의 것이다(아래 `recordPurchaseVerified`).
            let purchaserID = authProvider()?.user.id
            let accountToken = purchaserID.nilIfBlank.flatMap(UUID.init(uuidString:))
            // ⚠ **토큰을 못 만들면 결제를 시작하지 않는다**(코덱스 #730).
            //   `b05c6c19` 이전에 만들어진 구글 계정은 `users.id` 가 UUID 가 아니라 구글
            //   subject(숫자 문자열)라 위 변환이 실패한다. 그대로 진행하면 표식 없는
            //   트랜잭션이 되고, 서버의 확정 라우트는 그걸 403 으로 거절한다 — 그런데
            //   구독 갈래는 `confirmed` 와 무관하게 `.success` 를 돌려주고 트랜잭션을
            //   끝내므로 **돈은 나가고 플랜은 무료로 남는다.**
            //   여기서 막으면 최소한 청구가 일어나지 않는다.
            guard let accountToken else {
                throw SubscriptionError.accountNotPurchasable
            }
            let options: Set<Product.PurchaseOption> = [.appAccountToken(accountToken)]
            var result = try await product.purchase(options: options)
            // ⚠ **만료된 옛 트랜잭션이 돌아오면 그건 결제가 아니다**(2026-09-19 운영 로그).
            //   스토어에 끝나지 않은 옛 구독 트랜잭션이 남아 있으면 `purchase()` 가 결제 시트를
            //   띄우지 않고 **그 옛것을 그대로** 돌려준다(로그: preflight→confirm 0.2초, 서버는
            //   400 `SUBSCRIPTION_EXPIRED`). 사용자는 버튼을 눌렀는데 아무 일도 없이 무료로
            //   남고, 한 번 더 눌러야 진짜 시트가 떴다 — "한 번에 안 된다" 의 정체다.
            //   그래서 옛것은 **여기서 끝내고**(구독이라 잃는 것이 없다 — `currentEntitlements` 에
            //   남는다), 진짜 결제를 **한 번만** 다시 요청한다.
            if case .success(let staleResult) = result,
               let stale = try? checkVerified(staleResult),
               let expiry = stale.expirationDate, expiry <= Date() {
                await stale.finish()
                result = try await product.purchase(options: options)
            }
            switch result {
            case .success(let verificationResult):
                let transaction = try checkVerified(verificationResult)
                let outcome = await syncWithBackend(transaction: transaction)
                recordPurchaseVerified(transaction: transaction, outcome: outcome, purchaserID: purchaserID)
                // 확정 여부와 무관하게 끝낸다 — 구독은 `currentEntitlements` 에 남아 다음 동기화가
                // 따라잡는다. ⚠ 확정 전에는 끝내지 않던 선물(소모성) 갈래는 2026-10-14 에 없앴다
                // (App Store 지침 3.1.1 두 번째 반려 — 되살리지 말 것, 할인·무료 이용은 스토어 오퍼 코드).
                await transaction.finish()
                await refreshPurchasedProducts()
                // ⚠ **서버가 거절했으면 성공이라고 말하지 않는다**(코덱스 #733 5차).
                //   구독 갈래는 확정 여부와 무관하게 `.success` 를 돌려주는데, 그건
                //   "다음 동기화가 따라잡는다" 가 참일 때 얘기다. 교차 스토어 거절이나
                //   다른 계정 소유는 사용자 조치가 필요하므로 성공으로 표시하지 않는다.
                //   ⚠ 이 값은 **이 호출의 결과**다(공유 상태가 아니다 — 코덱스 #733 6차).
                if let rejection = outcome.rejection {
                    return .failure(reason: rejection)
                }
                // ⚠ **서버가 확정해야 '완료' 다**(2026-09-19 운영 로그). 예전에는 확정이
                //   403/400 으로 막혀도 「결제가 완료되었어요」 를 띄웠다. 그런데 유료 기능은
                //   서버의 `users.plan` 이 열어 주므로, 사용자는 성공 문구를 본 직후
                //   「해당 기능은 유료 이용권에서 사용할 수 있어요」 를 만났다.
                //   서버가 잠깐 못 받은 경우(네트워크·5xx)는 결제 자체는 유효하므로 그 사실을
                //   말하고, 복원으로 다시 붙일 길을 알려 준다.
                guard outcome.confirmed else {
                    return .failure(
                        reason: String(localized: "결제는 됐지만 이용권을 아직 확인하지 못했어요. 잠시 후 '이전 구매 복원'을 눌러 주세요.")
                    )
                }
                return .success(productID: plan.rawValue)
            case .userCancelled:
                return .userCancelled
            case .pending:
                // SCA / 부모 승인 / 약관 변경 등으로 보류된 상태.
                // 결제는 나중에 `Transaction.updates` listener 로 들어온다.
                return .pending
            @unknown default:
                return .failure(reason: String(localized: "결제 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요."))
            }
        } catch {
            // 안드로이드 `r3misc_billing_purchase_failed` 와 같은 문장이다(스토어 이름만 다르다).
            return .failure(
                reason: userFacingErrorMessage(
                    error,
                    fallback: String(localized: "App Store 결제에 실패했어요. 잠시 후 다시 시도해 주세요.")
                )
            )
        }
    }

    /// 사용자가 시작한 구매를 서버가 확인했는가(`store_purchase_verified` — `docs/spec/usage-events.md` §7.1).
    /// 체험과 결제는 **스토어가 말한 조건**(`store_offer`)으로 가른다 — 서버는 아직 체험 구간을 모른다(§7.2).
    /// ⚠ **구매한 계정이 아직 로그인해 있을 때만** 적는다 — 확인을 기다리는 사이 다른 계정으로 바꿨으면 버린다. 기록기는 지금
    /// 계정으로 올리므로 그대로 적으면 앞 계정의 구매가 뒤 계정의 기록·권한 출처로 남는다(코덱스 #958).
    private func recordPurchaseVerified(transaction: Transaction, outcome: ConfirmOutcome, purchaserID: String?) {
        guard let purchaserID, authProvider()?.user.id == purchaserID else { return }
        UsageEventQueue.shared.record(
            .storePurchaseVerified,
            props: UsageEventProps(
                errorCode: outcome.confirmed ? nil : (outcome.rejection == nil ? "not_confirmed" : "rejected"),
                outcome: outcome.confirmed ? .success : .failure,
                productID: transaction.productID,
                storeOffer: Self.storeOffer(paymentMode: transaction.offer?.paymentMode, hasOffer: transaction.offer != nil)
            ),
            userID: purchaserID
        )
    }

    /// 거래의 오퍼 → `store_offer`. 무료 체험(결제 방식 freeTrial) / 그 밖의 오퍼(첫 구독 할인·오퍼 코드) / 오퍼 없음.
    nonisolated static func storeOffer(
        paymentMode: Transaction.Offer.PaymentMode?,
        hasOffer: Bool
    ) -> UsageEventProps.StoreOffer {
        guard hasOffer else { return .none }
        guard let paymentMode else { return .unknown }
        return paymentMode == .freeTrial ? .freeTrial : .intro
    }

    /// **이전 구매 복원** — 스토어와 동기화한 뒤, 이 Apple ID 의 활성 구독을 **서버에 올려 확인받는다.**
    /// `AppStore.sync()` 는 사용자에게 Apple ID 비밀번호 입력을 강제할 수 있다.
    ///
    /// ⚠ **스토어가 돌려준 개수로 '복원했다' 고 말하지 않는다**(2026-11-22 두 앱 통일). 예전에는 `currentEntitlements` 를
    /// 세어 "이전 구매 n건을 복원했어요" 라고 했다 — 그 구매가 다른 AlarmTalk 계정 것이면 그 숫자는 0 이 되어 "복원할 구매
    /// 내역이 없어요" 가 됐고, 서버가 붙여 주지 않은 구매도 '복원' 으로 말했다. 안드로이드도 복원한 구매를 서버 확인으로
    /// 보내고 그 결과를 말한다(`MainViewModelBillingActions.restorePurchases` → `confirmGooglePurchase`).
    ///
    /// - 서버가 하나라도 이 계정에 붙였다 → `.restored`("이용권을 적용했어요")
    /// - 서버가 거절했다(다른 계정 소유·다른 스토어 갱신 중 등) → 그 이유
    /// - 보낼 구독이 없다 → `.nothingToRestore`
    /// - 스토어·서버에 닿지 못했다 → 복원 실패, 사용자가 Apple ID 창을 닫았다 → `.cancelled`(말하지 않는다)
    ///
    /// 다른 계정 표식이 박힌 구독도 **보낸다** — 판정은 서버가 한다(그 계정이 살아 있으면 거절, 탈퇴로 사라졌으면 이 계정이
    /// 이어받는다 — `routes/billing-apple.ts`). 배경 재동기화(`resyncEntitlements`)는 보내지 않는다: 사용자가 누르지 않은
    /// 회차에 남의 거절을 띄우면 안 되기 때문이다. 여기는 사용자가 누른 복원이라 결과를 말해야 한다.
    @discardableResult
    func restorePurchases() async -> RestoreResult {
        guard !isPurchasing else {
            return .failure(reason: String(localized: "결제가 진행 중이에요. 잠시 후 다시 시도해 주세요."))
        }
        guard authProvider() != nil else {
            return .failure(reason: String(localized: "잠시 후 다시 시도해 주세요."))
        }
        isPurchasing = true
        purchaseStartedThisRun = true
        defer { isPurchasing = false }
        do {
            try await AppStore.sync()
        } catch {
            if let storeError = error as? StoreKitError, case .userCancelled = storeError {
                return .cancelled
            }
            // 에러 메시지는 RestoreResult 로만 노출한다(호출자가 토스트로 안내).
            return .failure(
                reason: userFacingErrorMessage(
                    error,
                    fallback: String(localized: "이전 구매를 복원하지 못했어요. 잠시 후 다시 시도해 주세요.")
                )
            )
        }
        // 로그아웃 중에 받아 둔 환불 통보도 함께 민다 — 배경 재동기화와 같은 순서다.
        await flushPendingRevocations()
        var sent = 0
        var confirmed = false
        var moved = false
        var rejection: String?
        for await result in Transaction.currentEntitlements {
            guard let transaction = try? checkVerified(result),
                  SubscriptionProduct(rawValue: transaction.productID) != nil else { continue }
            sent += 1
            // ⚠ **계정 이동은 여기서만 허락한다**(`allow_account_move`) — 사용자가 누른 복원이다. 구매·리스너·배경
            //   재동기화는 싣지 않는다: 모르는 사이 계정이 바뀌면 안 된다(`docs/spec/session-and-auth.md` 「구매 복원」).
            let outcome = await syncWithBackend(transactionID: String(transaction.id), allowAccountMove: true)
            if outcome.accountMoved { moved = true }
            if outcome.confirmed {
                confirmed = true
            } else if rejection == nil {
                rejection = outcome.rejection
            }
        }
        await refreshPurchasedProducts()
        if moved { return .accountMoved }
        if confirmed { return .restored }
        if let rejection { return .failure(reason: rejection) }
        if sent == 0 { return .nothingToRestore }
        // 보낼 것은 있었는데 서버에 닿지 못했다(네트워크·점검) — '없음' 과 가른다(안드로이드 복원 실패와 같은 문장).
        return .failure(reason: String(localized: "이전 구매를 복원하지 못했어요. 잠시 후 다시 시도해 주세요."))
    }

    /// `Transaction.currentEntitlements` 를 다시 읽어 `currentTier` 를 atomic 하게 갱신.
    ///
    /// Apple 의 보장:
    ///   - 만료된 자동갱신 구독은 `currentEntitlements` 에서 제외된다.
    ///   - 따라서 별도 만료 체크 로직이 없어도 currentTier 가 자동으로 free 로
    ///     떨어진다.
    func refreshPurchasedProducts() async {
        // ⚠ **이 AlarmTalk 계정의 구매만 센다**(2026-08-31 리뷰). 같은 App Store 계정에
        // 유료 A 와 무료 B 가 번갈아 로그인하면, 거르지 않을 경우 A 의 트랜잭션이 B 의
        // 등급을 올린다 — 서버는 토큰 불일치로 거절하지만 **로컬 게이트는 통과한다.**
        // 구매 시 `appAccountToken` 을 심어 두는 것과 한 쌍이다(위 `purchase` 주석).
        // 토큰이 없는 옛 구매는 **세지 않는다** — 못 세는 것은 '무료' 가 아니라 '모름' 이고,
        // 판정기가 서버 스냅샷으로 내려간다.
        // ⚠ **계정을 모르면 아무것도 세지 않는다**(2026-08-31 리뷰). 앱은 로그아웃 상태에서도
        // StoreKit 을 띄우는데, 그때 `currentAccount` 가 nil 이라고 필터를 건너뛰면 **App Store
        // 계정의 모든 구독**이 전역 `currentTier` 를 올린다 — 그 뒤 무료 B 가 로그인해도
        // 다음 전경 갱신 전까지 B 가 A 의 등급으로 편집기·목소리·예약 게이트를 통과한다.
        // 모르는 것은 '무료' 도 '유료' 도 아니다 — 그냥 세지 않고, 로그인할 때 다시 읽는다.
        guard let currentAccount = authProvider()?.user.id.nilIfBlank.flatMap(UUID.init(uuidString:))
        else {
            currentTier = .free
            hasLoadedEntitlements = false
            entitlementOwner = nil
            return
        }
        // ⚠ **주인이 바뀌었으면 순회 전에 비운다**(위 `entitlementOwner` 주석).
        // 비우는 방향은 안전하다 — 이 계정이 실제로 유료면 아래 순회가 곧 다시 채운다.
        if entitlementOwner != currentAccount {
            currentTier = .free
            hasLoadedEntitlements = false
            entitlementOwner = currentAccount
        }
        refreshGeneration &+= 1
        let generation = refreshGeneration
        // 배경 정적 경로와 **같은 순서표**를 쓴다 — 캐시를 쓰는 경로가 둘이기 때문이다.
        let persistTicket = Self.nextPersistGeneration()
        let scan = await Self.scanEntitlements(for: currentAccount)
        let newSet = scan.productIDs
        let maxTier = scan.tier
        let latestExpiry = scan.latestExpiry
        let hasUnattributed = scan.hasUnattributed
        // ⚠ **반영 직전에 계정을 다시 본다**(2026-08-31 리뷰, 안드로이드
        // `refreshStoreEntitlement` 의 계정 가드와 같은 이유). `currentEntitlements` 순회는
        // 비동기라 그 사이 A 가 로그아웃하고 B 가 들어올 수 있다 — 걸러낸 값은 A 것인데
        // `persistStoreEntitlement` 는 **지금 계정 B** 를 읽어 적으므로, A 의 유료 등급이
        // B 의 스냅샷에 박혀 편집기·예약 게이트가 열린다.
        guard authProvider()?.user.id.nilIfBlank.flatMap(UUID.init(uuidString:)) == currentAccount
        else { return }
        // ⚠ **같은 계정 안에서도 밀려난 조회는 버린다**(2026-09-01 리뷰 — 위 세대 주석).
        // ⚠ **공유 티켓으로 화면 상태까지 버리지 말 것**(2026-09-01 리뷰 2차 정정).
        // 배경 정적 경로는 **캐시만** 쓴다 — 그 티켓으로 여기까지 막으면, 콜드런치 폴백이
        // 끼어든 것만으로 전경 순회가 `currentTier`·`hasLoadedEntitlements` 를 통째로 버려
        // 화면이 옛 등급에 묶인다.
        // 인스턴스 세대는 화면 상태를, 공유 티켓은 캐시 쓰기만 가른다.
        guard generation == refreshGeneration else { return }
        // ⚠ **임자를 알 수 없는 활성 구매가 있고 내 것이 하나도 없으면 아무것도 확정하지
        // 않는다**(2026-09-01 리뷰, 안드로이드 `ActiveSubscriptionQuery.unattributed` 와 같은
        // 규칙). `appAccountToken` 을 붙이기 **전에** 산 구독이 그렇다 — 그걸 그냥 걸러
        // `.free` 로 발행하고 `hasLoadedEntitlements` 까지 세우면, 서버 스냅샷이 낡아 있을 때
        // 전경 잠금이 **돈 내는 사용자의 클론 알람을 잠근다.** 서버가 소유권을 붙일 때까지
        // 옛 값을 그대로 두고 '아직 모른다' 로 남긴다.
        if newSet.isEmpty && hasUnattributed {
            return
        }
        self.entitlementOwner = currentAccount
        self.currentTier = maxTier
        self.hasLoadedEntitlements = true
        // 캐시는 두 경로가 함께 쓰므로 여기만 공유 티켓으로 가른다(위 주석).
        if persistTicket == Self.persistGeneration {
            persistStoreEntitlement(until: latestExpiry)
        }
    }

    /// **등급이 다시 계산될 때마다** 캐시에 적는다(2026-08-31 리뷰).
    ///
    /// ⚠ 전경 전환에서만 적으면, 앱이 이미 떠 있는 동안 들어온 구매·갱신
    /// (`Transaction.updates`)이 캐시에 안 남는다 — 화면은 열리는데 **같은 세션에 예약된
    /// 알람은 옛 스냅샷을 읽어 기본 톤으로 강등**된다. 예약 시점 게이트는 StoreKit 을
    /// 직접 못 보므로 이 캐시가 그 경로의 유일한 근거다.
    private func persistStoreEntitlement(until: Date?) {
        let entitled = currentTier.isPaid
        // 문이 계정·토큰 에폭을 본다 — 여기서 계정을 다시 읽지 않는다.
        // 결과를 **일부러 버린다**: 이 함수의 마지막 문장이고 뒤따르는 상태 발행이 없다.
        // 거절은 '그 사이 세션이 바뀌었다' 는 뜻이라 그대로 두는 것이 맞다.
        _ = EntitlementWriter().writeNow("storekit tier") {
            $0.storePlanKey = entitled ? currentTier.rawValue : nil
            $0.storeEntitlementUntilMillis =
                entitled ? until.map { $0.epochMillis } : nil
        }
    }

    /// 결제 동기화 재시도 — 백엔드가 일시적으로 다운돼 sync 가 실패한 직후,
    /// 사용자가 BillingPanel 의 "동기화 재시도" 를 누르면 호출.
    /// `currentEntitlements` 의 모든 verified 트랜잭션을 다시 백엔드로 보낸다.
    func resyncEntitlements() async {
        // ⚠ **환불 큐를 먼저 민다**(코덱스 #733 7차). 아래 순회는 `currentEntitlements` 인데
        //   **환불된 트랜잭션은 거기 나오지 않는다** — 세션이 있어도 confirm 이 일시적으로
        //   실패하면(502·503·429) 큐에 남기고 트랜잭션은 끝내 버리므로, 전경 복귀가 이걸
        //   밀어 주지 않으면 **앱을 껐다 켜기 전까지 재시도할 길이 없다.**
        await flushPendingRevocations()
        // ⚠ **여기에도 같은 계정 필터를 건다**(2026-09-01 리뷰). 안 걸면 같은 Apple ID 를 쓰는
        // B 가 **전경 진입마다** A 의 트랜잭션을 서버로 보내고, 서버는 소유권으로 409 를
        // 돌려준다 — B 는 실패한 결제가 없는데 "결제 확인 동기화에 실패했어요" 가 계속 뜬다.
        // 계정을 모르면 아무것도 보내지 않는다(등급 계산과 같은 기준).
        for await result in Transaction.currentEntitlements {
            guard let transaction = try? checkVerified(result) else { continue }
            guard maySyncToBackend(transaction) else { continue }
            await syncWithBackend(
                transaction: transaction
            )
        }
    }

    // MARK: - Private

    /// `Transaction.updates` listener task — 앱 lifetime 내내 떠 있다.
    ///
    /// 진입 케이스:
    ///   - 애플 가족 공유로 다른 가족이 구입한 구독이 이 기기에 propagate.
    ///   - 자동 갱신 (월간/연간 만료 후 다음 사이클 진입).
    ///   - 환불/취소 (`revocationDate` 가 채워진 트랜잭션) — currentEntitlements
    ///     에서 자동 제외되므로 `refreshPurchasedProducts()` 가 알아서 처리.
    ///   - 부모 승인 (Ask to Buy) 가 뒤늦게 승인된 보류 결제.
    ///
    /// 본 task 는 자체적으로 `transaction.finish()` 를 호출해 같은 트랜잭션이
    /// 영원히 큐에 남지 않도록 한다. `purchase()` 가 직접 finish 한 트랜잭션이
    /// 다시 listener 로 들어오는 시나리오는 Apple 이 보장하지 않는다 — 그러나
    /// finish 가 중복 호출돼도 idempotent 하므로 안전.
    /// `currentEntitlements` 순회 결과. 등급 계산의 **유일한 구현**이다.
    struct EntitlementScan {
        var productIDs: Set<String> = []
        var tier: PlanTier = .free
        var latestExpiry: Date?
        /// 계정 토큰이 **없는** 활성 구매(그 필드를 붙이기 전에 산 것). 내 것으로도 남의
        /// 것으로도 셀 수 없어 '모름' 의 근거가 된다.
        var hasUnattributed = false
    }

    /// ⚠ **등급 계산을 여기 말고 다른 데 또 쓰지 말 것.** 배경 경로가 인스턴스 없이 써야 해서
    /// 정적으로 뽑았을 뿐, 규칙(계정 필터·모르는 상품 제외·만료 수집)은 여기 하나다 —
    /// 복제하면 두 경로가 갈라진다(이 저장소에서 반복된 사고다).
    /// 스토어 신호를 **캐시에 쓰는 순서**. 전경 인스턴스 경로와 배경 정적 경로가 함께 쓴다.
    ///
    /// ⚠ 둘이 따로 놀면, `plan_changed` 콜드런치의 순회가 멈춰 있는 사이 씬이 붙어
    /// 전경 순회가 **더 새로운 결과를 쓴 뒤**, 늦게 깨어난 옛 순회가 그걸 덮는다 —
    /// 회수된 권한이 되살아나거나 방금 결제한 권한이 지워진다(2026-09-01 리뷰).
    private static var persistGeneration = 0

    private static func nextPersistGeneration() -> Int {
        persistGeneration &+= 1
        return persistGeneration
    }

    static func scanEntitlements(for currentAccount: UUID) async -> EntitlementScan {
        var scan = EntitlementScan()
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result else { continue }
            if transaction.appAccountToken == nil {
                scan.hasUnattributed = true
                continue
            }
            if transaction.appAccountToken != currentAccount { continue }
            scan.productIDs.insert(transaction.productID)
            // 모르는 상품은 등급을 올리지 않는다. ⚠ 없앤 선물(소모성) 상품도 여기서 걸러진다 —
            // 선물하기는 2026-10-14 App Store 지침 3.1.1 두 번째 반려로 없앴고 되살리지 않는다
            // (할인·무료 이용은 스토어 오퍼 코드). 남은 상품은 전부 본인 구독이다.
            guard let plan = SubscriptionProduct(rawValue: transaction.productID) else { continue }
            if let expires = transaction.expirationDate, expires > (scan.latestExpiry ?? .distantPast) {
                scan.latestExpiry = expires
            }
            if plan.planTier.isPaid { scan.tier = .personal }
        }
        return scan
    }

    /// **화면 없이 깨어난 실행**에서 캐시된 스토어 신호를 다시 계산한다(2026-09-01 리뷰).
    ///
    /// ⚠ `plan_changed` 푸시는 씬 없이 앱을 깨울 수 있다. 그때는 전경의
    /// `SubscriptionManager` 가 없어서 훅이 nil 인데, 캐시에 남은 **원래 만료 시각**이 판정
    /// 1단이라 그대로 두면 환불·회수 뒤에도 이미 걸린 클론 예약이 그대로 울린다.
    /// 인스턴스를 만들면 `Transaction.updates` 리스너가 겹치므로 **정적으로** 처리한다.
    static func revalidatePersistedEntitlement() async {
        let writer = EntitlementWriter()
        // 표는 순회 **전에** 뜬다 — `currentEntitlements` 순회가 중단점이다.
        guard let accessTicket = writer.ticket(),
              let account = accessTicket.userID.nilIfBlank.flatMap(UUID.init(uuidString:))
        else { return }
        let order = nextPersistGeneration()
        let scan = await scanEntitlements(for: account)
        // 그 사이 더 새로운 순회가 시작·발행했으면 이 결과는 버린다(캐시 쓰기 순서표).
        guard order == persistGeneration else { return }
        // 임자 미상만 있으면 아무것도 확정하지 않는다(인스턴스 경로와 같은 규칙).
        if scan.productIDs.isEmpty && scan.hasUnattributed { return }
        let entitled = scan.tier.isPaid
        // 위와 같은 이유로 결과를 **일부러 버린다** — 함수의 마지막 문장이다.
        _ = writer.write(accessTicket, "storekit revalidate") {
            $0.storePlanKey = entitled ? scan.tier.rawValue : nil
            $0.storeEntitlementUntilMillis =
                entitled ? scan.latestExpiry.map { $0.epochMillis } : nil
        }
    }

    /// 이 트랜잭션을 **서버로 보내도 되는가**(2026-09-01 리뷰).
    ///
    /// - 내 계정 토큰이 박힌 것: 보낸다.
    /// - 토큰이 **없는** 레거시 구매: 보낸다 — 서버가 소유권을 붙여 줘야 판정이 풀린다
    ///   (안드로이드가 `unattributed` 를 복원으로 넘기는 것과 같은 이유).
    /// - **다른 계정** 토큰이 박힌 것: 보내지 않는다. 같은 Apple ID 를 쓰는 B 가 A 의
    ///   트랜잭션을 보내면 서버가 소유권으로 거절하고, 실패한 결제가 없는 B 에게
    ///   "결제 확인 동기화에 실패했어요" 가 상시로 뜬다.
    /// - 계정을 모르면(로그아웃) 아무것도 보내지 않는다.
    private func maySyncToBackend(_ transaction: Transaction) -> Bool {
        guard let currentAccount = authProvider()?.user.id.nilIfBlank.flatMap(UUID.init(uuidString:))
        else { return false }
        guard let token = transaction.appAccountToken else { return true }
        return token == currentAccount
    }

    private func startListeningForTransactions() {
        transactionListenerTask = Task.detached { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                do {
                    let transaction = try await self.verifyInIsolated(result)
                    // ⚠ **남의 계정 트랜잭션은 보내지 않는다**(위 `maySyncToBackend` 주석).
                    //   단 **환불은 예외다**(코덱스 #733 3차). A 가 산 구독이 환불됐는데 그때
                    //   기기에 B 가 로그인해 있으면 가드가 이걸 버리는데, 환불된 트랜잭션은
                    //   `currentEntitlements` 에 안 나오고 구매 때 이미 finish 돼 있어
                    //   **다시 올릴 경로가 하나도 없다** — A 와 그 그룹이 만료 크론까지 유료로
                    //   남는다. 서버의 환불 갈래는 **호출자가 아니라 트랜잭션에서** 대상
                    //   구독을 찾으므로 B 의 토큰으로 올려도 A 의 것을 정확히 회수한다.
                    let isRevoked = transaction.revocationDate != nil
                    if isRevoked {
                        // ⚠ **환불은 무조건 적어 둔다**(코덱스 #733 4·7차). 로그아웃이면
                        //   `syncWithBackend` 가 그냥 실패하고, 로그인돼 있어도 502·503·429
                        //   로 실패할 수 있다. 환불된 트랜잭션은 `currentEntitlements` 에도
                        //   `unfinished` 에도 없어 **다시 올릴 경로가 하나도 없으므로**,
                        //   성공했을 때 지우는 편이 안전하다(성공 시 confirm 갈래가 지운다).
                        PendingRevokedTransactionStore.add(String(transaction.id))
                    }
                    // ⚠ **건너뛰기만 하면 트랜잭션이 영영 쌓인다**(2026-09-19 실기기).
                    //   남의 표식이 박힌 갱신을 보내지도 끝내지도 않으면 스토어가 앱을 열
                    //   때마다 다시 배달한다 — 실제로 한 기기에 미완료 20건이 쌓였고, 그
                    //   계정이 **탈퇴로 사라진 뒤에는** 아무도 그걸 끝낼 수 없었다.
                    //   판정은 서버가 한다(주인이 살아 있으면 403, 사라졌으면 이어받는다 —
                    //   `routes/billing-apple.ts`). 그래서 **보내 보고**, 결과와 무관하게
                    //   끝낸다 — 구독은 `currentEntitlements` 에 남아 다음 동기화가 따라잡는다.
                    //   배경 경로라 실패 문구는 띄우지 않는다 — 결제한 적 없는 사용자에게
                    //   "동기화 실패" 가 상시로 뜨던 이유가 그것이었다.
                    await self.syncWithBackend(transaction: transaction)
                    // ⚠ 확정 전에는 끝내지 않던 소모성 선물 갈래는 2026-10-14 에 없앴다(App Store 지침
                    //   3.1.1 두 번째 반려 — 되살리지 말 것, 할인·무료 이용은 스토어 오퍼 코드).
                    await transaction.finish()
                    await self.refreshPurchasedProducts()
                } catch {
                    // 검증 실패 — Apple JWS 서명이 무효한 트랜잭션. 무시.
                }
            }
        }
    }

    /// MainActor isolated 외부에서 호출되는 검증 헬퍼.
    /// `Task.detached` 안에서 self 의 MainActor 메서드를 호출하기 위해 분리.
    nonisolated private func verifyInIsolated<T>(
        _ result: VerificationResult<T>
    ) async throws -> T {
        switch result {
        case .unverified(_, let error):
            throw error
        case .verified(let signed):
            return signed
        }
    }

    private func checkVerified<T>(_ result: VerificationResult<T>) throws -> T {
        switch result {
        case .unverified(_, let error):
            throw error
        case .verified(let signed):
            return signed
        }
    }

    /// 백엔드에 Apple transaction ID 를 전송해 서버 측 entitlement 를 동기화한다.
    ///
    /// 실패 시:
    ///   - StoreKit 영수증이 권위이므로 클라이언트 currentTier 는 이미 정확.
    ///   - 백엔드의 plan/subscription row 가 갱신되지 않을 뿐. 화면에는 띄우지 않는다(배경 회차) —
    ///     사용자가 누른 구매·복원은 돌려준 결과(`ConfirmOutcome`)로 말한다.
    ///   - 다음 foreground 진입 또는 `resyncEntitlements()` 호출 시 재시도.
    ///
    /// 점검 등으로 서버가 못 받는 경우(503)도 동일한 graceful degradation —
    /// 결제 자체는 영수증으로 보장되고, 다음 재시도에서 catch-up 된다.
    ///
    /// 클라가 보내는 것은 transaction id 하나뿐이다 —
    /// 상품·만료·환불은 서버가 애플에 직접 물어본 응답이 권위다.
    /// 반환값은 구매 경로가 '완료' 라고 말해도 되는지 가르는 데 쓴다(`purchase`).
    @discardableResult
    private func syncWithBackend(transaction: Transaction) async -> ConfirmOutcome {
        await syncWithBackend(transactionID: String(transaction.id))
    }

    // StoreKit 객체를 만들지 않고 실제 HTTP 응답부터 confirm 결과까지 확인할 수 있는 경계.
    /// - Parameter allowAccountMove: '이전 구매 복원' 만 true 다(`restorePurchases`). 결제의 주인이 살아 있는 다른 계정이면
    ///   서버가 이 설치를 그 계정으로 옮기고 세션을 준다 — 그 세션으로 갈아 끼우는 일은 `onAccountMoved` 가 한다.
    @discardableResult
    func syncWithBackend(transactionID: String, allowAccountMove: Bool = false) async -> ConfirmOutcome {
        guard let session = authProvider() else {
            // 로그아웃 상태에서 애플 가족 공유 등으로 들어온 트랜잭션. 재로그인 후
            // resyncEntitlements 로 catch-up 한다.
            return .notConfirmed
        }
        do {
            // 서버는 이 id 로 애플에 직접 물어본다 — 상품·만료·환불은 그 응답이 권위다.
            let response = try await api.confirmAppleSubscription(
                transactionID: transactionID,
                token: session.token,
                allowAccountMove: allowAccountMove
            )
            // 결제가 계정을 데려왔다 — 그 계정의 세션으로 갈아 끼운 뒤 권한을 다시 읽는다. 허락하지 않은 요청에 온 이동은 받지 않는다.
            var accountMoved = false
            if allowAccountMove, let moved = response.movedSession {
                await onAccountMoved?(moved, session.token)
                accountMoved = true
            }
            if response.success {
                // 서버가 entitlement 를 갱신했으므로 기존 구독 fetch 경로로
                // 클라이언트 측 서버 구독 상태도 새로고침한다.
                await onServerEntitlementUpdated?()
            }
            return ConfirmOutcome(confirmed: response.success || accountMoved, rejection: nil, accountMoved: accountMoved)
        } catch APIError.server(let status, _, _) where status == 503 {
            // 서버 구성값(APPLE_ISSUER_ID/KEY_ID/PRIVATE_KEY/BUNDLE_ID) 미설정 또는 일시
            // 점검 — 비파괴 처리. StoreKit 영수증이 권위이므로 로컬 entitlement 는 그대로
            // 두고, 다음 foreground 사이클의 resyncEntitlements 가 자동 catch-up 한다.
            // (501 은 라우트가 없던 시절의 잔재라 뺐다 — 지금은 라우트가 있다.)
            return .notConfirmed
        } catch APIError.server(let status, _, let code) where status == 400
            && code == "TRANSACTION_REVOKED" {
            // ⚠ **거절이지만 서버는 방금 정리를 끝냈다**(코덱스 #733). 환불된 트랜잭션이
            //   오면 서버가 그 구독을 취소하고 플랜을 다시 계산한다 — 애플에는 우리가 받는
            //   서버 알림이 없어 이 요청이 유일한 통보이기 때문이다. 그런데 응답은 400 이라
            //   `success` 가 아니고, 여기서 그냥 실패로 처리하면 `onServerEntitlementUpdated`
            //   가 안 불려 **이 세션은 캐시된 유료 구독과 `users.plan` 을 그대로 들고 있다.**
            //   `plan_changed` 푸시를 놓치면 다음 갱신까지 `PaidVoiceGate` 가 유료 목소리를
            //   계속 내준다 — 서버는 이미 회수했는데.
            //   그래서 **여기서 권위 상태를 다시 읽는다.** 반환은 false 가 맞다(권한을 얻지
            //   못했다). 호출부가 트랜잭션을 끝내는 것도 맞다 — 환불된 트랜잭션은
            //   재시도해도 결과가 같다.
            await onServerEntitlementUpdated?()
            PendingRevokedTransactionStore.remove(transactionID)
            return .notConfirmed
        } catch APIError.server(let status, _, let code) where status == 409
            && code == "CROSS_STORE_RENEWAL_ACTIVE" {
            // ⚠ **다른 스토어가 아직 갱신을 쥐고 있다.** 결제 전 preflight 가 막지만
            //   조회와 결제 사이의 창에서 빠져나올 수 있다. 이미 청구된 뒤라 되돌릴 수
            //   없으니, 무엇을 해야 하는지 말하고 다음 시도에서 통과시킨다.
            let message = APIErrorMessages.message(for: code)
                ?? String(localized: "다른 스토어에서 결제 중인 이용권이 있어요.")
            return ConfirmOutcome(confirmed: false, rejection: message)
        } catch APIError.server(let status, _, let code) where status == 409
            && code == "TRANSACTION_OWNED_BY_OTHER_USER" {
            // ⚠ **재시도해도 결과가 같다 — "잠시 후 자동 재시도" 라고 말하면 안 된다.**
            //   같은 영수증이 다른 계정에 이미 묶여 있다(`lib/store-billing.ts` 의 409).
            //   재설치·기기 변경에서 실제로 나온다. 로그인이 없으니(2026-12-30) 할 수 있는 일은 '이전 구매 복원' 이다 —
            //   서버가 이 설치를 결제한 계정으로 옮긴다(`allow_account_move`).
            let message = String(localized: "이 결제는 다른 계정에 연결돼 있어요. '이전 구매 복원'을 눌러 주세요.")
            return ConfirmOutcome(confirmed: false, rejection: message)
        } catch APIError.server(let status, _, let code) where status == 403
            && code == "TRANSACTION_ACCOUNT_MISMATCH" {
            // 이 결제는 **살아 있는 다른 계정**이 산 것이다(서버가 주인 없는 표식은 이어받는다). 복원(`allow_account_move`)에도
            // 이 코드면 옮길 수 없는 결제다 — 가족 공유로 받은 결제 등(`docs/spec/session-and-auth.md` 「구매 복원」).
            let message = allowAccountMove
                ? String(localized: "이 결제는 다른 계정으로 구매해 여기로 옮길 수 없어요.")
                : String(localized: "이 결제는 다른 계정으로 구매한 거예요. '이전 구매 복원'을 눌러 주세요.")
            return ConfirmOutcome(confirmed: false, rejection: message)
        } catch APIError.server(let status, _, let code) where (400...499).contains(status)
            && status != 401 && status != 408 && status != 429 {
            // 그 밖의 4xx 는 **서버가 이 결제를 받아들이지 않은 것**이다(만료·알 수 없는 상품 등).
            // 예전에는 여기서 조용히 '미확정' 으로 접어, 호출부가 성공이라고 말했다.
            let message = APIErrorMessages.message(for: code)
                ?? String(localized: "결제를 확인하지 못했어요. '이전 구매 복원'을 눌러 다시 시도해 주세요.")
            return ConfirmOutcome(confirmed: false, rejection: message)
        } catch {
            // 배경 재동기화의 실패는 띄우지 않는다 — 구매·복원은 돌려준 결과로 말한다.
            return .notConfirmed
        }
    }

    // ⚠ **`mayFinish`(확정 전에는 끝내지 않는 갈래)를 되살리지 말 것**(2026-10-14).
    //   소모성 선물 상품 하나를 위한 규칙이었다 — 소모성은 `currentEntitlements` 에 남지 않아
    //   확정 전에 끝내면 코드를 영영 못 받았다(2026-08-18 Codex #697 P1). 선물하기는 App Store
    //   지침 3.1.1 두 번째 반려로 서버·두 앱에서 없앴다. 할인·무료 이용은 스토어 오퍼 코드로 준다.
    //   남은 상품은 전부 자동 갱신 구독이라 구매·리스너·재전송 세 경로 모두 확정 여부와 무관하게
    //   끝낸다 — 안 끝내면 스토어가 계속 되돌려 준다. 모르는 상품(옛 선물 트랜잭션)도 끝낸다.
}

/// `SubscriptionManager.purchase(_:)` 가 호출자에게 돌려주는 결과 종류.
///
/// `failure` 는 일반적 에러. `pending` 은 Ask-to-Buy / SCA / 약관 동의 대기.
/// `userCancelled` 는 사용자가 결제 시트에서 취소.
enum PurchaseResult: Equatable {
    case success(productID: String)
    case userCancelled
    case pending
    case failure(reason: String)

    var isSuccess: Bool {
        if case .success = self { return true }
        return false
    }

    /// 위쪽 토스트에 띄울 문장 — 안드로이드 결제 결과와 같은 말이다. **사용자가 결제를 취소했으면 아무 말도 하지 않는다**(nil).
    var userMessage: String? {
        switch self {
        case .success:        return String(localized: "이용권을 적용했어요")
        case .userCancelled:  return nil
        case .pending:        return String(localized: "결제가 보류 중이에요. 결제 수단 승인이 끝나면 자동으로 적용돼요.")
        case .failure(let r): return r
        }
    }
}

/// `SubscriptionManager.restorePurchases()` 결과.
///
/// - `restored`: 서버가 이 계정에 이용권을 붙였다.
/// - `nothingToRestore`: 이 Apple ID 에 보낼 활성 구독이 없다.
/// - `cancelled`: 사용자가 Apple ID 창을 닫았다 — 말하지 않는다.
/// - `failure`: 스토어·서버에 닿지 못했거나 서버가 거절했다(그 이유).
enum RestoreResult: Equatable {
    case restored
    /// 결제한 계정을 불러왔다 — 이 설치가 그 계정으로 옮겨 갔다(`allow_account_move`).
    case accountMoved
    case nothingToRestore
    case cancelled
    case failure(reason: String)

    var isSuccess: Bool {
        switch self {
        case .restored, .accountMoved, .nothingToRestore: return true
        case .cancelled, .failure:         return false
        }
    }

    /// 위쪽 토스트에 띄울 문장 — 안드로이드 복원 결과와 같은 말이다. 말할 것이 없으면 nil.
    var userMessage: String? { localizedUserMessage() }

    func localizedUserMessage(bundle: Bundle = .main) -> String? {
        switch self {
        case .restored:         return String(localized: "이용권을 적용했어요", bundle: bundle)
        // 안드로이드 `msg_gb_restore_account_moved` 와 같은 문장이다.
        case .accountMoved:     return String(localized: "구매한 계정을 불러왔어요. 그 계정의 이용권과 목소리를 쓸 수 있어요.", bundle: bundle)
        case .nothingToRestore: return String(localized: "복원할 구매가 없어요. 스토어 계정을 확인해 주세요.", bundle: bundle)
        case .cancelled:        return nil
        case .failure(let r):   return r
        }
    }
}
