import SwiftUI

/// 테마 화면의 입력칸 — **안드로이드 `OutlinedTextField` + `wakerOutlinedTextFieldColors` 와 같은 구성**이다.
///
/// ⚠ **`.textFieldStyle(.roundedBorder)` 를 쓰지 말 것.** 시스템 스타일은 배경을
/// 자기가 정해서, 우리 다크 팔레트 위에 **검은 상자**로 얹힌다. 인증 화면(고정 다크)은
/// 이미 `VocaTextField` 로 유리 필드를 직접 그리고 있었는데, 나머지 테마 화면 7곳만
/// 시스템 스타일로 남아 같은 앱 안에서 입력칸이 두 종류로 보였다(2026-08-10).
///
/// 안드로이드 대응(`ui/components/WakerDesign.kt` 의 `wakerOutlinedTextFieldColors`):
///   - 채움  : `surface` 74%   → 여기서는 `theme.palette.surface.opacity(0.74)`
///   - 테두리: `outlineVariant`(오류면 `error`) → `theme.palette.outlineVariant`
///   - 모서리: `WakerInputShape`(18) → `theme.shapes.vocaButton`
///   - 높이 56 · 글자 시작 16 · 글자 16(bodyLarge) — M3 `OutlinedTextField` 의 최소 높이·안쪽 여백·글자다(2026-11-22 두 앱 통일.
///     그전에는 48 · 14 · 시스템 글꼴이라 목소리 등록 칸이 안드로이드보다 낮고 글자가 SF 였다).
///
/// 쓰는 곳은 목소리 등록 세부 정보의 칸들이다(이름·나를 부를 이름·관계 직접 입력). 버튼과 한 줄에 나란히 두는 칸이 생기면
/// 그 자리는 컴팩트 칸(48 — 안드로이드 `WakerControlHeight`)을 따로 쓴다.
struct AlarmTalkFieldStyle: ViewModifier {
    @Environment(\.voiceAlarmTheme) private var theme

    /// 오류 상태면 테두리를 error 로 바꾼다(안드로이드 `errorBorderColor` 대응).
    var isError: Bool = false

    func body(content: Content) -> some View {
        content
            .font(theme.typography.bodyLarge)
            .foregroundStyle(theme.palette.onSurface)
            .tint(theme.palette.primary)
            .padding(.vertical, 12)
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .background(
                RoundedRectangle(cornerRadius: theme.shapes.vocaButton, style: .continuous)
                    .fill(theme.palette.surface.opacity(0.74))
            )
            .overlay(
                RoundedRectangle(cornerRadius: theme.shapes.vocaButton, style: .continuous)
                    .stroke(
                        isError ? theme.palette.error : theme.palette.outlineVariant,
                        lineWidth: 1
                    )
            )
    }
}

extension View {
    /// 테마 화면의 입력칸 스타일. `.textFieldStyle(.roundedBorder)` 대신 쓴다.
    func alarmTalkFieldStyle(isError: Bool = false) -> some View {
        modifier(AlarmTalkFieldStyle(isError: isError))
    }
}

// MARK: - 규칙 오류는 칸을 떠날 때

/// 칸 하나의 **규칙 오류(이메일 형식·비밀번호 확인 불일치 등)를 언제 보이는가.**
///
/// 2026-12-30 오너: "입력 검사 하는 곳들 다음 칸으로 넘어갈 때만 해줘."
/// - **처음 보이는 때는 둘뿐이다** — 그 칸에서 초점이 떠날 때(다른 칸·키보드 완료·바깥 탭, `onFieldBlur`)와 제출을 눌렀을 때.
///   아직 다 치지도 않은 값을 치는 도중에 틀렸다고 하지 않는다.
/// - **한 번 뜬 오류는 값이 맞아지는 순간 걷는다**(`update`). 틀린 채로 고쳐 치는 동안은 그대로 남고, 걷힌 뒤 다시 틀려져도
///   치는 동안에는 새로 띄우지 않는다 — 다음에 떠날 때·제출할 때 다시 본다.
///
/// 예외: 길이 상한에서 입력을 막은 이유(CLAUDE.md 「말없이 자르지 말 것」)와 서버가 돌려준 오류는 이 규칙을 타지 않는다.
struct DeferredFieldError: Equatable {
    private(set) var isShown = false

    /// 칸을 떠났다·제출을 눌렀다 — 지금 값이 틀렸으면 보인다.
    mutating func reveal(invalid: Bool) {
        isShown = invalid
    }

    /// 값이(또는 판정에 쓰이는 다른 칸이) 바뀌었다 — 맞아졌으면 걷는다. 틀린 채면 그대로 둔다(새로 띄우지도 않는다).
    mutating func update(invalid: Bool) {
        if !invalid { isShown = false }
    }

    mutating func reset() {
        isShown = false
    }
}

/// 칸 **안**의 보조 컨트롤(비밀번호 보기/숨기기)을 누른 직후의 초점 잃음은 '떠남' 이 아니다 — 그 짧은 창을 잰다.
///
/// 그 탭은 바깥 탭 인식기(`KeyboardDismissGesture`)에도 잡히고 칸 자체도 바뀌어(`TextField`↔`SecureField`) 초점이 사라진다.
/// 창 안에서 생긴 초점 잃음은 오류를 띄우지 않고, 칸은 초점을 되찾는다(`VocaSecureField.toggleVisibility`).
struct FieldBlurGrace: Equatable {
    /// 한 탭이 낸 초점 잃음·편집 끝이 다 도착할 만큼만 — 길면 그 직후의 진짜 바깥 탭까지 삼킨다.
    static let window: TimeInterval = 0.4

    private(set) var until: Date?

    /// 보조 컨트롤을 눌렀다 — 지금부터 창이 열린다.
    mutating func keepEditing(now: Date = Date()) {
        until = now.addingTimeInterval(Self.window)
    }

    /// 지금 생긴 초점 잃음을 '떠남' 에서 빼는가.
    func ignoresBlur(now: Date = Date()) -> Bool {
        guard let until else { return false }
        return now < until
    }
}

extension View {
    /// 이 입력칸에서 **초점이 떠날 때** `onLeave` 를 부른다 — 다른 칸으로 옮김·키보드의 완료/다음·바깥 탭 모두.
    ///
    /// ⚠ **입력칸(`TextField`/`SecureField`) 자체에 건다** — 칸을 감싼 묶음에 걸면 초점이 묶이지 않는다.
    /// ⚠ 바깥 탭(`KeyboardDismissGesture`)은 `.alarmTalkEndEditing` 으로 받아 초점 상태를 직접 푼다 — `@FocusState` 가 true 로
    /// 남으면 SwiftUI 가 곧바로 다시 focus 해 키보드가 내려가지 않는다(CLAUDE.md 「입력 중 바깥을 누르면 입력이 끝난다」).
    func onFieldBlur(_ onLeave: @escaping () -> Void) -> some View {
        modifier(FieldBlurModifier(onLeave: onLeave))
    }
}

private struct FieldBlurModifier: ViewModifier {
    @FocusState private var focused: Bool
    let onLeave: () -> Void

    func body(content: Content) -> some View {
        content
            .focused($focused)
            .onChange(of: focused) { was, now in
                if was && !now { onLeave() }
            }
            .onReceive(NotificationCenter.default.publisher(for: .alarmTalkEndEditing)) { _ in
                focused = false
            }
    }
}
