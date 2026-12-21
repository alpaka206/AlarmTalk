import XCTest
@testable import AlarmTalk

/// 번들 공휴일 시드(`HolidaySeedData`)의 날 73개를 고정한다. 2026-12-18 에 시드를 서울 시각 `Date` 왕복에서 날 산술로
/// 바꿨다 — 캐시에 들어가는 `HolidayEntity.epochDay` 가 한 칸도 달라지면 안 된다(공휴일 끄기가 엉뚱한 날 꺼진다).
/// 값은 바꾸기 전 시드의 양력 날짜를 1970-01-01 기준 날 수로 옮긴 것이다.
final class HolidaySeedDataTests: XCTestCase {
    private let expected: [Int: [Int]] = [
        2026: [20454, 20500, 20501, 20502, 20513, 20514, 20578, 20597, 20598, 20607,
               20610, 20680, 20682, 20720, 20721, 20722, 20729, 20731, 20735, 20812],
        2027: [20819, 20855, 20856, 20857, 20858, 20878, 20943, 20951, 20975, 21045,
               21046, 21075, 21076, 21077, 21094, 21095, 21100, 21102, 21177, 21179],
        2028: [21184, 21209, 21210, 21211, 21244, 21306, 21309, 21341, 21411, 21459,
               21460, 21461, 21462, 21466, 21543],
        2029: [21550, 21592, 21593, 21594, 21609, 21674, 21676, 21689, 21690, 21706,
               21776, 21813, 21814, 21815, 21816, 21825, 21831, 21908],
    ]

    func test_seedEpochDaysAreUnchanged() {
        var total = 0
        for (year, days) in expected {
            XCTAssertEqual(HolidaySeedData.holidays(countryCode: "KR", year: year), days, "\(year)")
            XCTAssertEqual(HolidaySeedData.holidays(countryCode: "kr", year: year), days, "나라 코드는 대소문자를 가리지 않는다")
            total += days.count
        }
        XCTAssertEqual(total, 73)
        XCTAssertEqual(HolidaySeedData.holidays(countryCode: "KR", year: 2025), [])
        XCTAssertEqual(HolidaySeedData.holidays(countryCode: "JP", year: 2026), [])
    }

    /// 날 산술의 기준점 — 2026-01-01 은 20454 이고, 서울 시각으로 읽은 그날 정오와 같은 날이다.
    func test_epochDayAnchorMatchesSeoulCalendar() {
        var components = DateComponents()
        components.year = 2026; components.month = 1; components.day = 1; components.hour = 12
        let noon = KoreanLunarHolidayEngine.seoulGregorian.date(from: components)!
        XCTAssertEqual(KoreanLunarHolidayEngine.epochDay(of: noon), 20454)
        XCTAssertEqual(HolidaySeedData.holidays(countryCode: "KR", year: 2026).first, 20454)
    }
}
