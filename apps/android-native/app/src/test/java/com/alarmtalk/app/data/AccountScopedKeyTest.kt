package com.alarmtalk.app.data

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.alarmtalk.app.sync.PrefetchTarget
import com.alarmtalk.app.sync.StockClipPrefetchPriority
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * 계정별 키는 **기기에 이미 저장된 값의 이름**이다 — 글자가 하나라도 바뀌면 직전 선택·기록이 말없이 사라진다.
 * 키를 만드는 곳을 `accountScopedKey` 하나로 모았으니, 각 저장소가 예전과 **같은 글자**로 쓰는지 실제 파일로 본다.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AccountScopedKeyTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun keys(prefsName: String): Set<String> =
        context.getSharedPreferences(prefsName, Context.MODE_PRIVATE).all.keys

    @Test
    fun `아이디가 비면 키가 없다`() {
        assertNull(accountScopedKey("default_voice", null))
        assertNull(accountScopedKey("default_voice", "  "))
        assertEquals("default_voice_u1", accountScopedKey("default_voice", " u1 "))
    }

    @Test
    fun `저장소마다 예전 키 글자 그대로 쓴다`() {
        DefaultVoicePreferenceStore(context).apply {
            set("u1", "mina")
            markSkipped("u2")
            markPreviewCardDismissed("u1")
        }
        assertEquals(
            setOf("default_voice_u1", "default_voice_setup_skipped_u2", "voice_preview_card_dismissed_u1"),
            keys("default_voice_preferences"),
        )

        DynamicPromptPreferenceStore(context).apply {
            saveLastFreeBucket("u1", "cheer")
            saveLastManualText("u1", "일어나")
        }
        assertEquals(
            setOf("last_free_bucket_u1", "last_manual_text_u1"),
            keys("dynamic_prompt_preferences").filter { it.endsWith("_u1") }.toSet(),
        )

        FormerReceivedAlarmStore(context).recordConverted(mapOf("u1" to setOf("a1")))
        assertEquals(setOf("pending_u1"), keys("voice_alarm_former_received_alarms"))

        StockClipPrefetchPriority.request(context, "u1", PrefetchTarget("mina", null))
        assertEquals(setOf("requested_u1", "wanted_u1"), keys("stock_clip_prefetch_priority"))
    }
}
