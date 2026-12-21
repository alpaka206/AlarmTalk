package com.alarmtalk.app

import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 서버 재사용(`cache_hit`)도 **한 번 센다**(2026-10-27 — `docs/spec/voice-and-message.md` §8). 그래서 사용 기록
 * `manual_result_reused`(server)는 새 제작과 같이 서버가 말한 정산 수단·사용월을 싣고, 광고 보상으로 셌으면 보상을 쓴 것으로
 * 적는다(`docs/spec/usage-events.md` §7). 기기 캐시 재사용(local)은 서버를 타지 않아 그대로 차감이 없다.
 */
class ManualServerReuseChargeWiringTest {
    @Test
    fun `서버 재사용 기록은 서버가 말한 정산 수단과 사용월을 싣고 광고 보상이면 보상 사용을 적는다`() {
        val body = functionBody(
            withoutLineComments(readSource("data/UsageSignals.kt")),
            "internal fun recordManualGenerationResult(",
        )
        // 재사용과 새 제작은 한 번의 기록이다 — 이름과 표시 칸만 다르고 정산 수단·사용월·보상 사용은 같이 싣는다.
        assertTrue(body.contains("val reused = response.cacheHit == true"))
        assertTrue(body.contains("if (reused) UsageEvents.MANUAL_RESULT_REUSED else UsageEvents.GENERATION_OUTCOME"))
        assertTrue(body.contains("reuseLocation = UsageEventProps.REUSE_SERVER.takeIf { reused }"))
        assertTrue(body.contains("chargedSource = response.chargedSource"))
        assertTrue(body.contains("usageMonth = response.usageMonth"))
        assertTrue(body.contains("if (response.chargedSource == UsageEventProps.CHARGED_AD) AdRewardAttempts.spent(context, requestId)"))
    }
}
