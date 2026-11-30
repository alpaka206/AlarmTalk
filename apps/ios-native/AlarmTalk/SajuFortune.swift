import Foundation

/// 사주 일진 운세 — 규칙의 단일 출처는 `docs/spec/voice-and-message.md` §5-1 「운세 — 사주 일진」.
///
/// 생일(양력)의 일간(그날의 천간)과 울리는 날의 일진 천간을 견줘 **십신** 열 가지 중 하나를 오늘의 테마로 정하고,
/// 테마마다 둔 문구 두 개를 열흘마다 번갈아 쓴다. 그래서 같은 사람은 스무 날 동안 같은 문구를 듣지 않는다.
/// 네트워크 없이 기기에서 계산한다 — 같은 생일·같은 날이면 두 앱이 같은 답을 내야 한다.
///
/// 안드로이드 짝은 `data/SajuFortune.kt` — **셈이 글자 그대로 같아야 한다**(안드로이드 `SajuFortuneTest` 와 같은 표를 양쪽 테스트에 둔다).
enum SajuFortune {
    /// 십신 수. 자리 순서 = 비견 · 겁재 · 식신 · 상관 · 편재 · 정재 · 편관 · 정관 · 편인 · 정인.
    static let themeCount = 10

    /// 테마마다 둔 문구 수.
    static let linesPerTheme = 2

    /// `fortune_v2` 묶음의 크기 — 서버 `stock-content.json` 의 항목 수와 같아야 한다.
    static let variantCount = themeCount * linesPerTheme

    /// 자시(23:31~)에 태어났으면 일주는 **다음 날**로 본다 — 사주의 하루는 자시에서 시작한다.
    /// 태어난 시각은 `FORTUNE_BIRTH_TIME_CHOICES` 의 구간 문자열이고, 마지막 구간이 `23:31~24:00` 이다.
    static let nextDayBirthTimePrefix = "23:31"

    /// 1970-01-01 부터 센 날 수(그레고리력, 시간대 없음). 안드로이드 `LocalDate.toEpochDay()` 와 같다.
    static func epochDay(year: Int, month: Int, day: Int) -> Int {
        // Howard Hinnant 의 days_from_civil — Foundation 의 시간대·달력 설정을 타지 않는다.
        let y = month <= 2 ? year - 1 : year
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    /// 그날의 60갑자 자리(0 = 갑자). 2024-01-01 이 갑자일, 2000-01-01 이 무오일이다. 날의 경계는 자정이다.
    static func sexagenaryDayIndex(epochDay: Int) -> Int { floorMod(epochDay + 17, 60) }

    /// 그날의 천간 자리(0 = 갑 … 9 = 계).
    static func dayStem(epochDay: Int) -> Int { sexagenaryDayIndex(epochDay: epochDay) % 10 }

    /// 일간 `dayMasterStem` 에게 `otherStem` 이 무엇인가(십신 자리 0..9). 안드로이드 `tenGodIndex` 와 같은 셈.
    static func tenGodIndex(dayMasterStem: Int, otherStem: Int) -> Int {
        let relation = floorMod(otherStem / 2 - dayMasterStem / 2, 5)
        let samePolarity = dayMasterStem % 2 == otherStem % 2
        return relation * 2 + (samePolarity ? 0 : 1)
    }

    /// 열흘(천간 한 바퀴)마다 0 ↔ 1 로 바뀌는 문구 자리. 천간 바퀴의 시작(갑일)에 맞물린다.
    static func lineIndex(epochDay: Int) -> Int { floorMod(floorDiv(epochDay + 17, 10), 2) }

    /// 생일(`yyyy-MM-dd`, 양력)·태어난 시각과 울리는 날로 고른 `fortune_v2` 자리(0..<`variantCount`).
    /// 생일을 읽을 수 없으면 nil — 부르는 쪽은 옛 셈(`BucketVariantResolver.fortuneThemeIndex`)으로 떨어진다.
    static func variantIndex(birthDate: String?, birthTime: String?, fireEpochDay: Int) -> Int? {
        guard let birth = birthDayPillarEpochDay(birthDate: birthDate, birthTime: birthTime) else { return nil }
        let theme = tenGodIndex(dayMasterStem: dayStem(epochDay: birth), otherStem: dayStem(epochDay: fireEpochDay))
        return theme * linesPerTheme + lineIndex(epochDay: fireEpochDay)
    }

    /// 기기 표준시로 본 그 시각의 날(epoch day).
    ///
    /// ⚠ **그레고리력으로 읽는다**(Codex #1002). 기기 달력이 일본력·불기력이면 `Calendar.current` 의 연도가 그 달력의 것이라
    /// (레이와 8년 등) 날이 통째로 어긋난다. 시간대만 넘겨받은 달력의 것을 쓴다.
    static func epochDay(millis: Int64, calendar: Calendar = .current) -> Int {
        let components = BucketVariantResolver.gregorian(timeZoneOf: calendar).dateComponents(
            [.year, .month, .day],
            from: Date(timeIntervalSince1970: TimeInterval(millis) / 1000)
        )
        return epochDay(year: components.year ?? 1970, month: components.month ?? 1, day: components.day ?? 1)
    }

    /// 일간을 구할 날 — 생일, 자시에 태어났으면 그다음 날.
    static func birthDayPillarEpochDay(birthDate: String?, birthTime: String?) -> Int? {
        guard let birth = parseBirthDate(birthDate) else { return nil }
        let bornAtJasi = (birthTime ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            .hasPrefix(nextDayBirthTimePrefix)
        return bornAtJasi ? birth + 1 : birth
    }

    /// `yyyy-MM-dd` → epoch day. 없는 날(2월 30일 등)은 nil — 안드로이드 `LocalDate.parse` 의 엄격한 판정과 같다.
    static func parseBirthDate(_ raw: String?) -> Int? {
        let text = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }),
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]),
              (1...12).contains(month), day >= 1, day <= daysInMonth(year: year, month: month)
        else { return nil }
        return epochDay(year: year, month: month, day: day)
    }

    private static func daysInMonth(year: Int, month: Int) -> Int {
        switch month {
        case 2:
            let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
            return leap ? 29 : 28
        case 4, 6, 9, 11:
            return 30
        default:
            return 31
        }
    }

    private static func floorMod(_ value: Int, _ modulus: Int) -> Int {
        ((value % modulus) + modulus) % modulus
    }

    private static func floorDiv(_ value: Int, _ divisor: Int) -> Int {
        let quotient = value / divisor
        return (value % divisor != 0 && (value < 0) != (divisor < 0)) ? quotient - 1 : quotient
    }
}

