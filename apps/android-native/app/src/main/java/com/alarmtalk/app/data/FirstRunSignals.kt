package com.alarmtalk.app.data

import android.content.Context

/**
 * 로그인 뒤 첫 경험의 단계(`onboarding_step`, `docs/spec/usage-events.md` §7.1)를 **한 실행에 한 번씩** 적는다.
 *
 * 화면이 다시 그려질 때마다(탭을 오갈 때마다) 같은 단계가 쌓이면 건수가 뜻을 잃는다 — 분석은 "몇 명이 그 단계를
 * 지났는가" 만 본다. 그래서 계정·단계 한 쌍을 이 프로세스가 사는 동안 한 번만 적는다. 기록만 하고 전송은 하지 않는다
 * (전송은 앱이 열릴 때·주기 워커가 한다).
 */
internal object FirstRunSignals {
    private val recorded = java.util.Collections.synchronizedSet(mutableSetOf<String>())

    fun record(context: Context, step: String, accountId: String? = null) {
        if (!recorded.add("${accountId.orEmpty()}:$step")) return
        UsageSignals.record(
            context,
            UsageEvents.ONBOARDING_STEP,
            props = UsageEventProps(step = step),
        )
    }

    /** 테스트 전용 — 프로세스가 기억한 단계를 비운다. */
    internal fun resetForTest() = recorded.clear()
}
