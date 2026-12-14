package com.alarmtalk.app.ads

import com.alarmtalk.app.PaidVoiceAccess
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 목록 끝 배너는 **무료가 확인된** 계정에만 뜬다(스펙 ad-rewards §2-1). */
class BannerAdGateTest {
    private fun shows(
        serverEnabled: Boolean = true,
        configured: Boolean = true,
        subscriptionLoaded: Boolean = true,
        access: PaidVoiceAccess = PaidVoiceAccess.NotEntitled,
    ) = BannerAdGate.shows(serverEnabled, configured, subscriptionLoaded, access)

    @Test
    fun `무료가 확인되고 스위치와 단위가 있으면 그린다`() {
        assertTrue(shows())
    }

    @Test
    fun `이용권이 있거나 모르면 그리지 않는다`() {
        assertFalse(shows(access = PaidVoiceAccess.Entitled))
        assertFalse(shows(access = PaidVoiceAccess.Unknown))
    }

    @Test
    fun `구독 현황을 받기 전에는 세션이 무료여도 그리지 않는다`() {
        assertFalse(shows(subscriptionLoaded = false))
    }

    @Test
    fun `서버 스위치가 꺼졌거나 이 빌드에 단위가 없으면 그리지 않는다`() {
        assertFalse(shows(serverEnabled = false))
        assertFalse(shows(configured = false))
    }
}
