import SwiftUI

/// 인증 화면군(시작·동의·강제 업데이트) 전용 고정 색 토큰. 안드로이드 `ui/auth/AuthChrome.kt` 의 같은 이름 색들.
///
/// ⚠ **여기만 `MaterialTheme.colorScheme` 대응 없이 고정값이다.** CLAUDE.md 의 문서화된
/// 예외('랜딩/로그인 브랜드 비주얼') — 배경이 라이트/다크와 무관하게 항상 어두우므로
/// 테마 색을 쓰면 라이트 기기에서 흰 글자가 흰 배경색으로 바뀌어 안 보인다.
enum AuthSceneColors {
    /// `TextOnScene` — 씬 위 본문/제목.
    static let text = Color.hex(0xF8FAFF)
    /// `TextOnSceneDim` — 서브카피(원본은 알파 0xC8).
    static let textDim = Color.hex(0xE8EEFA).opacity(0xC8 / 255.0)
    /// `BrandAccentOnScene` — 강조 키워드·재생 표시.
    static let accent = Color.hex(0xA6D2FF)

    /// `AuthLine` / `AuthLineSoft` — 입력 밑줄·구분선.
    static let line = Color.white.opacity(0x3D / 255.0)
    static let lineSoft = Color.white.opacity(0x29 / 255.0)
    /// `AuthTextMuted` — 보조 설명.
    static let textMuted = Color.white.opacity(0x99 / 255.0)

    /// `AuthErrorText` — 이 화면은 고정 다크라 테마 error 대신 밝은 고정색을 쓴다.
    /// **성공 안내를 오류색으로 그리지 말 것**(iOS 가 그러고 있었다).
    static let error = Color.hex(0xFFB4AB)

    /// `GlassFill` / `GlassBorder` — 씬 위 글라스 카드.
    static let glassFill = Color.white.opacity(0x21 / 255.0)
    static let glassBorder = Color.white.opacity(0x2E / 255.0)

    /// `TextOnBrandAccent` — 주 버튼(`GradientCta`)의 하늘색 바탕(`accent`) 위 남색 글씨. 대비 11.6:1.
    static let onAccent = Color.hex(0x0A1428)

    fileprivate static let sceneTop = Color.hex(0x1A2A52)
    fileprivate static let sceneMid = Color.hex(0x0E1938)
    fileprivate static let sceneBottom = Color.hex(0x070C1D)
}

/// 인증 화면군의 버튼 높이 하나 — 주 버튼(`GradientCta`)이 이 값이다(로그인 화면의 칸·간편 로그인 버튼은 2026-12-30 에 없앴다).
/// 2026-11-22 오너("버튼 높이 안드로이드·아이폰 다른 것도 적절한 크기로 통일")로 52 로 맞췄다. 그전에는 한 화면에 칸 46·
/// 간편 로그인 52·주 버튼 56 이 섞였고 안드로이드는 전부 56 이었다. 실제 서비스는 44~54 였고 애플 기본 버튼 44pt 보다 넉넉하다.
/// 안드로이드 `ui/auth/AuthChrome.kt` 의 `AuthControlHeight` 와 같은 값이다.
let AuthControlHeight: CGFloat = 52

/// 인증 화면군(시작·약관 동의·강제 업데이트) 공통 배경 —
/// 은은한 네이비 그라데이션 + 상단 브랜드 글로우. 안드로이드 `ui/auth/AuthChrome.kt` 의 `AuthBackdrop`.
struct AuthBackdrop<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        ZStack {
            LinearGradient(
                stops: [
                    .init(color: AuthSceneColors.sceneTop, location: 0),
                    .init(color: AuthSceneColors.sceneMid, location: 0.55),
                    .init(color: AuthSceneColors.sceneBottom, location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .ignoresSafeArea()

            // 상단 절반에만 브랜드 빛이 옅게 스며든다 — 밋밋함만 걷어내는 정도.
            // Compose radialGradient 의 기본 반지름은 그리는 박스의 min(가로,세로)/2 다.
            GeometryReader { proxy in
                let glowHeight = proxy.size.height * 0.5
                RadialGradient(
                    gradient: Gradient(colors: [AuthSceneColors.accent.opacity(0.13), .clear]),
                    center: .center,
                    startRadius: 0,
                    endRadius: min(proxy.size.width, glowHeight) / 2
                )
                .frame(width: proxy.size.width, height: glowHeight)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)

            content()
        }
        .preferredColorScheme(.dark)
    }
}
