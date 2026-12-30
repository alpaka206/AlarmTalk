import GoogleMobileAds
import SwiftUI
import UserMessagingPlatform

/// 무료 계정의 **목록 끝 배너**를 그릴지 — 순수 판정(`docs/spec/ad-rewards.md` §2-1). 안드로이드 `BannerAdGate.shows` 와 같은 표다.
///
/// 넷이 다 참이어야 한다: 서버 스위치(`banner_ads`) · 이 빌드에 배너 단위가 있다 · 구독 현황을 **이번 실행에 서버에서 받았다**
/// (디스크에서 되살린 지난 답은 세지 않는다) · 그 결과가 이용권
/// 없음이다. ⚠ **모르면 그리지 않는다** — 콜드 스타트에 세션의 옛 `plan=free` 만 보고 그리면 결제한 사람에게 광고가 번쩍인다.
enum BannerAdGate {
    static func shows(
        serverEnabled: Bool,
        configured: Bool,
        subscriptionLoaded: Bool,
        access: PaidVoiceAccess
    ) -> Bool {
        serverEnabled && configured && subscriptionLoaded && access == .notEntitled
    }

    /// 화면이 들고 있는 모델로 지금의 판정을 낸다 — 목록 끝 배너와 앱 수준 수명(`BannerAdsLifecycle`)이 같은 값을 본다.
    @MainActor
    static func live(
        auth: AuthViewModel,
        billing: BillingViewModel,
        subscriptions: SubscriptionManager,
        versionGate: AppVersionGate
    ) -> Bool {
        shows(
            serverEnabled: versionGate.bannerAdsEnabled,
            configured: AdMobConfig.current?.bannerAdUnitID != nil,
            // ⚠ `subscription != nil` 로 보지 말 것 — 디스크에서 되살린 지난 실행의 답일 수 있다(다른 기기에서 결제한 사람에게
            //   광고가 뜬다, Codex CLI 리뷰 P2). 이번 실행의 서버 답(구독 + plan)이 다 온 뒤에만 센다.
            //   StoreKit 에도 물어본 뒤다 — 결제하고 서버 검증 전에 앱을 닫았다 열면 서버는 아직 free 로 답한다(5차 리뷰).
            subscriptionLoaded: billing.entitlementSnapshotComplete && subscriptions.hasLoadedEntitlements
                && !subscriptions.purchaseStartedThisRun,
            access: PaidVoiceGate.resolve(snapshot: PaidVoiceGate.liveSnapshot(billing: billing, subscriptions: subscriptions, auth: auth))
        )
    }
}

/// 목록 끝 배너의 자리 — 알람 탭과 목소리 탭(스펙 ad-rewards §2-1). 자리마다 배너 한 장을 들고 있는다.
enum BannerSlot: CaseIterable {
    case alarms
    case voices
}

/// 자리별 배너 보관함 — 안드로이드 `BannerSlotHolder` 짝.
/// 순수 로직이다(뷰 타입을 떼어 테스트가 돈다 — `BannerSlotHolderTests`).
///
/// - **자리마다 한 장을 만들어 들고 있는다.** 탭을 옮기거나 목록이 다시 그려져도 버리지 않는다 — 돌아오면 이미 받은 광고가
///   곧바로 보인다(예전에는 그때마다 새로 만들고 처음부터 받아 "리스트 밑 광고가 늦게 뜬다", 2026-12-30 오너).
/// - **폭은 처음 만든 폭을 쓰고, 자리가 그보다 좁아질 때만 새로 만든다.** 넓어지면 그대로 두고 가운데에 놓는다.
/// - iOS 는 화면(장면)이 하나라 안드로이드의 '주인(Activity)' 축이 없다 — 앱이 사는 동안 든다.
final class BannerSlotHolder<Banner: AnyObject> {
    private struct Entry {
        let banner: Banner
        let width: CGFloat
    }

    private var entries: [BannerSlot: Entry] = [:]
    private let create: (BannerSlot, CGFloat) -> Banner
    private let destroy: (Banner) -> Void

    init(create: @escaping (BannerSlot, CGFloat) -> Banner, destroy: @escaping (Banner) -> Void) {
        self.create = create
        self.destroy = destroy
    }

