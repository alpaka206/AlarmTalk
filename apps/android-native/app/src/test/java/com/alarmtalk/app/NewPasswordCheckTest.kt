package com.alarmtalk.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 가입·비밀번호 재설정이 함께 쓰는 새 비밀번호 판정 — 서버 `PasswordSchema`(8~128자 + 영문·숫자)와 같은 경계. */
class NewPasswordCheckTest {
    @Test
    fun `경계는 서버 스키마와 같은 8자와 128자다`() {
        assertEquals(8, PasswordMinLength)
        assertEquals(128, PasswordMaxLength)
        assertFalse(NewPasswordCheck("abc1234", "abc1234").policyValid)
        assertTrue(NewPasswordCheck("abc12345", "abc12345").policyValid)
        val longest = "a1" + "b".repeat(126)
        assertTrue(NewPasswordCheck(longest, longest).policyValid)
        assertFalse(NewPasswordCheck(longest + "c", longest + "c").policyValid)
    }

    @Test
    fun `영문과 숫자가 모두 있어야 하고 확인 칸과 같아야 한다`() {
        assertFalse(NewPasswordCheck("abcdefgh", "abcdefgh").hasLetterAndDigit)
        assertFalse(NewPasswordCheck("12345678", "12345678").hasLetterAndDigit)
        assertTrue(NewPasswordCheck("abc12345", "abc12345").matches)
        assertFalse(NewPasswordCheck("abc12345", "abc12346").matches)
        // 비어 있으면 같아도 '일치' 로 치지 않는다.
        assertFalse(NewPasswordCheck("", "").matches)
    }
}
