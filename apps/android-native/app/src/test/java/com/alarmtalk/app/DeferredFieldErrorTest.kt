package com.alarmtalk.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 입력칸 오류는 **칸을 떠날 때·제출할 때 처음** 뜨고, 맞게 고치는 순간 사라진다 — 늦게 꾸짖고 일찍 칭찬한다
 * (2026-12-30 오너 "입력 검사는 다음 칸으로 넘어갈 때만"). [DeferredFieldError] 의 시점 규칙만 본다 — 판정(형식·규칙)은
 * 각 칸의 단일 출처(`AuthEmailFormatTest`·`NewPasswordCheckTest`)가 본다.
 */
class DeferredFieldErrorTest {

    @Test
    fun `치는 동안에는 틀려도 오류를 띄우지 않는다`() {
        val error = DeferredFieldError()
        // "abc" → "abc@" → "abc@ex" — 모두 형식에 안 맞지만 아직 칸을 떠나지 않았다.
        repeat(3) { error.onValidity(invalid = true) }
        assertFalse(error.shows(invalid = true))
    }

    @Test
    fun `칸을 떠날 때 틀렸으면 그때 처음 뜬다`() {
        val error = DeferredFieldError()
        error.reveal(invalid = true)
        assertTrue(error.shows(invalid = true))
    }

    @Test
    fun `떠날 때 맞았으면 뜨지 않는다`() {
        val error = DeferredFieldError()
        error.reveal(invalid = false)
        assertFalse(error.shows(invalid = false))
        // 그 뒤 치는 중에 틀려도 다음에 떠날 때까지는 말하지 않는다.
        error.onValidity(invalid = true)
        assertFalse(error.shows(invalid = true))
    }

    @Test
    fun `뜬 오류는 맞게 고치는 순간 사라지고 다시 틀려도 떠나기 전에는 돌아오지 않는다`() {
        val error = DeferredFieldError()
        error.reveal(invalid = true)
        // 아직 틀린 채로 고치는 중 — 오류는 남는다(고칠 칸이 어디인지 계속 보인다).
        error.onValidity(invalid = true)
        assertTrue(error.shows(invalid = true))
        // 맞게 됐다 — 곧바로 사라진다.
        error.onValidity(invalid = false)
        assertFalse(error.shows(invalid = false))
        // 다시 틀리게 쳐도 치는 중에는 새로 꾸짖지 않는다.
        error.onValidity(invalid = true)
        assertFalse(error.shows(invalid = true))
        // 떠나면 다시 뜬다.
        error.reveal(invalid = true)
        assertTrue(error.shows(invalid = true))
    }

    @Test
    fun `다른 칸이 바뀌어 맞게 되면 그 자리에서 그리지 않는다`() {
        // 비밀번호 확인 칸의 '일치하지 않아요' — 위 비밀번호 칸을 고쳐 같아지면 확인 칸은 건드리지 않았어도 사라져야 한다.
        val error = DeferredFieldError()
        error.reveal(invalid = true)
        assertFalse(error.shows(invalid = false))
    }

    @Test
    fun `제출을 누르면 떠나지 않은 칸도 검사해 보인다`() {
        val error = DeferredFieldError()
        // 칸에 머문 채 제출 — reveal 은 떠나기와 제출이 같은 문이다.
        error.reveal(invalid = true)
        assertTrue(error.shows(invalid = true))
    }

    @Test
    fun `문맥이 바뀌면 처음으로 돌아간다`() {
        val error = DeferredFieldError()
        error.reveal(invalid = true)
        error.reset()
        assertFalse(error.shows(invalid = true))
    }
}
