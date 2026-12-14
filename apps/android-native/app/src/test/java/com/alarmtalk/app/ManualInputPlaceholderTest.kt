package com.alarmtalk.app

import org.junit.Assert.assertEquals
import org.junit.Test

/** 직접 입력 칸의 예문(2026-12-14) — 빈 칸에 하나를 흐리게 보인다. iOS 짝은 `VoiceSetupTargetTests` 의 예문 테스트. */
class ManualInputPlaceholderTest {
    private val format: (String) -> String = { "예: $it" }

    @Test
    fun rotatesThroughExamples() {
        val examples = listOf("하나", "둘", "셋")
        assertEquals("예: 하나", manualInputPlaceholder(examples, 0, format, "기본"))
        assertEquals("예: 둘", manualInputPlaceholder(examples, 4, format, "기본"))
    }

    @Test
    fun fallsBackWithoutExamples() {
        assertEquals("기본", manualInputPlaceholder(listOf("  "), 3, format, "기본"))
        assertEquals("기본", manualInputPlaceholder(emptyList(), 0, format, "기본"))
    }
}