/// 사주 운세 묶음(`fortune_v2`)을 **언제 묶는가** — 안드로이드 `data/SajuFortune.kt` 의 `hasCompleteSajuFortuneSet`·
/// `stockCategoryForBucket` 짝. 묶는 곳(편집기·재바인더·기본 목소리 대체)이 모두 이것을 부른다.
enum SajuFortuneClips {
    /// 운세 테마의 버킷 id — 알람 행에는 언제나 이 값이 적힌다(묶은 클립이 사주 묶음이어도).
    static let bucketID = "fortune"

    /// 사주 운세 묶음의 저장 카테고리(테마는 `fortune`). 옛 앱은 이 카테고리를 몰라 지나치고 옛 운세 5개를 계속 쓴다.
    static let category = "fortune_v2"

    /// **새 앱만 묶는 새 묶음** — 테마 → (카테고리, 크기). 옛 앱은 이 카테고리를 몰라 옛 묶음을 계속 쓴다(2026-11-30 오너).
    /// 안드로이드 `UpdatedStockSets` 짝 — 서버 `stock-content.json` 의 묶음과 같아야 한다. 자리 축은 옛 묶음과 같다.
    static let updatedSets: [String: (category: String, count: Int)] = [
        bucketID: (category, SajuFortune.variantCount),
        "weather": ("weather_v2", BucketVariantResolver.weatherClipCount),
        "medication": ("medication_v2", 2),
    ]

    /// 이 목소리·언어로 `category` 묶음이 **빠짐없이** 있는가(자리 0..<`count`).
    /// 자리 번호가 곧 조건이라(날씨·운세), 하나라도 빠진 묶음을 순서대로 묶으면 뒤 자리가 밀려 다른 조건의 문구를 튼다.
    static func hasCompleteSet(clips: [StockClip], voiceProfileID: String?, language: String, category: String, count: Int) -> Bool {
        guard let voiceProfileID = voiceProfileID?.trimmingCharacters(in: .whitespacesAndNewlines),
              !voiceProfileID.isEmpty, count > 0 else { return false }
        let variants = Set(
            clips
                .filter {
                    $0.voiceProfileId == voiceProfileID && $0.category == category
                        && ($0.language ?? "ko") == language
                }
                .compactMap(\.variant)
        )
        return variants == Set(0..<count)
    }

    /// 이 목소리·언어로 사주 운세 묶음(20)이 빠짐없이 있는가.
    static func hasCompleteSet(clips: [StockClip], voiceProfileID: String?, language: String) -> Bool {
        hasCompleteSet(clips: clips, voiceProfileID: voiceProfileID, language: language, category: category, count: SajuFortune.variantCount)
    }

    /// 테마 `bucket` 을 묶을 때 쓸 클립 카테고리 — 그 테마의 새 묶음(`updatedSets`)이 다 있으면 그 카테고리, 아니면 옛 묶음.
    /// 알람의 `bucketId` 는 바꾸지 않는다 — 운세는 묶은 클립 수로 셈이 갈린다(울릴 때 자리는 `BucketVariantResolver`).
    /// 짝: 안드로이드 `stockCategoryForBucket`.
    static func stockCategory(forBucket bucket: String, clips: [StockClip], voiceProfileID: String?, language: String) -> String {
        guard let updated = updatedSets[bucket],
              hasCompleteSet(clips: clips, voiceProfileID: voiceProfileID, language: language, category: updated.category, count: updated.count)
        else { return bucket }
        return updated.category
    }

    /// 클립의 카테고리 → 알람 행에 적을 버킷 id. 새 묶음 클립도 행에는 옛 테마 이름(`fortune`·`weather`·`medication`)으로 적는다.
    static func bucketID(forCategory category: String?) -> String? {
        guard let category else { return nil }
        return updatedSets.first { $0.value.category == category }?.key ?? category
    }
}
