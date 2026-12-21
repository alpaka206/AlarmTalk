import SwiftUI

/// **기본 목소리 교체가 아직 안 끝났을 때** 앱 진입을 막는 화면(2026-09-03 지시).
///
/// 교체 회차에는 순서가 있다 — **다 받고 → 다 묶고 → 그 다음에 지운다.** 중간 상태로 앱을
/// 쓰면 알람이 **이름은 새 이름인데 소리는 옛 목소리**로 울 수 있어서, 남은 것이 있으면
/// 막고 다시 시도하게 한다. 삭제 실패는 막지 않는다 — 그때는 교체가 이미 끝나 있다.
///
/// 판정과 기본값은 `StockReplacementStatus` 주석 참조 — **기본값은 막지 않는 쪽**이다.
/// Android `ui/app/StockReplacementScreen.kt` 의 1:1 포팅.
struct StockReplacementView: View {
    @Environment(\.voiceAlarmTheme) private var theme
    let working: Bool
    let onRetry: () -> Void

    /// 받은 개수 / 받아야 할 개수. 교체도 결국 '기본 목소리 클립을 다시 받는 일' 이라
    /// 받기 화면·알람 관문과 **같은 값**을 쓴다(2026-09-17 지시: 여기에도 퍼센트를 보여 준다).
    @State private var progress: (done: Int, total: Int)?

    private var percentLabel: String? {
        guard let progress, progress.total > 0 else { return nil }
        return "\(ClipReadiness.percent(done: progress.done, total: progress.total))%"
    }

    var body: some View {
        BlockingScreen(
            systemImage: "arrow.down.circle",
            tint: theme.palette.primary,
            title: "목소리를 새로 받고 있어요",
            message: "기본 목소리가 바뀌어서 알람에 쓸 음성을 다시 받는 중이에요. 다 받아야 알람이 새 목소리로 울려요.\n\n네트워크가 불안정하면 멈출 수 있어요. 그럴 때는 아래 버튼을 눌러 주세요."
        ) {
            if let percentLabel {
                Spacer().frame(height: 12)
                Text(percentLabel)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(theme.palette.primary)
                    .monospacedDigit()
                    .contentTransition(.numericText())
                    .animation(.easeInOut(duration: 0.2), value: percentLabel)
            }
        } actions: {
            Button(action: onRetry) {
                HStack(spacing: 10) {
                    if working {
                        ProgressView()
                            .progressViewStyle(.circular)
                            .tint(.white)
                    }
                    Text(working ? String(localized: "받는 중…") : String(localized: "다시 시도"))
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity, minHeight: 50)
            }
            .buttonStyle(.borderedProminent)
            .tint(theme.palette.primary)
            .disabled(working)
        }
        // 받는 동안 값이 움직인다(`ClipPreparationView` 와 같은 주기).
        // ⚠ **여기서 부르는 것이 값싸야 이 주기가 성립한다.** 한때 이 한 줄이 캐시 디렉터리를
        // 클립 수 × 2 번 훑었고(76클립이면 152회), 그게 2초마다 **메인 액터에서** 돌았다.
        // 지금은 한 번 물을 때 전량 스캔이 한 번이다(`AudioCacheStore.missingOrStaleCacheKeys`).
        // 진행률이 보는 값을 늘릴 때는 그 함수에 얹을 것 — 여기서 클립마다 캐시를 묻지 말 것.
        .task {
            while !Task.isCancelled {
                progress = await StockClipPrefetcher.progressOffMain()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }
}

#if DEBUG
#Preview("StockReplacement (idle)") {
    StockReplacementView(working: false, onRetry: {})
        .voiceAlarmPreviewEnvironment()
}

#Preview("StockReplacement (working)") {
    StockReplacementView(working: true, onRetry: {})
        .voiceAlarmPreviewEnvironment()
}
#endif