    /// 그 자리의 배너 — 쓸 수 있으면 그대로, 아니면(없음·자리가 더 좁음) 옛것을 없애고 새로 만든다.
    func obtain(_ slot: BannerSlot, width: CGFloat) -> Banner {
        if let current = entries[slot], current.width <= width { return current.banner }
        if let current = entries[slot] { destroy(current.banner) }
        let banner = create(slot, width)
        entries[slot] = Entry(banner: banner, width: width)
        return banner
    }

    /// 아직 없을 때만 만든다 — 미리 받기용. 이미 있으면(목록이 먼저 정확한 폭으로 만들었다) 근사한 폭으로 갈아 치우지 않는다.
    func prefetch(_ slot: BannerSlot, width: CGFloat) {
        guard entries[slot] == nil else { return }
        _ = obtain(slot, width: width)
    }

    /// 들고 있는 배너를 모두 없앤다. 없앤 것이 있었는가.
    @discardableResult
    func release() -> Bool {
        let gone = entries.values
        entries.removeAll()
        gone.forEach { destroy($0.banner) }
        return !gone.isEmpty
    }

    /// 그 자리에 들고 있는 배너(없으면 nil).
    func current(_ slot: BannerSlot) -> Banner? { entries[slot]?.banner }

    /// 그 자리에 들고 있는 배너의 폭(없으면 nil) — 테스트가 본다.
    func width(of slot: BannerSlot) -> CGFloat? { entries[slot]?.width }
}

/// 들고 있는 배너 한 장 — 뷰와 받은 광고의 높이(오기 전·실패는 0).
final class HeldBanner {
    let view: BannerView
    var height: CGFloat = 0
    init(view: BannerView) { self.view = view }
}

/// 배너를 앱 수준에서 들고 있는 곳(스펙 ad-rewards §2-1) — 안드로이드 `BannerAds` 짝.
@MainActor
final class BannerAds: NSObject, ObservableObject {
    static let shared = BannerAds()

    /// 배너 높이 상한 — 안드로이드 `BANNER_MAX_HEIGHT_DP` 와 같은 값.
    static let maxHeight: CGFloat = 100
    /// 목록의 좌우 여백 — 알람 탭·목소리 탭 모두 20 씩이다(`AlarmsListView`·`MainTabsView` 의 `.padding(.horizontal, 20)`).
    private static let listHorizontalPadding: CGFloat = 20

    /// 조용한 동의 갱신을 거쳐 광고를 요청해도 된다고 확인했는가 — 목록 끝 배너가 이 값이 참일 때만 그린다.
    @Published private(set) var canRequest = false
    /// 높이가 바뀌거나 배너를 갈아 치울 때 오른다 — 목록이 높이를 다시 읽게 한다.
    @Published private(set) var revision = 0

    private lazy var holder = BannerSlotHolder<HeldBanner>(
        create: { [unowned self] _, width in self.makeBanner(width: width) },
        destroy: { held in
            held.view.delegate = nil
            held.view.removeFromSuperview()
        }
    )

    /// 동의를 조용히 갱신하고(양식 없음) 요청할 수 있으면 SDK 를 시작한다 — 광고는 요청하지 않는다. 겹치면 하나만 돈다.
    @discardableResult
    func prepare() async -> Bool {
        let allowed = await RewardedAds.shared.prepareForQuietAdRequest()
        if canRequest != allowed { canRequest = allowed }
        return allowed
    }

    /// 그 자리의 배너를 꺼낸다(없으면 만들어 요청을 시작한다). 갈아 치웠으면 목록이 새 배너의 높이(0)를 다시 읽게 한다.
    func obtain(_ slot: BannerSlot, width: CGFloat) -> BannerView {
        let before = holder.current(slot)
        let held = holder.obtain(slot, width: width)
        if held !== before {
            // 뷰 갱신 도중에 부를 수 있어 게시는 다음 차례로 미룬다.
            Task { @MainActor in self.revision &+= 1 }
        }
        return held.view
    }

    /// 그 자리에 받은 광고의 높이 — 오기 전·실패는 0(자리를 차지하지 않는다).
    func height(for slot: BannerSlot) -> CGFloat { holder.current(slot)?.height ?? 0 }

