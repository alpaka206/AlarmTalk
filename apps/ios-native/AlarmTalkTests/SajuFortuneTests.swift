import XCTest
@testable import AlarmTalk

/// 사주 일진 운세는 **두 앱이 같은 답을 내야 한다** — 네트워크 없이 각 기기가 따로 계산한다.
///
/// ⚠ **아래 표는 안드로이드 `SajuFortuneTest` 와 글자 하나까지 같아야 한다.** 한쪽을 고치면 다른 쪽 테스트가 깨지도록 양쪽에 박아 둔다.
final class SajuFortuneTests: XCTestCase {

    private let stems = Array("갑을병정무기경신임계")
    private let branches = Array("자축인묘진사오미신유술해")

    private func epochDay(_ text: String) -> Int {
        SajuFortune.parseBirthDate(text)!
    }

    private func pillar(_ text: String) -> String {
        let index = SajuFortune.sexagenaryDayIndex(epochDay: epochDay(text))
        return "\(stems[index % 10])\(branches[index % 12])"
    }

    func test_dayPillar_matchesPublishedAlmanacs() {
        // 만세력에 실린 값(2024-01-01 갑자일 · 2000-01-01 무오일 · 1900-01-01 갑술일).
        XCTAssertEqual(pillar("2024-01-01"), "갑자")
        XCTAssertEqual(pillar("2000-01-01"), "무오")
        XCTAssertEqual(pillar("1900-01-01"), "갑술")
        XCTAssertEqual(pillar("1994-03-02"), "정해")
        XCTAssertEqual(pillar("2026-11-30"), "무신")
    }

    func test_epochDay_matchesAndroidLocalDate() {
        XCTAssertEqual(epochDay("1970-01-01"), 0)
        XCTAssertEqual(epochDay("1969-12-31"), -1)
        XCTAssertEqual(epochDay("2024-01-01"), 19_723)
    }

    func test_tenGods_followFiveElementsAndPolarity() {
        XCTAssertEqual((0..<10).map { SajuFortune.tenGodIndex(dayMasterStem: 0, otherStem: $0) }, Array(0..<10))
        XCTAssertEqual(SajuFortune.tenGodIndex(dayMasterStem: 4, otherStem: 0), 6)
        XCTAssertEqual(SajuFortune.tenGodIndex(dayMasterStem: 3, otherStem: 4), 3)
    }

    func test_variantIndex_matchesAndroid() {
        let cases: [(birthDate: String, birthTime: String, fireDate: String, expected: Int)] = [
            ("1994-03-02", "05:30~07:30", "2026-08-18", 18),
            ("1988-11-27", "시간 모름", "2026-08-18", 16),
            ("1994-03-02", "05:30~07:30", "2026-08-19", 16),
            ("2000-01-01", "", "2024-01-01", 12),
            ("1969-12-31", "", "1970-01-01", 3),
            ("1994-03-02", "", "2026-11-30", 6),
            // 자시(23:31~)에 태어나면 일간은 다음 날(1994-03-03 무자일, 무)로 본다 — 무에게 무는 비견.
            ("1994-03-02", "23:31~24:00", "2026-11-30", 0),
        ]
        for c in cases {
            XCTAssertEqual(
                SajuFortune.variantIndex(birthDate: c.birthDate, birthTime: c.birthTime, fireEpochDay: epochDay(c.fireDate)),
                c.expected,
                "\(c.birthDate) \(c.birthTime) → \(c.fireDate)"
            )
        }
    }

    func test_everyTwentyDays_coverAllTwentyLines() {
        for startOffset in 0..<10 {
            let start = epochDay("2026-11-30") + startOffset
            let picked = (0..<20).compactMap {
                SajuFortune.variantIndex(birthDate: "1994-03-02", birthTime: nil, fireEpochDay: start + $0)
            }
            XCTAssertEqual(Set(picked), Set(0..<SajuFortune.variantCount), "start=\(start)")
        }
    }

    func test_unreadableBirthDate_fallsBack() {
        let fire = epochDay("2026-11-30")
        XCTAssertNil(SajuFortune.variantIndex(birthDate: nil, birthTime: nil, fireEpochDay: fire))
        XCTAssertNil(SajuFortune.variantIndex(birthDate: "", birthTime: nil, fireEpochDay: fire))
        XCTAssertNil(SajuFortune.variantIndex(birthDate: "1990-02-30", birthTime: nil, fireEpochDay: fire))
        XCTAssertEqual(
            SajuFortune.variantIndex(birthDate: "1994-03-02", birthTime: nil, fireEpochDay: fire),
            SajuFortune.variantIndex(birthDate: " 1994-03-02 ", birthTime: " 시간 모름 ", fireEpochDay: fire)
        )
    }
}

