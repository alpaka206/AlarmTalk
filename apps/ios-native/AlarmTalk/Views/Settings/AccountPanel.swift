import SwiftUI

/// 데이터 카드 — 데이터 삭제 하나(2026-12-30 로그인 없음 — 로그아웃은 없다). 닉네임은 2026-10-29 에 없앴다.
///
/// 부모(SettingsView)는 삭제가 끝나 계정이 바뀌면 시트를 닫는 책임만 `onAccountReset` 콜백으로 받는다.
/// 안드로이드 `ui/settings/SettingsScreen.kt` 의 데이터 카드와 같다.
struct AccountPanel: View {
    @EnvironmentObject private var auth: AuthViewModel
    let user: AuthUser
    let onAccountReset: () -> Void
    @State private var deleteConfirming = false
    /// 삭제 신청을 보내는 중 — 그 행만 스피너 + '삭제 중' 이다. 잠금은 `auth.isBusy` 다(다른 계정 일이 도는 동안에도 신청이
    /// 끼어들지 않게) — 스피너까지 `isBusy` 로 띄우면 이 행이 시작하지 않은 일에도 '삭제 중' 이라고 한다.
    @State private var deletionRunning = false
    @Environment(\.voiceAlarmTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // ⚠ **행을 빨갛게 칠하지 말 것**(2026-08-17 지시 "굳이 밖에서부터 강조를 해야 해?"). 이 행은 문일 뿐이고,
            // 되돌릴 수 없는 일은 아래 알럿의 `role: .destructive` 액션에서 벌어진다.
            // 신청이 도는 동안(`auth.isBusy`)에는 행을 잠그고 꺾쇠 자리에 진행 표시를 그린다 — 시스템 알럿은 누르는 순간 닫혀
            // 진행을 보일 자리가 없다.
            SettingsValueButton(
                label: "데이터 삭제",
                showsProgress: deletionRunning,
                progressLabel: "삭제 중",
                action: { deleteConfirming = true }
            )
            .disabled(auth.isBusy)
            // 삭제 신청 실패 — 알럿은 이미 닫혔으니 그 행 아래에 빨간 글자로 남긴다(다시 신청하면 지운다).
            if let message = auth.actionErrorMessage(for: .accountDeletion) {
                Text(message)
                    .font(theme.typography.bodySmall)
                    .foregroundStyle(theme.palette.error)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.bottom, 10)
            }
        }
        .settingsCard(title: String(localized: "데이터"))
        // ⚠ **확인형 모달은 시스템 `.alert` 다.** 서버는 30일 유예 뒤 영구 삭제한다 — 즉시 삭제가 아니라는 것과 되돌릴 수
        // 없다는 것을 문구가 함께 말한다(안드로이드 `hs_delete_account_body` 와 같은 문장).
        .alert(String(localized: "데이터를 모두 삭제할까요?"), isPresented: $deleteConfirming) {
            Button(String(localized: "삭제"), role: .destructive) {
                Task {
                    deletionRunning = true
                    defer { deletionRunning = false }
                    let before = auth.session?.user.id
                    await auth.requestAccountDeletion()
                    if auth.session?.user.id != before { onAccountReset() }
                }
            }
            Button(String(localized: "취소"), role: .cancel) {}
        } message: {
            Text(String(localized: "이 기기의 알람과 목소리, 설정이 지워지고 처음부터 다시 시작해요. 서버의 데이터는 30일 뒤에 영구 삭제되고 되돌릴 수 없어요."))
        }
    }
}

#if DEBUG
private struct AccountPanelPreviewHost: View {
    var body: some View {
        VStack(spacing: 16) {
            AccountPanel(
                user: AuthUser(id: "u1", plan: "free"),
                onAccountReset: {}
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
