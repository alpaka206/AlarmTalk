package com.alarmtalk.app

import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.IntSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 2026-12-30 오너 요청 두 가지의 공용 부품을 실제로 그려서 본다.
 *  - 기다리는 버튼([BusyButtonLabel])은 진행 중으로 바뀌어도 **크기가 그대로**다 — 눌렀더니 버튼이 줄거나 늘면 옆 버튼이 밀린다.
 *  - 칸 떠나기([onFocusLeave])는 **떠나는 순간 한 번**만 불린다 — 처음 그려질 때의 '초점 없음' 은 떠난 것이 아니다.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class BusyButtonAndFocusLeaveTest {

    @Test
    fun `기다리는 버튼은 진행 중으로 바뀌어도 크기가 같다`() {
        val sizes = measure(
            "인증 받기" to { EmailVerifyButton(verified = false, codeSent = false, enabled = true, onClick = {}) },
            "인증 받기·보내는 중" to {
                EmailVerifyButton(verified = false, codeSent = false, enabled = false, onClick = {}, busy = true)
            },
            "주 버튼" to { GradientCta(text = "로그인", onClick = {}) },
            "주 버튼·로그인 중" to { GradientCta(text = "로그인", onClick = {}, busy = true, busyText = "로그인 중") },
            "라벨" to { BusyButtonLabel(text = "이전 구매 복원", busy = false, busyText = "복원하는 중") },
            "라벨·복원하는 중" to { BusyButtonLabel(text = "이전 구매 복원", busy = true, busyText = "복원하는 중") },
        )
        assertEquals(sizes.getValue("인증 받기"), sizes.getValue("인증 받기·보내는 중"))
        assertEquals(sizes.getValue("주 버튼"), sizes.getValue("주 버튼·로그인 중"))
        assertEquals(sizes.getValue("라벨"), sizes.getValue("라벨·복원하는 중"))
    }

    @Test
    fun `칸을 떠나는 순간에만 한 번 불린다`() {
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val requester = FocusRequester()
        var focusManager: FocusManager? = null
        var leaves = 0
        activity.setContent {
            focusManager = LocalFocusManager.current
            BasicTextField(
                value = "abc",
                onValueChange = {},
                modifier = Modifier
                    .onFocusLeave { leaves++ }
                    .focusRequester(requester),
            )
        }
        idle()
        // 처음 그려질 때는 초점이 없지만 떠난 것이 아니다.
        assertEquals(0, leaves)

        requester.requestFocus()
        idle()
        assertEquals("초점을 얻는 것은 떠나기가 아니다", 0, leaves)

        focusManager!!.clearFocus()
        idle()
        assertEquals(1, leaves)

        // 다시 초점 없음이 와도(이미 떠났다) 또 부르지 않는다.
        focusManager!!.clearFocus()
        idle()
        assertEquals(1, leaves)
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun measure(vararg items: Pair<String, @Composable () -> Unit>): Map<String, IntSize> {
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val measured = linkedMapOf<String, IntSize>()
        activity.setContent {
            Column {
                items.forEach { (name, content) ->
                    Box(Modifier.onGloballyPositioned { measured[name] = it.size }) { content() }
                }
            }
        }
        idle()
        assertTrue("그려지지 않은 항목이 있다", measured.size == items.size)
        return measured
    }
}
