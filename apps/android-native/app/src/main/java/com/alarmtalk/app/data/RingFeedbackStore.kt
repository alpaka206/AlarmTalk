package com.alarmtalk.app.data

import android.content.Context

/**
 * 알람이 울린 뒤 한 번 묻는 한 줄 질문('목소리 알람, 어땠어요?')의 상태 — `docs/spec/usage-events.md` §7.1.
 *
 * - **울렸다**는 기기 단위로 적는다. 울림 경로(`RingingService`)에는 계정이 없고, 여기서는 디스크에 한 줄만 쓴다
 *   (네트워크를 부르지 않는다).
 * - **답했다·닫았다**는 계정 단위다 — 한 번이면 그 계정에 다시 묻지 않는다.
 */
internal class RingFeedbackStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("ring_feedback", Context.MODE_PRIVATE)

    fun markRang() {
        if (!prefs.getBoolean(KEY_RANG, false)) prefs.edit().putBoolean(KEY_RANG, true).apply()
    }

    fun hasRung(): Boolean = prefs.getBoolean(KEY_RANG, false)

    fun isDone(userId: String?): Boolean = accountScopedKey(KEY_DONE, userId)?.let { prefs.getBoolean(it, false) } ?: true

    fun markDone(userId: String?) {
        val key = accountScopedKey(KEY_DONE, userId) ?: return
        prefs.edit().putBoolean(key, true).apply()
    }

    private companion object {
        const val KEY_RANG = "alarm_has_rung"
        const val KEY_DONE = "ring_feedback_done"
    }
}
