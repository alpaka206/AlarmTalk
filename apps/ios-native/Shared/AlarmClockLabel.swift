import Foundation

/// 알람 시각의 **12시간제** 표기 — 알람 행·울림 알럿 제목·Live Activity 시계가 함께 쓰는 하나뿐인 규칙.
/// 안드로이드 `alarmRowClockLabel` 과 같다 — 시계 화면과 같은 읽기 방식이라 24시간제("19:30")보다 알아보기 쉽다.
///
/// 오전·오후는 **그 프로세스 번들의 카탈로그**로 번역한다 — Live Activity 는 위젯 프로세스라
/// `AlarmTalkWidget/Localizable.xcstrings` 에서, 앱은 앱 카탈로그에서 찾는다. 글자로 박아 두면
/// 영어·일본어 기기의 잠금 화면 시계가 "오전 7:30" 으로 뜬다(코덱스 #836).
///
/// 앱과 위젯 두 타깃이 함께 쓴다(`Shared`).
enum AlarmClockLabel {
    /// "7:30" — 오전·오후 없이.
    static func time(hour: Int, minute: Int) -> String {
        let h12 = hour % 12 == 0 ? 12 : hour % 12
        return String(format: "%d:%02d", h12, minute)
    }

    /// 오전/오후(안드로이드 `rd2_am`/`rd2_pm`).
    static func meridiem(hour: Int) -> String {
        hour < 12 ? String(localized: "오전") : String(localized: "오후")
    }

    /// "오전 7:30".
    static func full(hour: Int, minute: Int) -> String {
        "\(meridiem(hour: hour)) \(time(hour: hour, minute: minute))"
    }
}