    /// 게이트가 열린 순간 두 자리의 첫 요청을 시작한다 — 목록이 그려지기를 기다리지 않는다.
    func prefetchAll() {
        let width = Self.prefetchWidth()
        guard width > 0 else { return }
        BannerSlot.allCases.forEach { holder.prefetch($0, width: width) }
    }

    /// 들고 있는 배너를 모두 없앤다 — 게이트가 닫힐 때(결제·로그아웃·계정 전환·스위치 꺼짐).
    func release() {
        if holder.release() { revision &+= 1 }
    }

    /// 목록 폭의 근사값 — 창 폭에서 목록 좌우 여백을 뺀다. 자리가 더 좁으면 폭 규칙이 다시 만든다.
    private static func prefetchWidth() -> CGFloat {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let windows = scenes.flatMap(\.windows)
        guard let window = windows.first(where: \.isKeyWindow) ?? windows.first else { return 0 }
        return floor(window.bounds.width - 2 * listHorizontalPadding)
    }

    private func makeBanner(width: CGFloat) -> HeldBanner {
        let view = BannerView(adSize: inlineAdaptiveBanner(width: width, maxHeight: Self.maxHeight))
        view.adUnitID = AdMobConfig.current?.bannerAdUnitID
        view.rootViewController = RewardedAds.topViewController()
        view.delegate = self
        // 자동 새로고침(AdMob 콘솔 설정)은 그대로 둔다 — 한 번 요청하면 SDK 가 이어서 바꿔 단다.
        view.load(Request())
        return HeldBanner(view: view)
    }

    private func held(for view: BannerView) -> HeldBanner? {
        BannerSlot.allCases.lazy.compactMap { self.holder.current($0) }.first { $0.view === view }
    }
}

// 콜백은 SDK 가 메인 스레드에서 부른다(헤더의 `NS_SWIFT_UI_ACTOR`) — 이 클래스의 격리와 같다.
extension BannerAds: BannerViewDelegate {
    func bannerViewDidReceiveAd(_ bannerView: BannerView) {
        // 없앤 뒤에 늦게 온 답은 버린다.
        guard let held = held(for: bannerView) else { return }
        held.height = cgSize(for: bannerView.adSize).height
        revision &+= 1
    }

    func bannerView(_ bannerView: BannerView, didFailToReceiveAdWithError error: Error) {
        AlarmTalkLog.logger.warning("BannerAds load failed: \(String(describing: error), privacy: .public)")
        guard let held = held(for: bannerView) else { return }
        held.height = 0
        revision &+= 1
    }
}

/// 배너의 앱 수준 수명(스펙 ad-rewards §2-1) — 안드로이드 `BannerAdsLifecycle` 짝.
/// 붙이는 자리는 `RootView` 하나다.
///
/// - `warmUpAllowed`(로그인하고 약관 동의를 지났다)이면 앱 시작 직후 동의 갱신 + SDK 시작을 미리 해 둔다 — 구독 답을 기다리는
///   것과 나란히. 결제한 것이 확실한 계정(지금 판정이 유료)은 하지 않는다. 광고는 요청하지 않는다.
/// - 게이트(`BannerAdGate.live`)가 참이 되는 순간 두 자리의 첫 요청을 시작한다.
/// - 게이트가 닫히거나 계정이 바뀌면 들고 있는 배너를 모두 없앤다 — 다음 계정이 앞 계정의 배너를 물려받지 않는다.
struct BannerAdsLifecycle: ViewModifier {
    let warmUpAllowed: Bool

    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var billing: BillingViewModel
    @EnvironmentObject private var subscriptions: SubscriptionManager
    @EnvironmentObject private var versionGate: AppVersionGate

    private var gateOpen: Bool {
        auth.session != nil
            && BannerAdGate.live(auth: auth, billing: billing, subscriptions: subscriptions, versionGate: versionGate)
    }

    private var warmUp: Bool {
        warmUpAllowed && auth.session != nil && AdMobConfig.current?.bannerAdUnitID != nil
            && PaidVoiceGate.resolve(snapshot: PaidVoiceGate.liveSnapshot(billing: billing, subscriptions: subscriptions, auth: auth))
                != .entitled
    }

