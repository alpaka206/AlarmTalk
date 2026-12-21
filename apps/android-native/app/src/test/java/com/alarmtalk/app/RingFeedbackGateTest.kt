package com.alarmtalk.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 알람이 울린 뒤 한 번 묻는 한 줄 질문 — `docs/spec/usage-events.md` §7.1. iOS 짝은 `RingFeedbackGateTests`. */
class RingFeedbackGateTest {
    @Test
    fun asksOnceAnAlarmHasRung() {
        assertTrue(RingFeedbackGate.shows(hasRung = true, done = false, hasAnyAlarm = true))
    }

    @Test
    fun doesNotAskBeforeAnyRing() {
        // 써 보지 않은 사람에게 어땠는지 묻지 않는다.
        assertFalse(RingFeedbackGate.shows(hasRung = false, done = false, hasAnyAlarm = true))
    }

    @Test
    fun doesNotAskAgainAfterAnAnswerOrDismissal() {
        assertFalse(RingFeedbackGate.shows(hasRung = true, done = true, hasAnyAlarm = true))
    }

    @Test
    fun answerKeysAreTheRecordedSteps() {
        // 두 앱이 같은 키로 적어야 답을 합쳐 셀 수 있다(`ring_feedback_<key>`).
        assertEquals(listOf("good", "voice_awkward", "not_waking", "hard_to_use"), RingFeedbackGate.answers.map { it.first })
    }
}
