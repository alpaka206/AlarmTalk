import SwiftUI
import UIKit

extension Color {
    /// light/dark 두 팔레트 색을 현재 trait collection(밝게/어둡게)에 따라 자동 전환하는
    /// 다이내믹 Color.
    ///
    /// SwiftUI 의 정적 `Color` 상수는 color scheme 변화를 따라가지 못한다(생성 시점 값으로 고정).
    /// UIKit 의 `UIColor(dynamicProvider:)` 로 감싸면 렌더 시점의 trait 으로 해석되어,
    /// 같은 상수 하나가 밝게/어둡게에서 각각 올바른 색을 낸다. 환경 팔레트의 기본값
    /// (`AlarmTalkPalette.dynamic`)이 이걸로 다크모드를 따른다.
    static func dynamicScheme(light: Color, dark: Color) -> Color {
        return Color(UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light)
        })
    }
}

/// 환경을 받지 않는 자리의 고정 토큰. 색은 `@Environment(\.voiceAlarmTheme)` 의 `theme.palette.*` 가 유일 출처이고,
/// 환경이 없는 자리(AlarmKit tint 등)는 `AlarmTalkPalette.dynamic.*` 를 쓴다.
enum AlarmTalkTheme {
    // 모서리 반경은 `AlarmTalkShapes` 하나다 — 환경을 안 받는 자리는 `AlarmTalkShapes.default.*` 를 쓴다.
    // ⚠ 생 숫자(`cornerRadius: 14`)를 새로 박지 말 것(CLAUDE.md 「디자인 토큰 (iOS)」).

    /// 오버레이 스크림. 안드로이드 `WakerScrimColor`(0xBD05080E)와 같은 값 —
    /// 라이트/다크 공통이다(딥네이비 위에 얹는 어두운 막이라 모드별로 갈리지 않는다).
    /// 모달을 덮을 때 `Color.black.opacity(...)` 를 새로 박지 말고 이걸 쓴다.
    static let scrim = Color.hex(0x05080E).opacity(0xBD / 255)
}
