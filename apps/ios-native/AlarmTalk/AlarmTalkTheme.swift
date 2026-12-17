import SwiftUI

enum AlarmTalkThemeMode: String, CaseIterable, Identifiable {
    case system
    case light
    case dark

    static let storageKey = "theme_mode"

    var id: String { rawValue }

    var label: String {
        switch self {
        // 안드로이드 `misc2_theme_mode_system` 과 같은 문구다 — '시스템 설정' 만 쓰면
        // 설정 화면으로 가는 링크처럼 읽힌다.
        case .system: return String(localized: "시스템 설정과 같이")
        case .light: return String(localized: "밝은 모드")
        case .dark: return String(localized: "어두운 모드")
        }
    }

    var pickerTitle: String {
        switch self {
        case .system: return String(localized: "시스템")
        case .light: return String(localized: "밝게")
        case .dark: return String(localized: "어둡게")
        }
    }

    var systemImage: String {
        switch self {
        case .system: return "circle.lefthalf.filled"
        case .light: return "sun.max.fill"
        case .dark: return "moon.fill"
        }
    }

    var preferredColorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    static func normalized(_ rawValue: String) -> AlarmTalkThemeMode {
        AlarmTalkThemeMode(rawValue: rawValue) ?? .system
    }
}

/// 한 줄에 나란히 놓이는 컨트롤의 **공통 높이** — 입력칸과 버튼이 같이 쓴다.
///
/// ⚠ **기본값끼리 두면 높이가 어긋난다.** SwiftUI `TextField`(패딩으로 44 남짓)와
/// `.borderedProminent` 버튼(34 남짓)은 서로 다르게 앉는다(2026-08-17 지적).
/// 안드로이드도 같은 문제였다(입력칸 56 / 버튼 40).
///
/// **안드로이드 `WakerControlHeight` 와 같은 값(48)이다** — 두 앱의 버튼 크기를 맞춘
/// 기준점이라 한쪽만 바꾸지 말 것.
enum AlarmTalkControl {
    /// ⚠ **맞추는 방향은 '버튼을 키우기' 가 아니라 '입력칸을 줄이기' 다**(2026-08-17 지시).
    /// 56 짜리 버튼은 한 줄 액션치고 너무 크다.
    static let height: CGFloat = 48
}

/// Aggregated design-token bundle exposed via `@Environment(\.voiceAlarmTheme)`.
///
/// This mirrors the Compose `MaterialTheme` setup that runs inside
/// `AlarmTalkTheme(...)` in
/// `apps/android-native/.../ui/theme/AlarmTalkTheme.kt:22-100`. Light vs dark
/// is decided by the current `ColorScheme` of the surrounding view.
struct AlarmTalkThemeValues: Equatable {
    let palette: AlarmTalkPalette
    /// 탭·하위 전체화면이 공유하는 배경 그라데이션(안드로이드 `homeGradientBrush()` 대응).
    let homeGradient: LinearGradient
    let typography: AlarmTalkTypography
    let shapes: AlarmTalkShapes

    static func == (lhs: AlarmTalkThemeValues, rhs: AlarmTalkThemeValues) -> Bool {
        lhs.palette == rhs.palette &&
        lhs.shapes == rhs.shapes
        // `typography` intentionally omitted: `SwiftUI.Font` does not conform to
        // Equatable. Palette/shape changes are sufficient signals for
        // SwiftUI invalidation.
    }
}

extension AlarmTalkThemeValues {
    static func resolve(for colorScheme: ColorScheme) -> AlarmTalkThemeValues {
        AlarmTalkThemeValues(
            palette: colorScheme == .dark ? .dark : .light,
            homeGradient: AlarmTalkGradient.home(for: colorScheme),
            typography: .default,
            shapes: .default
        )
    }

    /// 프로바이더가 없을 때 쓰는 값 — 색이 **그리는 시점의 trait** 로 풀린다.
    static let dynamic = AlarmTalkThemeValues(
        palette: .dynamic,
        homeGradient: AlarmTalkGradient.dynamic,
        typography: .default,
        shapes: .default
    )
}

