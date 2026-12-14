package com.alarmtalk.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 알람 목록의 '내 목소리 녹음' 안내 카드 — `docs/spec/voice-and-message.md` §4-1 「미리듣기로 가는 입구」. */
class VoicePreviewEntryGateTest {
    private fun shows(
        confirmedFree: Boolean = true,
        voicesLoaded: Boolean = true,
        hasOwnVoice: Boolean = false,
        hasDraft: Boolean = false,
        hasAnyAlarm: Boolean = true,
        dismissed: Boolean = false,
    ) = VoicePreviewEntryGate.shows(confirmedFree, voicesLoaded, hasOwnVoice, hasDraft, hasAnyAlarm, dismissed)

    @Test
    fun showsForConfirmedFreeAccountWithAlarmAndNoVoice() {
        assertTrue(shows())
    }

    @Test
    fun hiddenUntilFreeIsConfirmed() {
        // 응답 전의 기본값을 '무료' 로 읽지 않는다 — 결제한 사람에게 결제 안내가 번쩍인다.
        assertFalse(shows(confirmedFree = false))
    }

    @Test
    fun hiddenBeforeFirstAlarm() {
        // 첫 알람 전에는 빈 상태 카드 하나만 말한다.
        assertFalse(shows(hasAnyAlarm = false))
    }

    @Test
    fun hiddenWhenVoiceListUnknownOrVoiceExists() {
        assertFalse(shows(voicesLoaded = false))
        assertFalse(shows(hasOwnVoice = true))
        assertFalse(shows(hasDraft = true))
    }

    @Test
    fun staysHiddenOnceDismissed() {
        assertFalse(shows(dismissed = true))
    }
}
