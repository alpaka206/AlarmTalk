package com.alarmtalk.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 받기 화면이 기다리는 것은 **첫 알람에 쓸 기본 목소리 하나**다(2026-12-14 — `docs/spec/voice-and-message.md`
 * 「세는 법과 받기 화면」). 넷을 다 기다리던 규칙으로 되돌아가면 첫 실행이 다시 1분 반~4분 멈춘다.
 */
class VoiceSetupTargetTest {
    private val system = listOf("sys-1", "sys-2", "sys-3", "sys-4")

    @Test
    fun waitsForTheVoiceTheAlarmGateWillCheck() {
        assertEquals("sys-2", voiceSetupTargetVoiceId(gateVoiceId = "sys-2", systemVoiceIds = system))
    }

    @Test
    fun fallsBackToTheFirstDefaultVoiceWhenTheGateVoiceIsUnknownOrNotADefaultVoice() {
        assertEquals("sys-1", voiceSetupTargetVoiceId(gateVoiceId = null, systemVoiceIds = system))
        // 내 목소리의 준비는 이 화면이 받는 것이 아니다.
        assertEquals("sys-1", voiceSetupTargetVoiceId(gateVoiceId = "clone-9", systemVoiceIds = system))
    }

    @Test
    fun hasNoTargetWithoutDefaultVoices() {
        assertNull(voiceSetupTargetVoiceId(gateVoiceId = "sys-1", systemVoiceIds = emptyList()))
    }

    @Test
    fun closesOnlyWhenThatVoiceIsFullyDownloaded() {
        assertTrue(voiceSetupTargetReady(67 to 67))
        assertFalse(voiceSetupTargetReady(66 to 67))
    }

    @Test
    fun unknownOrEmptyProgressDoesNotClose() {
        // 모른다(매니페스트 전)·받을 것이 없다 — 파일이 생겼다는 증거가 아니다.
        assertFalse(voiceSetupTargetReady(null))
        assertFalse(voiceSetupTargetReady(0 to 0))
    }
}