private struct AlarmTalkThemeKey: EnvironmentKey {
    /// ⚠ **고정 라이트 값(`resolve(for: .light)`)으로 되돌리지 말 것.** 프로바이더를 안 거치는 계층이 다크에서 라이트 색으로
    /// 나온다 — 라이트가 폴백이라 라이트에서는 티가 안 나서 오래 숨는다.
    static let defaultValue: AlarmTalkThemeValues = .dynamic
}

extension EnvironmentValues {
    /// The active AlarmTalk theme bundle. Injected by `AlarmTalkThemeProvider`
    /// at the app root and updated when `ColorScheme` changes.
    var voiceAlarmTheme: AlarmTalkThemeValues {
        get { self[AlarmTalkThemeKey.self] }
        set { self[AlarmTalkThemeKey.self] = newValue }
    }
}

/// View that exposes the appropriate `AlarmTalkThemeValues` for the current
/// system color scheme. Wrap the root scene in this provider so descendants
/// can call `@Environment(\.voiceAlarmTheme) private var theme`.
struct AlarmTalkThemeProvider<Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    let content: () -> Content

    init(@ViewBuilder content: @escaping () -> Content) {
        self.content = content
    }

    var body: some View {
        content()
            .environment(\.voiceAlarmTheme, .resolve(for: colorScheme))
    }
}

/// 화면 배경을 홈 그라데이션으로 깐다.
///
/// 안드로이드는 `homeGradientBrush()` 를 **탭뿐 아니라 하위 전체화면에도** 깐다 —
/// 설정(`SettingsScreen.kt:65`)·
/// 동의 내역(`ConsentHistoryScreen.kt:81`)·약관 전문(`LegalDocumentScreen.kt:37`)·
/// 오픈소스 라이선스(`OssLicensesScreen.kt:83`)까지. 그래서 탭에서 하위 화면으로
/// 들어가도 배경 톤이 튀지 않는다.
///
/// ⚠ iOS 는 탭(`MainTabsView`)에만 깔고 하위 화면은 단색 `background` 였다 — 설정에
/// 들어가는 순간 딥네이비가 회백으로 바뀌어 다른 앱처럼 보였다. **새 전체화면을
/// 만들면 이 모디파이어를 붙인다.** `theme.palette.background` 로 되돌리지 말 것.
extension View {
    func homeGradientBackground() -> some View {
        modifier(HomeGradientBackground())
    }

    /// 카드 표면 — `surface` 채움 + 반경 `radius` + 1pt 선(기본 `cardBorder` — 안드로이드 `wakerCardBorder()`).
    /// 손으로 짜던 같은 세 줄을 한 곳에 모았다 — 반경은 토큰(`theme.shapes.*`)을 넘긴다.
    /// - Parameter clipsContent: 내용까지 그 모양으로 자른다(눌림 강조·행 배경이 모서리 밖으로 나가지 않게).
    /// - Parameter border: 선 색(팔레트 안의 자리). 설정 카드는 `outlineVariant` 를 쓴다(`settingsSurface`).
    func wakerCardSurface(
        radius: CGFloat,
        clipsContent: Bool = false,
        border: KeyPath<AlarmTalkPalette, Color> = \.cardBorder
    ) -> some View {
        modifier(WakerCardSurface(radius: radius, clipsContent: clipsContent, border: border))
    }
}

private struct WakerCardSurface: ViewModifier {
    @Environment(\.voiceAlarmTheme) private var theme
    let radius: CGFloat
    let clipsContent: Bool
    let border: KeyPath<AlarmTalkPalette, Color>

    @ViewBuilder
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        if clipsContent {
            content
                .background(theme.palette.surface, in: shape)
                .clipShape(shape)
                .overlay(shape.stroke(theme.palette[keyPath: border], lineWidth: 1))
        } else {
            content
                .background(theme.palette.surface, in: shape)
                .overlay(shape.stroke(theme.palette[keyPath: border], lineWidth: 1))
        }
    }
}

private struct HomeGradientBackground: ViewModifier {
    @Environment(\.voiceAlarmTheme) private var theme

    func body(content: Content) -> some View {
        content
            // List/Form 은 자기 배경을 먼저 그리므로 걷어내야 그라데이션이 보인다.
            .scrollContentBackground(.hidden)
            .background(theme.homeGradient.ignoresSafeArea())
    }
}
