import Foundation

/// 편집기 목소리 선택 시트의 내 목소리 보조 줄(안드로이드 `ui/editor/VoiceAudioCard.kt` 의 `ownedVoiceDetail`).
func ownVoiceOptionDetail(bundle: Bundle = .main) -> String {
    String(localized: "내 목소리", bundle: bundle)
}

/// 알람 행 둘째 줄의 목소리 이름 — 이름만 쓴다(안드로이드 `ui/alarms/AlarmListScreen.kt` 의 `voiceName`).
func alarmRowVoiceName(voiceProfileID id: String, profiles: [VoiceProfile]) -> String? {
    profiles.first(where: { $0.id == id })?.displayName
}

enum LegalLinks {
    static var terms: URL { url(for: "terms", language: AppLanguage.current) }
    static var privacy: URL { url(for: "privacy", language: AppLanguage.current) }

    static func url(for page: String, language: String?) -> URL {
        URL(string: "https://alarm-talk.com/\(AppLanguage.resolve(language))/\(page)")!
    }
}
