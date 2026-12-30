#if DEBUG
import SwiftUI

/// SwiftUI Preview 전용 ViewModel 더미 헬퍼.
///
/// production 코드 흐름에는 절대 영향을 주지 않도록 `#if DEBUG` 가드 안에서만
/// 컴파일된다. 각 ViewModel 은 default-arg init 으로 만들 수 있으므로 Preview 에서는
/// 단순 빈 인스턴스를 돌려준다. 추후 더미 데이터가 필요한 경우 본 파일에서만
/// 셋업하면 된다.
extension AuthViewModel {
    static var preview: AuthViewModel { AuthViewModel() }
}

extension AlarmKitViewModel {
    static var preview: AlarmKitViewModel { AlarmKitViewModel() }
}

extension VoiceStudioViewModel {
    static var preview: VoiceStudioViewModel { VoiceStudioViewModel() }
}

extension BillingViewModel {
    static var preview: BillingViewModel { BillingViewModel() }
}

extension LocalAlarmStore {
    static var preview: LocalAlarmStore { LocalAlarmStore() }
}

extension SubscriptionManager {
    static var preview: SubscriptionManager {
        SubscriptionManager(api: AlarmTalkAPI.shared, authProvider: { nil })
    }
}

extension AppVersionGate {
    static var preview: AppVersionGate { AppVersionGate() }
}

extension HolidayStore {
    static var preview: HolidayStore { HolidayStore() }
}

/// 한 곳에서 본 앱이 환경에 주입하는 ViewModel 을 모두 attach 해 주는 헬퍼 modifier.
struct PreviewEnvironment: ViewModifier {
    func body(content: Content) -> some View {
        // 관측하는 길(`environmentObject`)과 관측하지 않는 길(`AppActionObjects`)이 **같은 인스턴스**를 건네게 한 번만 만든다.
        let alarmKit = AlarmKitViewModel.preview
        let voiceStudio = VoiceStudioViewModel.preview
        let billing = BillingViewModel.preview
        let subscriptions = SubscriptionManager.preview
        let prefetcher = StockClipPrefetcher()
        return content
            .environmentObject(AuthViewModel.preview)
            .environmentObject(alarmKit)
            .environmentObject(voiceStudio)
            .environmentObject(billing)
            .environmentObject(LocalAlarmStore.preview)
            .environmentObject(subscriptions)
            .environmentObject(AppVersionGate.preview)
            .environmentObject(HolidayStore.preview)
            .environmentObject(prefetcher)
            .environment(\.appActionObjects, AppActionObjects(
                alarmKit: alarmKit,
                voiceStudio: voiceStudio,
                billing: billing,
                subscriptions: subscriptions,
                stockClipPrefetcher: prefetcher
            ))
    }
}

extension View {
    /// Preview 에서 본 앱과 동일한 ViewModel 을 한 줄로 주입.
    func voiceAlarmPreviewEnvironment() -> some View {
        modifier(PreviewEnvironment())
    }
}
#endif
