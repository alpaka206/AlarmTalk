import XCTest
@testable import AlarmTalk

/// 화면에 보이는 날짜 꼴을 글자까지 고정한다. 2026-12-18 에 DateFormatter 템플릿(`MMMEd`·`MMMd EEE`·`dateStyle .long`)을
/// `Date.FormatStyle` 로 옮겼다 — 같은 날짜가 ko·en·ja 에서 예전과 한 글자라도 달라지면 여기서 걸린다.
final class DisplayDateFormatTests: XCTestCase {
    private let seoul = TimeZone(identifier: "Asia/Seoul")!
    /// 2026-06-09 19:13:20 KST (화요일).
    private let tuesday = Date(timeIntervalSince1970: 1_781_000_000)
    /// 2026-01-01 07:00 KST (목요일).
    private let newYear = Date(timeIntervalSince1970: 1_767_218_400)

    func test_alarmMonthDayWeekday_matchesOldTemplates() {
        let expected: [String: (String, String)] = [
            "ko_KR": ("6월 9일 (화)", "1월 1일 (목)"),
            "en_US": ("Tue, Jun 9", "Thu, Jan 1"),
            "ja_JP": ("6月9日(火)", "1月1日(木)"),
        ]
        for (id, (june, january)) in expected {
            let style = Date.FormatStyle.alarmMonthDayWeekday(locale: Locale(identifier: id), timeZone: seoul)
            XCTAssertEqual(tuesday.formatted(style), june, id)
            XCTAssertEqual(newYear.formatted(style), january, id)
            // 옮기기 전 포맷터 둘과도 같아야 한다.
            for template in ["MMMEd", "MMMd EEE"] {
                let old = DateFormatter()
                old.locale = Locale(identifier: id)
                old.timeZone = seoul
                old.setLocalizedDateFormatFromTemplate(template)
                XCTAssertEqual(old.string(from: tuesday), june, "\(id) \(template)")
            }
        }
    }

    func test_nextGrantDate_longStyleInKST() {
        let iso = "2026-10-31T15:00:00Z" // KST 11월 1일 0시
        XCTAssertEqual(AdRewardGate.formattedNextGrantDate(iso, locale: Locale(identifier: "ko_KR")), "2026년 11월 1일")
        XCTAssertEqual(AdRewardGate.formattedNextGrantDate(iso, locale: Locale(identifier: "en_US")), "November 1, 2026")
        XCTAssertEqual(AdRewardGate.formattedNextGrantDate(iso, locale: Locale(identifier: "ja_JP")), "2026年11月1日")
    }
}
