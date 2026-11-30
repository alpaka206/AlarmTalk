package com.alarmtalk.app.data

import com.alarmtalk.app.network.StockClip
import java.time.LocalDate
import java.time.format.DateTimeParseException

/** 운세 테마의 버킷 id — 알람 행에는 언제나 이 값이 적힌다(묶은 클립이 사주 묶음이어도). */
const val FORTUNE_BUCKET_ID = "fortune"

/**
 * 사주 운세 묶음의 저장 카테고리(테마는 `fortune`). 옛 앱은 이 카테고리를 몰라 지나치고 옛 운세 5개를 계속 쓴다 —
 * 그래서 새 문구를 `fortune` 뒤에 잇지 않고 따로 뒀다(응원 `cheer_v2` 와 같은 이유, 스펙 §5-4).
 */
const val SAJU_FORTUNE_CATEGORY = "fortune_v2"

/**
 * **새 앱만 묶는 새 묶음** — 테마 → (카테고리, 크기). 옛 앱은 이 카테고리를 몰라 지나치고 옛 묶음을 계속 쓴다(2026-11-30 오너
 * "업데이트 이전에도 잘 되고, 업데이트 이후 사람들은 이걸로"). 서버 `stock-content.json` 의 묶음과 같아야 한다
 * (`packages/shared/test/stock-content.test.ts` 가 개수를 고정한다). 자리 축은 옛 묶음과 같다 — 날씨 조건·약 회전·운세 십신.
 */
internal val UpdatedStockSets: Map<String, Pair<String, Int>> = mapOf(
    FORTUNE_BUCKET_ID to (SAJU_FORTUNE_CATEGORY to SajuFortune.VARIANT_COUNT),
    "weather" to ("weather_v2" to WEATHER_CLONE_CLIP_COUNT),
    "medication" to ("medication_v2" to 2),
)

/**
 * 이 목소리·언어로 [category] 묶음이 **빠짐없이** 있는가(자리 0 until [count]).
 * 자리 번호가 곧 조건이라(날씨·운세), 하나라도 빠진 묶음을 순서대로 묶으면 뒤 자리가 밀려 다른 조건의 문구를 튼다.
 */
fun hasCompleteStockSet(
    clips: List<StockClip>,
    voiceProfileId: String?,
    language: String,
    category: String,
    count: Int,
): Boolean {
    if (voiceProfileId.isNullOrBlank() || count <= 0) return false
    val variants = clips
        .filter {
            it.voiceProfileId == voiceProfileId &&
                it.category == category &&
                (it.language ?: "ko") == language
        }
        .map { it.variant }
        .toSet()
    return variants == (0 until count).toSet()
}

/** 이 목소리·언어로 사주 운세 묶음(20)이 빠짐없이 있는가. */
fun hasCompleteSajuFortuneSet(clips: List<StockClip>, voiceProfileId: String?, language: String): Boolean =
    hasCompleteStockSet(clips, voiceProfileId, language, SAJU_FORTUNE_CATEGORY, SajuFortune.VARIANT_COUNT)

/**
 * 테마 [bucket] 을 묶을 때 쓸 클립 카테고리 — **묶는 곳(편집기·재바인더·기본 목소리 대체)이 모두 이것을 부른다.**
 * 그 테마의 새 묶음([UpdatedStockSets] — 사주 운세·새 날씨·새 약)이 이 목소리·언어로 다 있으면 그 카테고리, 아니면 옛 묶음
 * (테마 이름 그대로). 알람의 `bucketId` 는 바꾸지 않는다 — 운세는 묶은 클립 수로 셈이 갈린다([AlarmEntity.bucketVariantIndex]).
 */
fun stockCategoryForBucket(
    bucket: String,
    clips: List<StockClip>,
    voiceProfileId: String?,
    language: String,
): String {
    val (category, count) = UpdatedStockSets[bucket] ?: return bucket
    return if (hasCompleteStockSet(clips, voiceProfileId, language, category, count)) category else bucket
}

/**
 * 사주 일진 운세 — 규칙의 단일 출처는 `docs/spec/voice-and-message.md` §5-1 「운세 — 사주 일진」.
 *
 * 생일(양력)의 일간(그날의 천간)과 울리는 날의 일진 천간을 견줘 **십신** 열 가지 중 하나를 오늘의 테마로 정하고,
 * 테마마다 둔 문구 두 개를 열흘마다 번갈아 쓴다. 그래서 같은 사람은 스무 날 동안 같은 문구를 듣지 않는다.
 * 네트워크 없이 기기에서 계산한다 — 같은 생일·같은 날이면 두 앱이 같은 답을 내야 한다.
 *
 * iOS 짝은 `SajuFortune.swift` — **셈이 글자 그대로 같아야 한다**(`SajuFortuneTest` 의 표가 양쪽에 같다).
 */