    func body(content: Content) -> some View {
        content
            .task(id: warmUp) {
                if warmUp { await BannerAds.shared.prepare() }
            }
            .task(id: "\(gateOpen)|\(auth.session?.user.id ?? "-")") {
                guard gateOpen, await BannerAds.shared.prepare(), !Task.isCancelled else { return }
                BannerAds.shared.prefetchAll()
            }
            .onChange(of: gateOpen) { _, open in
                if !open { BannerAds.shared.release() }
            }
            .onChange(of: auth.session?.user.id) { _, _ in
                BannerAds.shared.release()
            }
    }
}


/// 목록 끝의 적응형 배너 한 장 — 그릴지까지 스스로 정한다(부르는 쪽은 자리만 준다).
///
/// - **배너는 자리마다 앱이 들고 있다**(`BannerAds`) — 이 뷰가 사라질 때 버리지 않고 부모에서 떼기만 한다. 다시 그려지면 같은
///   뷰를 붙인다(이미 받은 광고가 곧바로 보인다). 없애는 것은 `BannerAdsLifecycle` 이다.
/// - **동의 양식을 여기서 띄우지 않는다.** 목록을 보다가 양식이 튀어나오면 안 된다 — 동의 정보만 조용히 갱신하고
///   `canRequestAds` 가 거짓이면 요청하지 않는다. 양식은 보상형 광고를 고른 순간과 동의 내역 화면이 띄운다(`RewardedAds`).
/// - **광고가 실제로 올 때까지 자리를 차지하지 않는다**(높이 0) — 재고가 없을 때 빈 상자가 남지 않는다.
/// - ATT 는 묻지 않는다(스펙 §5 — 보상형과 같다).
struct ListEndBannerAd: View {
    let slot: BannerSlot

    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var billing: BillingViewModel
    @EnvironmentObject private var subscriptions: SubscriptionManager
    @EnvironmentObject private var versionGate: AppVersionGate
    @ObservedObject private var ads = BannerAds.shared

    private var shows: Bool {
        BannerAdGate.live(auth: auth, billing: billing, subscriptions: subscriptions, versionGate: versionGate)
    }

    var body: some View {
        if shows, AdMobConfig.current?.bannerAdUnitID != nil {
            GeometryReader { proxy in
                if ads.canRequest, proxy.size.width > 0 {
                    HeldBannerRepresentable(slot: slot, width: floor(proxy.size.width), revision: ads.revision)
                }
            }
            .frame(height: ads.height(for: slot))
            .frame(maxWidth: .infinity)
            .task {
                // 보통은 앱 시작 때 이미 끝나 있다 — 그때는 저장된 동의만 읽고 곧바로 돌아온다.
                await ads.prepare()
            }
        }
    }
}

/// 들고 있는 배너를 붙이는 그릇 — 사라질 때 배너를 떼기만 한다(버리지 않는다).
private struct HeldBannerRepresentable: UIViewRepresentable {
    let slot: BannerSlot
    let width: CGFloat
    /// 배너를 갈아 치웠으면 다시 붙이게 하는 열쇠(`BannerAds.revision`).
    let revision: Int

    func makeUIView(context: Context) -> BannerHostView { BannerHostView() }

    func updateUIView(_ host: BannerHostView, context: Context) {
        host.attach(BannerAds.shared.obtain(slot, width: width))
    }

    static func dismantleUIView(_ host: BannerHostView, coordinator: ()) {
        host.detach()
    }
}

/// 배너 하나를 가운데에 붙이는 뷰. 배너가 자리보다 좁으면(처음 만든 폭이 더 좁았다) 가운데에 놓는다.
final class BannerHostView: UIView {
    private weak var banner: BannerView?

    func attach(_ newBanner: BannerView) {
        if banner !== newBanner { detach() }
        if newBanner.superview !== self {
            newBanner.removeFromSuperview()
            addSubview(newBanner)
        }
        banner = newBanner
        newBanner.rootViewController = RewardedAds.topViewController()
        setNeedsLayout()
    }

    /// 지금 이 그릇에 붙어 있을 때만 뗀다 — 다른 그릇이 이미 가져갔으면 건드리지 않는다.
    func detach() {
        if let banner, banner.superview === self { banner.removeFromSuperview() }
        banner = nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let banner else { return }
        let width = min(cgSize(for: banner.adSize).width, bounds.width)
        banner.frame = CGRect(x: ((bounds.width - width) / 2).rounded(), y: 0, width: width, height: bounds.height)
    }
}