/// 사주 운세 묶음(`fortune_v2`)을 **언제 묶고, 묶은 알람은 어떻게 고르는가** — 안드로이드 `SajuFortuneBindingTest` 짝.
@MainActor
final class SajuFortuneBindingTests: XCTestCase {

    private let voice = "70000000-0000-4000-9000-000000000002"
    private let clone = "5b0c8a4e-1f7a-4c1e-9d2b-000000000001"

    private func clip(_ category: String, _ variant: Int, voice: String? = nil, language: String = "ko") -> StockClip {
        let owner = voice ?? self.voice
        return StockClip(
            messageId: "\(category)-\(variant)-\(owner)-\(language)", voiceProfileId: owner, voiceName: nil,
            category: category, language: language, text: "t\(variant)", audioUrl: "r2://x", variant: variant,
            renderedForCurrentVoice: nil, theme: "fortune", contentId: nil, selectable: true
        )
    }

    private var oldFortune: [StockClip] { (0..<5).map { clip("fortune", $0) } }
    private var sajuFortune: [StockClip] { (0..<SajuFortune.variantCount).map { clip("fortune_v2", $0) } }

    private func fortuneAlarm(keys: [String], voice: String? = nil, fireAtMillis: Int64 = 0, birthDate: String? = "1994-03-02") -> LocalAlarmRecord {
        var record = LocalAlarmRecord(
            label: "",
            hour: 7,
            minute: 0,
            fireAtMillis: fireAtMillis,
            repeatDaysMask: 0,
            playMode: AlarmPlayMode.voiceOnly.rawValue,
            voiceProfileId: voice ?? self.voice,
            voiceLanguage: "ko",
            createdAtMillis: 1,
            updatedAtMillis: 1
        )
        record.bucketId = SajuFortuneClips.bucketID
        record.bucketClipKeys = keys
        record.voiceFortuneGender = "여성"
        record.voiceFortuneBirthDate = birthDate
        record.voiceFortuneBirthTime = "05:30~07:30"
        return record
    }

    func test_bindsSajuSetOnlyWhenAllTwentyArePresent() {
        XCTAssertEqual(
            SajuFortuneClips.stockCategory(forBucket: "fortune", clips: oldFortune + sajuFortune, voiceProfileID: voice, language: "ko"),
            "fortune_v2"
        )
        let missingOne = oldFortune + sajuFortune.filter { $0.variant != 7 }
        XCTAssertEqual(
            SajuFortuneClips.stockCategory(forBucket: "fortune", clips: missingOne, voiceProfileID: voice, language: "ko"),
            "fortune"
        )
        XCTAssertFalse(SajuFortuneClips.hasCompleteSet(clips: oldFortune + sajuFortune, voiceProfileID: voice, language: "en"))
        XCTAssertFalse(SajuFortuneClips.hasCompleteSet(clips: oldFortune + sajuFortune, voiceProfileID: clone, language: "ko"))
        XCTAssertEqual(
            SajuFortuneClips.stockCategory(forBucket: "cheer", clips: oldFortune + sajuFortune, voiceProfileID: voice, language: "ko"),
            "cheer"
        )
        // 사주 묶음 클립도 행에는 `fortune` 으로 적는다.
        XCTAssertEqual(SajuFortuneClips.bucketID(forCategory: "fortune_v2"), "fortune")
        XCTAssertEqual(SajuFortuneClips.bucketID(forCategory: "weather"), "weather")
    }

