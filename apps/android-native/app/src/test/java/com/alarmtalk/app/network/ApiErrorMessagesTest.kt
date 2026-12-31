package com.alarmtalk.app.network

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.alarmtalk.app.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **에러 코드 → 문구 표**에서 계정(설치 식별자) 갈래만 고정한다.
 *
 * 표 전체를 훑지 않는 이유는 CLAUDE.md 가 "모든 코드에 문구를 둘 필요는 없다" 고
 * 정해 두었기 때문이다 — 비어 있는 것이 정상인 코드가 많다. 여기서는 **비어 있으면
 * 안 되는** 것만 못 박는다.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko")
class ApiErrorMessagesTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    /**
     * 설치 식별자로 세션을 받지 못한 세 코드(`packages/shared/src/schemas/error-codes.ts`). 시작 화면이 이 문장과 '다시 시도' 를
     * 그린다 — 비어 있으면 서버의 영어 문장이 그대로 나간다. iOS `APIErrorMessages.swift` 와 짝이다.
     */
    @Test
    fun 설치_세션_실패_코드에는_문구가_있다() {
        mapOf(
            "INSTALL_ID_INVALID" to R.string.api_error_install_id_invalid,
            "INSTALL_ALREADY_LINKED" to R.string.api_error_install_already_linked,
            "AUTH_INSTALL_FAILED" to R.string.api_error_auth_install_failed,
        ).forEach { (code, res) ->
            val message = apiErrorMessage(context, code)
            assertNotNull("$code 에 문구가 없다", message)
            assertEquals(context.getString(res), message)
        }
    }

    /**
     * 세션이 끊긴 코드는 '다시 로그인' 을 말하면 안 된다 — 로그인 화면이 없다(2026-12-30). 앱은 같은 설치 식별자로 조용히
     * 되찾는다.
     */
    @Test
    fun 세션이_끊긴_코드는_로그인을_말하지_않는다() {
        listOf("TOKEN_REVOKED", "AUTH_TOKEN_EXPIRED", "AUTH_USER_NOT_FOUND").forEach { code ->
            val message = apiErrorMessage(context, code)
            assertNotNull("$code 에 문구가 없다", message)
            assertFalse("$code 문구가 로그인을 말한다: $message", message!!.contains("로그인"))
        }
    }

    /** 옛 로그인 코드는 표에서 지웠다 — 새 앱이 받을 일이 없다(옛 라우트는 옛 앱 때문에만 남아 있다). */
    @Test
    fun 옛_로그인_코드는_표에_없다() {
        listOf("AUTH_INVALID_CREDENTIALS", "AUTH_EMAIL_INVALID", "AUTH_EMAIL_CODE_INVALID").forEach { code ->
            assertNull("$code 가 아직 표에 있다", apiErrorMessage(context, code))
        }
    }
}
