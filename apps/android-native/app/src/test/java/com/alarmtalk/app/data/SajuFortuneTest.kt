package com.alarmtalk.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

/**
 * 사주 일진 운세는 **두 앱이 같은 답을 내야 한다** — 네트워크 없이 각 기기가 따로 계산한다.
 *
 * ⚠ **아래 표는 iOS `SajuFortuneTests` 와 글자 하나까지 같아야 한다.** 한쪽을 고치면 다른 쪽 테스트가 깨지도록 양쪽에 박아 둔다.
 */
class SajuFortuneTest {

    private val stems = "갑을병정무기경신임계"
    private val branches = "자축인묘진사오미신유술해"

    private fun pillar(date: String): String {
        val index = SajuFortune.sexagenaryDayIndex(LocalDate.parse(date))
        return "${stems[index % 10]}${branches[index % 12]}"
    }

    @Test
    fun dayPillarMatchesPublishedAlmanacs() {
        // 만세력에 실린 값(2024-01-01 갑자일 · 2000-01-01 무오일 · 1900-01-01 갑술일).
        assertEquals("갑자", pillar("2024-01-01"))
        assertEquals("무오", pillar("2000-01-01"))
        assertEquals("갑술", pillar("1900-01-01"))
        assertEquals("정해", pillar("1994-03-02"))
        assertEquals("무신", pillar("2026-11-30"))
    }

    @Test
    fun tenGodsFollowFiveElementsAndPolarity() {
        // 일간 갑(목·양) 기준: 갑 비견, 을 겁재, 병 식신, 정 상관, 무 편재, 기 정재, 경 편관, 신 정관, 임 편인, 계 정인.
        assertEquals((0 until 10).toList(), (0 until 10).map { SajuFortune.tenGodIndex(0, it) })
        // 일간 무(토·양)에게 갑(목·양)은 나를 이기는 같은 음양 = 편관.
        assertEquals(6, SajuFortune.tenGodIndex(4, 0))
        // 일간 정(화·음)에게 무(토·양)는 내가 낳는 다른 음양 = 상관.
        assertEquals(3, SajuFortune.tenGodIndex(3, 4))
    }

    @Test
    fun matchesTheSharedCrossPlatformTable() {
        val cases = listOf(
            Case("1994-03-02", "05:30~07:30", "2026-08-18", 18),
            Case("1988-11-27", "시간 모름", "2026-08-18", 16),
            Case("1994-03-02", "05:30~07:30", "2026-08-19", 16),
            Case("2000-01-01", "", "2024-01-01", 12),
            Case("1969-12-31", "", "1970-01-01", 3),
            Case("1994-03-02", "", "2026-11-30", 6),
            // 자시(23:31~)에 태어나면 일간은 다음 날(1994-03-03 무자일, 무)로 본다 — 무에게 무는 비견.
            Case("1994-03-02", "23:31~24:00", "2026-11-30", 0),
        )
        for (c in cases) {
            assertEquals(
                "${c.birthDate} ${c.birthTime} → ${c.fireDate}",
                c.expected,
                SajuFortune.variantIndex(c.birthDate, c.birthTime, LocalDate.parse(c.fireDate)),
            )
        }
    }

    private data class Case(val birthDate: String, val birthTime: String, val fireDate: String, val expected: Int)

    @Test
    fun everyTwentyDaysCoverAllTwentyLines() {
        // 어느 날부터 세든 스무 날이면 스무 자리가 한 번씩 나온다 — 같은 사람이 스무 날 안에 같은 문구를 듣지 않는다.
        for (startOffset in 0L until 10L) {
            val start = LocalDate.parse("2026-11-30").plusDays(startOffset)
            val picked = (0L until 20L).map { SajuFortune.variantIndex("1994-03-02", null, start.plusDays(it))!! }
            assertEquals(start.toString(), (0 until SajuFortune.VARIANT_COUNT).toSet(), picked.toSet())
        }
    }

    @Test
    fun unreadableBirthDateFallsBack() {
        assertNull(SajuFortune.variantIndex(null, null, LocalDate.parse("2026-11-30")))
        assertNull(SajuFortune.variantIndex("", null, LocalDate.parse("2026-11-30")))
        assertNull(SajuFortune.variantIndex("1990-02-30", null, LocalDate.parse("2026-11-30")))
        assertEquals(
            SajuFortune.variantIndex("1994-03-02", null, LocalDate.parse("2026-11-30")),
            SajuFortune.variantIndex(" 1994-03-02 ", " 시간 모름 ", LocalDate.parse("2026-11-30")),
        )
    }
}