    func test_twentyBoundClipsPickByDayPillar_fiveKeepTheOldHash() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let fireAt = Int64(calendar.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 7))!.timeIntervalSince1970 * 1000)
        let saju = fortuneAlarm(keys: (0..<20).map { "stock_s\($0)" }, fireAtMillis: fireAt)
        XCTAssertEqual(
            BucketVariantResolver.variantIndex(for: saju, calendar: calendar),
            SajuFortune.variantIndex(birthDate: "1994-03-02", birthTime: "05:30~07:30", fireEpochDay: SajuFortune.parseBirthDate("2026-11-30")!)
        )
        let old = fortuneAlarm(keys: (0..<5).map { "stock_o\($0)" }, fireAtMillis: fireAt)
        XCTAssertEqual(
            BucketVariantResolver.variantIndex(for: old, calendar: calendar),
            BucketVariantResolver.fortuneThemeIndex(
                gender: "여성", birthDate: "1994-03-02", birthTime: "05:30~07:30", date: "2026-11-30", count: 5
            )
        )
        let noBirth = fortuneAlarm(keys: (0..<20).map { "stock_s\($0)" }, fireAtMillis: fireAt, birthDate: nil)
        XCTAssertEqual(
            BucketVariantResolver.variantIndex(for: noBirth, calendar: calendar),
            BucketVariantResolver.fortuneThemeIndex(gender: "여성", birthDate: nil, birthTime: "05:30~07:30", date: "2026-11-30", count: 20)
        )
    }

    func test_nonGregorianDeviceCalendarStillReadsTheGregorianDay() {
        // 기기 달력이 일본력이어도 날은 그레고리력으로 읽는다(Codex #1002) — 안 그러면 연도가 레이와로 읽혀 일진이 어긋난다.
        var japanese = Calendar(identifier: .japanese)
        japanese.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let fireAt = Int64(gregorian.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 7))!.timeIntervalSince1970 * 1000)
        XCTAssertEqual(SajuFortune.epochDay(millis: fireAt, calendar: japanese), SajuFortune.parseBirthDate("2026-11-30")!)
        XCTAssertEqual(BucketVariantResolver.localDateString(millis: fireAt, calendar: japanese), "2026-11-30")
    }

    func test_oldFortuneAlarmsUpgradeAfterTheUpdate() {
        let clips = oldFortune + sajuFortune
        let old = fortuneAlarm(keys: oldFortune.map(\.cacheKey))
        XCTAssertTrue(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: old, clips: clips, language: "ko"))
        let live = Set(clips.map(\.cacheKey))
        XCTAssertTrue(StockClipLanguageRebinder.shouldRebind(
            record: old, language: "ko", liveKeys: live, clips: clips, expectedVariants: nil
        ))
        let upgraded = fortuneAlarm(keys: sajuFortune.map(\.cacheKey))
        XCTAssertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: upgraded, clips: clips, language: "ko"))
        XCTAssertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: old, clips: oldFortune, language: "ko"))
        var cheer = old
        cheer.bucketId = "cheer"
        XCTAssertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: cheer, clips: clips, language: "ko"))
    }

    func test_newWeatherAndMedicationSetsReplaceTheOldOnesAfterTheUpdate() {
        let oldWeather = (0..<9).map { clip("weather", $0) }
        let newWeather = (0..<9).map { clip("weather_v2", $0) }
        let clips = oldWeather + newWeather + (0..<2).map { clip("medication", $0) } + (0..<2).map { clip("medication_v2", $0) }
        XCTAssertEqual(SajuFortuneClips.stockCategory(forBucket: "weather", clips: clips, voiceProfileID: voice, language: "ko"), "weather_v2")
        XCTAssertEqual(SajuFortuneClips.stockCategory(forBucket: "medication", clips: clips, voiceProfileID: voice, language: "ko"), "medication_v2")
        XCTAssertEqual(
            SajuFortuneClips.stockCategory(forBucket: "weather", clips: oldWeather + newWeather.dropLast(), voiceProfileID: voice, language: "ko"),
            "weather"
        )
        XCTAssertEqual(SajuFortuneClips.bucketID(forCategory: "weather_v2"), "weather")
        XCTAssertEqual(SajuFortuneClips.bucketID(forCategory: "medication_v2"), "medication")
        var weatherAlarm = fortuneAlarm(keys: oldWeather.map(\.cacheKey))
        weatherAlarm.bucketId = "weather"
        XCTAssertTrue(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: weatherAlarm, clips: clips, language: "ko"))
        var upgraded = weatherAlarm
        upgraded.bucketClipKeys = newWeather.map(\.cacheKey)
        XCTAssertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: upgraded, clips: clips, language: "ko"))
        XCTAssertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(record: weatherAlarm, clips: oldWeather, language: "ko"))
    }

    func test_cloneFortuneSavesAskForTheSajuSupplement() {
        let cloneAlarm = fortuneAlarm(keys: [], voice: clone)
        XCTAssertEqual(CheerVariety.cloneSupplementTheme(saved: cloneAlarm, previous: nil), "fortune")
        var cheer = cloneAlarm
        cheer.bucketId = CheerVariety.bucketID
        XCTAssertEqual(CheerVariety.cloneSupplementTheme(saved: cheer, previous: nil), "cheer")
        XCTAssertTrue(CheerVariety.cloneSupplementTheme(saved: cheer, previous: nil) == CheerVariety.bucketID)
        XCTAssertFalse(CheerVariety.cloneSupplementTheme(saved: cloneAlarm, previous: nil) == CheerVariety.bucketID)
        XCTAssertNil(CheerVariety.cloneSupplementTheme(saved: cloneAlarm, previous: cloneAlarm))
        XCTAssertNil(CheerVariety.cloneSupplementTheme(saved: fortuneAlarm(keys: []), previous: nil))
    }
}
