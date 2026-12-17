import Foundation

/// 앱이 지금 쓰는 언어(ko·en·ja) — **유일한 판정**이다. 화면 문자열과 같은 기준(번들이 고른 현지화)이라,
/// 화면이 영어면 목소리 클립·날씨 이름·법무 링크·공휴일 이름도 영어다.
///
/// ⚠ `Locale.preferredLanguages` 로 따로 판정하지 말 것. 기기 언어가 [fr, en] 이면 번들은 en 을 고르는데
/// 기기 첫 언어(fr)로 판정한 쪽은 ko 로 떨어져, 화면은 영어인데 목소리만 한국어가 됐다(예전에 다섯 곳이 제각각 정했다).
/// 안드로이드 `data.appVoiceLanguageOf` 짝.
enum AppLanguage {
    static var current: String { resolve(Bundle.main.preferredLocalizations.first) }

    /// 언어 식별자("en-US"·"ja"·"fr")를 앱 언어로 줄인다 — en·ja 외에는(없을 때 포함) ko.
    static func resolve(_ identifier: String?) -> String {
        switch identifier.flatMap({ Locale(identifier: $0).language.languageCode?.identifier }) {
        case "en": return "en"
        case "ja": return "ja"
        default: return "ko"
        }
    }
}
