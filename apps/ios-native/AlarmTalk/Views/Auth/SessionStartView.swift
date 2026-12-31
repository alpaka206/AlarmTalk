import SwiftUI

/// **시작 화면** — 세션이 없을 때(처음 실행·데이터 삭제 직후) 설치 식별자로 세션을 받는 동안 그린다
/// (`AuthViewModel.ensureSession`, 로그인 화면은 2026-12-30 에 없앴다 — `docs/spec/session-and-auth.md` 「로그인 없음」).
/// 받는 중이면 스피너, 받지 못했으면(오프라인·서버 오류) 이유와 '다시 시도' — **막다른 화면이 되지 않게.** 받으면 약관
/// 동의(서버가 `collect` 를 주면) → 홈이다. 앱이 다시 앞으로 와도 한 번 더 받는다(`AlarmTalkApp` 의 전경 복귀).
///
/// 데이터 삭제 뒤 새 계정을 못 받았으면 이 화면으로 온다 — 그 안내(`accountResetNotice`)를 위쪽 토스트로 띄운다.
/// 로딩 모양은 동의 확인 로딩(`RootView`)과 같다 — 시작 → 동의로 넘어갈 때 화면이 바뀌어 보이지 않게.
/// 안드로이드 `ui/auth/AuthChrome.kt` 의 `InstallSessionStartScreen` 과 같다.
struct SessionStartView: View {
    @Environment(\.voiceAlarmTheme) private var theme
    @EnvironmentObject private var auth: AuthViewModel

    var body: some View {
        AuthBackdrop {
            Group {
                if let failure = previewFailure ?? auth.sessionStartFailure {
                    VStack(spacing: 24) {
                        Text(failure)
                            .font(theme.typography.bodyLarge)
                            .foregroundStyle(AuthSceneColors.text)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                        GradientCta(
                            title: "다시 시도",
                            busyTitle: "다시 시도 중",
                            loading: auth.isStartingSession,
                            action: { Task { await auth.ensureSession() } }
                        )
                    }
                    .frame(maxWidth: 420)
                } else {
                    ProgressView()
                        .progressViewStyle(.circular)
                        .tint(AuthSceneColors.accent)
                }
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .authToast(message: auth.accountResetNotice, style: .success) { auth.accountResetNotice = nil }
        .task {
            // 화면 확인 모드는 서버 없이 돈다 — 받지 않는다.
            guard previewFailure == nil, AuthViewModel.startsSessionAutomatically else { return }
            await auth.ensureSession()
        }
    }

    /// DEBUG 화면 확인용 — `-UIPreviewStartScreen failure` 면 서버 없이 실패 상태를 그린다.
    private var previewFailure: String? {
        UIPreviewSeed.startScreen == "failure" ? AuthViewModel.sessionStartFailedMessage : nil
    }
}

#if DEBUG
#Preview("SessionStart") {
    SessionStartView()
        .voiceAlarmPreviewEnvironment()
}
#endif
