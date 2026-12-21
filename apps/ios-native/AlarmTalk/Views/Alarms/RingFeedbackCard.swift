import SwiftUI

/// 알람이 울린 뒤 한 번 묻는 한 줄 질문의 상태 — `docs/spec/usage-events.md` §7.1. 안드로이드 `RingFeedbackStore` 와 같다.
///
/// - **울렸다**는 기기 단위로 적는다(디스크에 한 줄 — 네트워크를 부르지 않는다).
/// - **답했다·닫았다**는 계정 단위다 — 한 번이면 그 계정에 다시 묻지 않는다.
struct RingFeedbackStore {
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    func markRang() {
        if !defaults.bool(forKey: "alarm_has_rung") { defaults.set(true, forKey: "alarm_has_rung") }
    }

    var hasRung: Bool { defaults.bool(forKey: "alarm_has_rung") }

    func isDone(userID: String?) -> Bool {
        guard let key = doneKey(userID) else { return true }
        return defaults.bool(forKey: key)
    }

    func markDone(userID: String?) {
        guard let key = doneKey(userID) else { return }
        defaults.set(true, forKey: key)
    }

    private func doneKey(_ userID: String?) -> String? {
        guard let id = userID?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
        return "ring_feedback_done_\(id)"
    }
}

/// 질문을 그릴지 — 순수 판정. 안드로이드 `RingFeedbackGate` 와 같은 표다.
///
/// 한 번 써 보고 떠나는 사람이 왜 떠나는지 기록만으로는 알 수 없다(2026-12-21 운영 기록). 알람이 한 번이라도 울린 기기에서,
/// 그 계정에 한 번만 묻는다. 답하거나 닫으면 다시 묻지 않는다.
enum RingFeedbackGate {
    /// 답의 종류 — 기록의 `step` 은 `ring_feedback_<key>` 다. 안드로이드와 같은 목록·순서.
    static let answers: [(key: String, label: String)] = [
        ("good", String(localized: "좋았어요")),
        ("voice_awkward", String(localized: "목소리가 어색해요")),
        ("not_waking", String(localized: "잘 안 깨요")),
        ("hard_to_use", String(localized: "쓰기 어려워요")),
    ]

    static func shows(hasRung: Bool, done: Bool, hasAnyAlarm: Bool) -> Bool {
        hasRung && !done && hasAnyAlarm
    }
}

/// 알람 목록 맨 위의 질문 카드 — 그릴지까지 스스로 정한다(부르는 쪽은 자리와 알람 유무만 준다).
struct RingFeedbackCard: View {
    @EnvironmentObject private var auth: AuthViewModel
    @Environment(\.voiceAlarmTheme) private var theme
    /// '울렸다' 는 UserDefaults 값이라 SwiftUI 가 지켜보지 않는다 — 앱으로 돌아올 때 다시 읽게 한다
    /// (목록을 띄워 둔 채 첫 알람이 울린 사람이 질문을 못 보는 일을 막는다. 안드로이드는 `LifecycleResumeEffect`).
    @Environment(\.scenePhase) private var scenePhase

    let hasAnyAlarm: Bool

    @State private var done = false
    /// 답한 직후에는 같은 자리에서 고맙다고 말하고, 화면을 떠나면 사라진다.
    @State private var thanked = false

    private var userID: String? { auth.session?.user.id }

    private var asking: Bool {
        _ = scenePhase
        let store = RingFeedbackStore()
        return RingFeedbackGate.shows(
            hasRung: store.hasRung,
            done: done || store.isDone(userID: userID),
            hasAnyAlarm: hasAnyAlarm
        )
    }

    private func finish(_ step: String, thank: Bool) {
        FirstRunSignals.record(step, userID: userID)
        RingFeedbackStore().markDone(userID: userID)
        done = true
        thanked = thank
    }

    var body: some View {
        if thanked {
            Text(String(localized: "알려 주셔서 고마워요."))
                .font(theme.typography.bodyMedium)
                .foregroundStyle(theme.palette.onSurfaceVariant)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .wakerCardSurface(radius: theme.shapes.vocaCard)
        } else if asking {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .center, spacing: 0) {
                    Text(String(localized: "목소리 알람, 어땠어요?"))
                        .font(theme.typography.titleMedium)
                        .foregroundStyle(theme.palette.onSurface)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button {
                        finish("ring_feedback_dismissed", thank: false)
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
                // 두 줄에 둘씩 — 글자 크기를 키워도 칸 안에서 줄바꿈으로 흐른다.
                VStack(spacing: 8) {
                    ForEach([0, 2], id: \.self) { start in
                        HStack(spacing: 8) {
                            ForEach(RingFeedbackGate.answers[start..<start + 2], id: \.key) { answer in
                                Button {
                                    finish("ring_feedback_\(answer.key)", thank: true)
                                } label: {
                                    Text(answer.label)
                                        .font(theme.typography.bodyMedium)
                                        .foregroundStyle(theme.palette.onSurface)
                                        .multilineTextAlignment(.center)
                                        .frame(maxWidth: .infinity)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 10)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: theme.shapes.small)
                                                .stroke(theme.palette.outline, lineWidth: 1)
                                        )
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(PressScaleButtonStyle(scale: 0.97))
                            }
                        }
                    }
                }
                .padding(.trailing, 12)
            }
            .padding(.leading, 16)
            .padding(.trailing, 4)
            .padding(.bottom, 16)
            .frame(maxWidth: .infinity)
            .wakerCardSurface(radius: theme.shapes.vocaCard)
            .onAppear { FirstRunSignals.record("ring_feedback_offered", userID: userID) }
        }
    }
}
