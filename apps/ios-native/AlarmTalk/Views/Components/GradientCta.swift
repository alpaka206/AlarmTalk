import SwiftUI

/// 인증 화면군의 **주 버튼** — 하늘색 바탕(`AuthSceneColors.accent`)에 남색 글씨(`onAccent`).
///
/// ⚠ **2026-11-16 에 그라데이션을 걷었다**(오너, 캔버스 '고르기 · 업데이트 버튼' B안). 파랑→하늘 그라데이션에 흰 글씨는
/// 글자가 놓인 가운데 대비가 3:1 정도였다(오른쪽 끝 2.3:1). 이름은 옛 그대로 둔다.
///
/// 안드로이드 `ui/auth/LandingScreen.kt` 의 `GradientCta`. 랜딩('시작하기')·
/// 로그인/가입·약관 동의·비밀번호 재설정 네 화면이 같은 버튼을 쓴다.
///
/// ⚠ **`.borderedProminent` 로 되돌리지 말 것.** 인증 배경은 고정 다크라 테마 primary
/// (라이트 #175FB0 / 다크 #A6D2FF)를 tint 로 쓰면 두 앱이 완전히 다른 버튼이 된다 —
/// 안드로이드는 언제나 파랑→하늘 그라데이션이다.
struct GradientCta: View {
    @Environment(\.voiceAlarmTheme) private var theme

    // ⚠ **`String` 으로 되돌리지 말 것 — 번역이 죽는다.**
    // SwiftUI 는 `Text("리터럴")` 만 String Catalog 키로 잡고, `Text(변수)` 는
    // 로컬라이즈하지 않는다. 라벨을 `String` 으로 받으면 호출부가 리터럴을 줘도
    // 여기서 변수가 되어 카탈로그를 못 탄다 — 실제로 en 기기 로그인 화면이
    // 제목·부제만 영어고 **버튼은 '로그인' 인 채**였다(2026-08-10 시뮬레이터 확인).
    let title: LocalizedStringKey
    /// 도는 동안 스피너 옆에 보일 진행 문구(「로그인」 → 「로그인 중」). `loading` 을 켜는 자리는 반드시 넘긴다.
    var busyTitle: LocalizedStringKey? = nil
    var enabled: Bool = true
    var loading: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            BusyButtonLabel(
                title: Text(title),
                busyTitle: busyTitle.map { Text($0) },
                busy: loading,
                spinnerTint: AuthSceneColors.onAccent
            )
            .font(theme.typography.titleMedium)
            .fontWeight(.bold)
            .foregroundStyle(AuthSceneColors.onAccent)
            .frame(maxWidth: .infinity, minHeight: AuthControlHeight)
            // ⚠ **없으면 '로그인' 글자만 눌린다**(2026-08-18 실기기 지적). 채움
            // (`.background`)은 **Button 바깥**에 붙어 있어 히트테스트에 안 잡히고,
            // 라벨 안에서 색이 있는 건 `Text` 뿐이라 좌우 여백이 통째로 죽는다.
            // 폭·높이를 `frame` 으로 넓히는 버튼은 **전부** 이 줄이 필요하다.
            .contentShape(Rectangle())
        }
        .buttonStyle(AuthPlainButtonStyle())
        .background(AuthSceneColors.accent)
        .clipShape(RoundedRectangle(cornerRadius: theme.shapes.vocaButton, style: .continuous))
        // 안드로이드와 같은 값으로 버튼 전체를 흐린다 — 회색으로 바꾸지 않는다.
        // ⚠ 0.45 로 되돌리지 말 것(2026-08-17): 채움과 흰 글자가 **같이** 흐려져
        // 대비가 3.4:1 까지 떨어졌다. 0.6 이면 비활성으로 읽히면서 글자는 남는다.
        .opacity(enabled && !loading ? 1 : 0.6)
        .disabled(!enabled || loading)
    }
}

/// **오래 걸리는 버튼의 라벨** — 쉴 때는 제목, 도는 동안은 작은 스피너 + 진행 문구(「저장」 → 「저장 중」).
/// 2026-12-30 오너: "버튼 눌렀을 때 로딩 걸리는 곳들은 버튼을 잠그고 스피너 로딩을 넣어줘(예로 저장 → 스피너 돌면서 저장 중)".
///
/// 두 상태를 **겹쳐 그리고 하나만 보인다** — 버튼 크기가 도는 동안에도 그대로다(라벨이 바뀌며 버튼이 출렁이지 않는다).
/// 잠그는 것은 버튼 쪽 일이다(`.disabled(busy)`) — 이 라벨은 모양만 맡는다. 잠금은 **진행 중일 때만**이다('저장할 수 없는
/// 사유' 로는 버튼을 죽이지 않는다 — CLAUDE.md 「저장 뒤 검은 화면」).
///
/// 글꼴·글자색은 버튼 스타일이 준 것을 그대로 쓴다. 스피너는 글자색을 따르지 않으므로(`ProgressView` 는 `tint` 를 본다)
/// 버튼이 그 색을 `spinnerTint` 로 넘긴다.
struct BusyButtonLabel<Title: View>: View {
    let title: Title
    /// 없으면 제목을 그대로 쓴다(스피너 + 제목).
    var busyTitle: Text? = nil
    let busy: Bool
    var spinnerTint: Color? = nil
    /// 한 줄에 맞춰 줄이는가. 줄바꿈으로 흐를 수 있는 자리(이용권 시작 버튼처럼 높이가 함께 자라는 버튼)는 false 를 넘긴다
    /// (CLAUDE.md 「글자 크기가 자리를 넘칠 때」).
    var singleLine: Bool = true

    var body: some View {
        ZStack {
            title
                .opacity(busy ? 0 : 1)
                .accessibilityHidden(busy)
            HStack(spacing: 8) {
                ProgressView()
                    .progressViewStyle(.circular)
                    .controlSize(.small)
                    .tint(spinnerTint)
                if let busyTitle {
                    busyTitle
                } else {
                    title
                }
            }
            .opacity(busy ? 1 : 0)
            .accessibilityHidden(!busy)
        }
        // ⚠ 큰 글꼴에서 라벨이 두 줄로 번지지 않게 줄어든다(편집기 저장 버튼과 같은 규칙 — 안드로이드 `fitToWidthScale`).
        .lineLimit(singleLine ? 1 : nil)
        .minimumScaleFactor(singleLine ? 0.7 : 1)
    }
}

/// 인증 화면 버튼의 평 모양 — 누르면 살짝 옅어지고, **꺼져도 스스로 흐리지 않는다.** 꺼진 모양은 각 버튼이 정한 색·불투명도
/// 하나로만 낸다(안드로이드 `authOutlinedButtonColors` 의 55% 글자, `GradientCta` 의 0.6).
///
/// ⚠ `.plain` 으로 되돌리지 말 것. `.plain` 은 `.disabled` 일 때 글자를 한 번 더 흐려, 55% 로 맞춘 글자가 그보다 옅게 그려졌고
/// 눌리지 않을 뿐인 `✓ 인증됨` 의 강조색까지 꺼진 버튼처럼 바랬다(2026-11-22 두 앱 대조 — 안드로이드는 또렷했다).
struct AuthPlainButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.7 : 1)
    }
}
