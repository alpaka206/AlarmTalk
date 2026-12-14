import SwiftUI

/// 알람 목록의 '내 목소리 녹음' 안내 카드를 그릴지 — 순수 판정(`docs/spec/voice-and-message.md` §4-1 「미리듣기로 가는 입구」).
/// 안드로이드 `VoicePreviewEntryGate.shows` 와 같은 표다.
///
/// - **무료가 확인된 계정만.** 응답 전의 기본값을 '무료' 로 읽지 않는다(배너와 같은 신호 — `BannerAdGate`).
/// - **알람이 하나라도 있을 때만.** 첫 알람 전에는 빈 상태 카드 하나만 말한다.
/// - 내 목소리가 있으면, 목소리 목록을 아직 못 받았으면(모른다) 그리지 않는다. 저장 전 초안은 보지 않는다 — 초안이 있는
///   사람이 누르면 목소리 탭에서 이어 간다.
/// - 한 번 닫으면 그 계정에 다시 그리지 않는다.
enum VoicePreviewEntryGate {
    static func shows(
        confirmedFree: Bool,
        voicesLoaded: Bool,
        hasOwnVoice: Bool,
        hasAnyAlarm: Bool,
        dismissed: Bool
    ) -> Bool {
        confirmedFree && voicesLoaded && !hasOwnVoice && hasAnyAlarm && !dismissed
    }
}

/// 알람 행 뒤, 배너 앞에 놓이는 안내 카드 — 그릴지까지 스스로 정한다(부르는 쪽은 자리와 알람 유무만 준다).
struct VoicePreviewEntryCard: View {
    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var socialFeatures: SocialFeatureViewModel
    @EnvironmentObject private var subscriptions: SubscriptionManager
    @EnvironmentObject private var voiceStudio: VoiceStudioViewModel
    @Environment(\.voiceAlarmTheme) private var theme

    let hasAnyAlarm: Bool
    let onOpen: () -> Void

    @State private var dismissed = false

    private var userID: String? { auth.session?.user.id }

    private var shows: Bool {
        VoicePreviewEntryGate.shows(
            // 무료 확인은 배너와 같은 신호다 — 이번 실행의 서버·스토어 답만 센다(`ListEndBannerAd.shows` 주석).
            confirmedFree: socialFeatures.entitlementSnapshotComplete && subscriptions.hasLoadedEntitlements
                && !subscriptions.purchaseStartedThisRun
                && PaidVoiceGate.resolve(snapshot: PaidVoiceGate.liveSnapshot(
                    subscriptionResponse: socialFeatures.subscription,
                    storeTier: subscriptions.currentTier,
                    user: auth.session?.user
                )) == .notEntitled,
            // 목록은 번들 기본 목소리로 시작한다 — 비어 있지 않다고 받은 것이 아니다. 이번 실행에 서버가 확정해 준 목록만 센다.
            voicesLoaded: voiceStudio.accessibleVoicesAreAuthoritative,
            hasOwnVoice: voiceStudio.profiles.contains { $0.isSystem != true },
            hasAnyAlarm: hasAnyAlarm,
            dismissed: dismissed || DefaultVoicePreferenceStore().isPreviewCardDismissed(userID: userID)
        )
    }

    var body: some View {
        if shows {
            HStack(alignment: .center, spacing: 12) {
                Button {
                    FirstRunSignals.record("voice_preview_card_opened", userID: userID)
                    onOpen()
                } label: {
                    HStack(alignment: .center, spacing: 12) {
                        Image(systemName: "mic")
                            .font(.system(size: 20, weight: .medium))
                            .foregroundStyle(theme.palette.primary)
                            .frame(width: 24, height: 24)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(String(localized: "내 목소리를 녹음해 봐요"))
                                .font(theme.typography.titleMedium)
                                .foregroundStyle(theme.palette.onSurface)
                            // 결제 조건을 녹음 **전에** 말한다 — 저장하는 순간에야 알면 허탕으로 읽힌다.
                            Text(String(localized: "한 문장은 결제 없이 듣지만 알람 저장은 플러스가 필요해요."))
                                .font(theme.typography.bodyMedium)
                                .foregroundStyle(theme.palette.onSurfaceVariant)
                                .multilineTextAlignment(.leading)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleButtonStyle(scale: 0.97))

                Button {
                    FirstRunSignals.record("voice_preview_card_dismissed", userID: userID)
                    DefaultVoicePreferenceStore().markPreviewCardDismissed(userID: userID)
                    dismissed = true
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(theme.palette.onSurfaceVariant)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "안내 닫기"))
            }
            .padding(.leading, 16)
            .padding(.trailing, 4)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .background(
                theme.palette.surface,
                in: RoundedRectangle(cornerRadius: theme.shapes.vocaCard, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: theme.shapes.vocaCard, style: .continuous)
                    .stroke(theme.palette.cardBorder, lineWidth: 1)
            )
            // ⚠ '화면에 보였다' 가 아니다 — 목록 끝이라 스크롤해야 보일 수 있다. 그릴 조건이 맞아 목록에 놓였다는 뜻이다.
            .onAppear { FirstRunSignals.record("voice_preview_card_offered", userID: userID) }
        }
    }
}