object SajuFortune {
    /** 십신 수. 자리 순서 = 비견 · 겁재 · 식신 · 상관 · 편재 · 정재 · 편관 · 정관 · 편인 · 정인. */
    const val THEME_COUNT = 10

    /** 테마마다 둔 문구 수. */
    const val LINES_PER_THEME = 2

    /** `fortune_v2` 묶음의 크기 — 서버 `stock-content.json` 의 항목 수와 같아야 한다. */
    const val VARIANT_COUNT = THEME_COUNT * LINES_PER_THEME

    /**
     * 그날의 60갑자 자리(0 = 갑자). 2024-01-01 이 갑자일, 2000-01-01 이 무오일이다
     * (율리우스 적일 `(JDN - 11) mod 60` 과 같은 셈). 날의 경계는 자정이다.
     */
    fun sexagenaryDayIndex(date: LocalDate): Int = Math.floorMod(date.toEpochDay() + 17, 60L).toInt()

    /** 그날의 천간 자리(0 = 갑 … 9 = 계). */
    fun dayStem(date: LocalDate): Int = sexagenaryDayIndex(date) % 10

    /**
     * 일간 [dayMasterStem] 에게 [otherStem] 이 무엇인가(십신 자리 0..9).
     * 천간의 오행 = 자리 / 2(목 화 토 금 수), 음양 = 자리 % 2(0 양 · 1 음).
     * 오행 관계 = 같음(비견·겁재) / 내가 낳음(식신·상관) / 내가 이김(편재·정재) / 나를 이김(편관·정관) / 나를 낳음(편인·정인),
     * 음양이 같으면 앞의 것이다.
     */
    fun tenGodIndex(dayMasterStem: Int, otherStem: Int): Int {
        val relation = Math.floorMod(otherStem / 2 - dayMasterStem / 2, 5)
        val samePolarity = dayMasterStem % 2 == otherStem % 2
        return relation * 2 + if (samePolarity) 0 else 1
    }

    /** 열흘(천간 한 바퀴)마다 0 ↔ 1 로 바뀌는 문구 자리. 천간 바퀴의 시작(갑일)에 맞물린다. */
    fun lineIndex(date: LocalDate): Int = Math.floorMod(Math.floorDiv(date.toEpochDay() + 17, 10L), 2L).toInt()

    /**
     * 자시(23:31~)에 태어났으면 일주는 **다음 날**로 본다 — 사주의 하루는 자시에서 시작한다.
     * 태어난 시각은 `FORTUNE_BIRTH_TIME_CHOICES` 의 구간 문자열이고, 마지막 구간이 `23:31~24:00` 이다.
     */
    const val NEXT_DAY_BIRTH_TIME_PREFIX = "23:31"

    /**
     * 생일 [birthDate](`yyyy-MM-dd`, 양력)·태어난 시각 [birthTime] 과 울리는 날 [fireDate] 로 고른 `fortune_v2` 자리
     * (0 until [VARIANT_COUNT]). 생일을 읽을 수 없으면 null — 부르는 쪽은 옛 셈([fortuneThemeIndex])으로 떨어진다.
     */
    fun variantIndex(birthDate: String?, birthTime: String?, fireDate: LocalDate): Int? {
        val birth = birthDayPillarDate(birthDate, birthTime) ?: return null
        val theme = tenGodIndex(dayStem(birth), dayStem(fireDate))
        return theme * LINES_PER_THEME + lineIndex(fireDate)
    }

    /** 일간을 구할 날 — 생일, 자시에 태어났으면 그다음 날. */
    internal fun birthDayPillarDate(birthDate: String?, birthTime: String?): LocalDate? {
        val birth = parseBirthDate(birthDate) ?: return null
        val bornAtJasi = birthTime?.trim().orEmpty().startsWith(NEXT_DAY_BIRTH_TIME_PREFIX)
        return if (bornAtJasi) birth.plusDays(1) else birth
    }

    internal fun parseBirthDate(raw: String?): LocalDate? {
        val text = raw?.trim().orEmpty()
        if (text.isEmpty()) return null
        return try {
            LocalDate.parse(text)
        } catch (_: DateTimeParseException) {
            null
        }
    }
}
