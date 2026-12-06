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
}

/// 목록 끝의 적응형 배너 한 장 — 그릴지까지 스스로 정한다(부르는 쪽은 자리만 준다).
///
/// - **동의 양식을 여기서 띄우지 않는다.** 목록을 보다가 양식이 튀어나오면 안 된다 — 동의 정보만 조용히 갱신하고
///   `canRequestAds` 가 거짓이면 요청하지 않는다. 양식은 보상형 광고를 고른 순간과 동의 내역 화면이 띄운다(`RewardedAds`).
/// - **광고가 실제로 올 때까지 자리를 차지하지 않는다**(높이 0) — 재고가 없을 때 빈 상자가 남지 않는다.
/// - ATT 는 묻지 않는다(스펙 §5 — 보상형과 같다).
struct ListEndBannerAd: View {
    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var socialFeatures: SocialFeatureViewModel
    @EnvironmentObject private var subscriptions: SubscriptionManager
    @EnvironmentObject private var versionGate: AppVersionGate

    /// 배너 높이 상한 — 안드로이드 `BANNER_MAX_HEIGHT_DP` 와 같은 값.
    static let maxHeight: CGFloat = 100

    @State private var canRequest = false
    @State private var loadedHeight: CGFloat = 0

    private var shows: Bool {
        BannerAdGate.shows(
            serverEnabled: versionGate.bannerAdsEnabled,
            configured: AdMobConfig.current?.bannerAdUnitID != nil,
            // ⚠ `subscription != nil` 로 보지 말 것 — 디스크에서 되살린 지난 실행의 답일 수 있다(다른 기기에서 결제한 사람에게
            //   광고가 뜬다, Codex CLI 리뷰 P2). 이번 실행의 서버 답(구독 + plan)이 다 온 뒤에만 센다.
            //   StoreKit 에도 물어본 뒤다 — 결제하고 서버 검증 전에 앱을 닫았다 열면 서버는 아직 free 로 답한다(5차 리뷰).
            subscriptionLoaded: socialFeatures.entitlementSnapshotComplete && subscriptions.hasLoadedEntitlements
                && !subscriptions.purchaseStartedThisRun,
            access: PaidVoiceGate.resolve(snapshot: PaidVoiceGate.liveSnapshot(
                subscriptionResponse: socialFeatures.subscription,
                storeTier: subscriptions.currentTier,
                user: auth.session?.user
            ))
        )
    }

    var body: some View {
        if shows, let unitID = AdMobConfig.current?.bannerAdUnitID {
            GeometryReader { proxy in
                if canRequest, proxy.size.width > 0 {
                    BannerAdRepresentable(unitID: unitID, width: proxy.size.width, loadedHeight: $loadedHeight)
                }
            }
            .frame(height: loadedHeight)
            .frame(maxWidth: .infinity)
            .task {
                canRequest = await RewardedAds.shared.prepareForQuietAdRequest()
            }
        }
    }
}

private struct BannerAdRepresentable: UIViewRepresentable {
    let unitID: String
    let width: CGFloat
    @Binding var loadedHeight: CGFloat

    func makeCoordinator() -> Coordinator { Coordinator(loadedHeight: $loadedHeight) }

    func makeUIView(context: Context) -> BannerView {
        let view = BannerView(adSize: inlineAdaptiveBanner(width: width, maxHeight: ListEndBannerAd.maxHeight))
        view.adUnitID = unitID
        view.rootViewController = RewardedAds.topViewController()
        view.delegate = context.coordinator
        view.load(Request())
        return view
    }

    func updateUIView(_ uiView: BannerView, context: Context) {}

    final class Coordinator: NSObject, BannerViewDelegate {
        private let loadedHeight: Binding<CGFloat>
        init(loadedHeight: Binding<CGFloat>) { self.loadedHeight = loadedHeight }

        func bannerViewDidReceiveAd(_ bannerView: BannerView) {
            let height = cgSize(for: bannerView.adSize).height
            Task { @MainActor in loadedHeight.wrappedValue = height }
        }

        func bannerView(_ bannerView: BannerView, didFailToReceiveAdWithError error: Error) {
            AlarmTalkLog.logger.warning("BannerAds load failed: \(String(describing: error), privacy: .public)")
            Task { @MainActor in loadedHeight.wrappedValue = 0 }
        }
    }
}
