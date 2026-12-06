import Foundation

// ⚠ **목소리의 관계(`relationshipLabel`)는 화면에 없다** — 등록 화면의 관계·호칭 칸은 2026-12-06 에 뺐다(대사가 기본 목소리
// 문장 그대로라 쓸 데가 없다). 옛 목소리가 든 값은 모델에 실려 오기만 한다.

/// 편집기 목소리 선택 시트의 내 목소리 보조 줄(안드로이드 `ui/editor/VoiceAudioCard.kt` 의 `ownedVoiceDetail`).
func ownVoiceOptionDetail(bundle: Bundle = .main) -> String {
    String(localized: "내 목소리", bundle: bundle)
}

/// 알람 행 둘째 줄의 목소리 이름 — 이름만 쓴다(안드로이드 `ui/alarms/AlarmListScreen.kt` 의 `voiceName`).
func alarmRowVoiceName(voiceProfileID id: String, profiles: [VoiceProfile]) -> String? {
    profiles.first(where: { $0.id == id })?.displayName
}

enum LegalLinks {
    static var terms: URL { url(for: "terms", language: Bundle.main.preferredLocalizations.first) }
    static var privacy: URL { url(for: "privacy", language: Bundle.main.preferredLocalizations.first) }

    static func url(for page: String, language: String?) -> URL {
        let base = (language ?? "ko").lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? "ko"
        let supported = ["ko", "en", "ja"].contains(base) ? base : "ko"
        return URL(string: "https://alarm-talk.com/\(supported)/\(page)")!
    }
}
