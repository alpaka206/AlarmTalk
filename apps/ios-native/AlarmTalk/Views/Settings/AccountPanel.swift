import SwiftUI

/// 계정 카드 — 로그아웃 · 회원 탈퇴(2026-12-06 에 더보기 탭에서 옮겼다). 닉네임은 2026-10-29 에 없앴다(오너 — 혼자 쓰는 앱이라 부를 이름이 필요 없다).
///
/// ContentView 의 settingsSheet 내 "계정" 섹션을 빼낸 것. 부모(SettingsView)는
/// 로그아웃 시 시트를 닫는 책임만 onSignOut 콜백으로 받는다.
struct AccountPanel: View {
    @EnvironmentObject private var auth: AuthViewModel
    let user: AuthUser
    let onSignOut: () -> Void
    @State private var logoutConfirming = false
    @State private var deleteConfirming = false
    /// 탈퇴 신청을 보내는 중 — 그 행만 스피너 + '탈퇴 신청 중' 이다. 잠금은 지금처럼 `auth.isBusy` 다(다른 계정 일이 도는
    /// 동안에도 신청이 끼어들지 않게) — 스피너까지 `isBusy` 로 띄우면 이 행이 시작하지 않은 일에도 '탈퇴 신청 중' 이라고 한다.
    @State private var deletionRunning = false
    @Environment(\.voiceAlarmTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // ⚠ **즉시 로그아웃하지 않는다.** 누르는 순간 나가지면 잘못 눌렀을 때 되돌릴 수 없다(안드로이드
            // `SettingsScreen` 도 확인을 먼저 띄운다).
            // ⚠ **행을 빨갛게 칠하지 말 것**(2026-08-17 지시 "굳이 밖에서부터 강조를 해야 해?"). 이 행은 문일 뿐이고,
            // 되돌릴 수 없는 일은 아래 알럿의 `role: .destructive` 액션에서 벌어진다(안드로이드 로그아웃 행도 같다).
            // 행 모양은 공용 `SettingsValueButton` 이다 — 직접 만들던 때는 `.contentShape` 가 빠져 글자만 눌렸다.
            SettingsValueButton(label: "로그아웃") {
                logoutConfirming = true
            }
            // 좌우 8·위아래 4 들인 선 — 안드로이드 `SettingsScreen` 계정 카드의 로그아웃·회원 탈퇴 사이 `HorizontalDivider` 와 같다.
            SettingsDivider()
            // 회원 탈퇴는 로그아웃과 한 카드에 둔다(2026-12-06 오너 — 더보기 탭 바깥에 두지 않는다). 이 행도 문이다 — 빨갛게
            // 칠하지 않는다. 확인 알럿의 [탈퇴] 만 빨강이다.
            // 신청이 도는 동안(`auth.isBusy`)에는 행을 잠그고 꺾쇠 자리에 진행 표시를 그린다 — 시스템 알럿은 누르는 순간 닫혀
            // 진행을 보일 자리가 없다.
            SettingsValueButton(
                label: "회원 탈퇴",
                showsProgress: deletionRunning,
                progressLabel: "탈퇴 신청 중",
                action: { deleteConfirming = true }
            )
            .disabled(auth.isBusy)
            // 탈퇴 신청 실패 — 알럿은 이미 닫혔으니 그 행 아래에 빨간 글자로 남긴다(다시 신청하면 지운다).
            if let message = auth.actionErrorMessage(for: .accountDeletion) {
                Text(message)
                    .font(theme.typography.bodySmall)
                    .foregroundStyle(theme.palette.error)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.bottom, 10)
            }
        }
        .settingsCard(title: String(localized: "계정"))
        // ⚠ **확인형 모달은 시스템 `.alert` 다.** 예전에는 커스텀 시트였고, 안드로이드에
        // 없는 부제·아이콘 카드에 **금지된 상시 카운터(N/30)** 까지 달려 있었다.
        // CLAUDE.md: "항상 켜진 카운터는 넘기 전까진 알려 줄 게 없어 두지 않는다."
        .alert(String(localized: "로그아웃할까요?"), isPresented: $logoutConfirming) {
            Button(String(localized: "취소"), role: .cancel) { }
            Button(String(localized: "로그아웃"), role: .destructive) {
                auth.signOutExplicitly()
                onSignOut()
            }
        }
        // 30일 유예 탈퇴. 즉시 삭제가 아니라는 것을 문구가 분명히 말해야 한다.
        .alert(String(localized: "정말 탈퇴할까요?"), isPresented: $deleteConfirming) {
            Button(String(localized: "탈퇴"), role: .destructive) {
                Task {
                    deletionRunning = true
                    defer { deletionRunning = false }
                    await auth.requestAccountDeletion()
                }
            }
            Button(String(localized: "취소"), role: .cancel) {}
        } message: {
            Text(String(localized: "30일 뒤에 계정과 모든 데이터가 영구 삭제돼요. 그 전에 다시 로그인하면 탈퇴를 취소할 수 있어요."))
        }
    }
}

#if DEBUG
private struct AccountPanelPreviewHost: View {
    var body: some View {
        VStack(spacing: 16) {
            AccountPanel(
                user: AuthUser(
                    id: "u1",
                    email: "preview@alarmtalk.app",
                    plan: "free"
                ),
                onSignOut: {}
            )
        }
        .padding()
    }
}

#Preview("AccountPanel (light)") {
    AccountPanelPreviewHost()
        .voiceAlarmPreviewEnvironment()
}

#Preview("AccountPanel (dark)") {
    AccountPanelPreviewHost()
        .preferredColorScheme(.dark)
        .voiceAlarmPreviewEnvironment()
}
#endif
