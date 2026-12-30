package com.alarmtalk.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 2026-12-30 오너: "입력 검사 하는 곳들 다음 칸으로 넘어갈 때만 해줘. 버튼 눌렀을 때 로딩 걸리는 곳들은 버튼을 잠그고 스피너
 * 로딩을 넣어줘(예로 저장 → 스피너 돌면서 저장 중)". 시점 규칙과 크기는 `DeferredFieldErrorTest`·`BusyButtonAndFocusLeaveTest`
 * 가 보고, 여기는 **각 자리가 그 공용 부품에 이어져 있는가**를 소스로 본다(`SourceWiring.kt` — 이 모듈엔 Compose UI 하네스가 없다).
 */
class InputTimingAndBusyWiringTest {

    @Test
    fun `이메일 형식 오류는 칸을 떠날 때 처음 뜬다 — 로그인·가입·재설정`() {
        listOf("ui/auth/AuthScreen.kt", "ui/auth/PasswordResetScreen.kt").forEach { path ->
            val source = readSource(path)
            assertTrue("$path: 이메일 칸이 떠날 때 검사하지 않는다", "onFocusLeave = { emailFormatError.reveal(emailInvalid) }" in source)
            // 예전에는 치기 시작하면 무조건 지웠다 — 이제는 맞게 됐을 때만 접힌다(`rememberDeferredFieldError`).
            assertFalse("$path: 치는 중에 오류를 손으로 지우는 옛 갈래가 남았다", "emailFormatError = false" in source)
        }
    }

    @Test
    fun `비밀번호 확인 불일치는 칸을 떠날 때 처음 뜬다`() {
        val body = functionBody(readSource("ui/auth/AuthScreen.kt"), "internal fun ConfirmPasswordWithRules(")
        assertTrue("onFocusLeave = { mismatchError.reveal(mismatchNow) }" in body)
        assertTrue("isError = mismatch," in body)
    }

    @Test
    fun `인증 칸은 IME 완료에서 초점을 내려놓는다 — 그래야 마지막 칸도 떠나기가 된다`() {
        val body = functionBody(readSource("ui/auth/AuthScreen.kt"), "private fun AuthOutlinedField(")
        assertTrue("KeyboardActions(onDone = { focusManager.clearFocus() })" in body)
    }

    @Test
    fun `기다리는 버튼은 공용 라벨을 쓴다`() {
        mapOf(
            "ui/auth/AuthScreen.kt" to listOf("busy_logging_in", "busy_signing_up", "busy_sending", "busy_confirming"),
            "ui/auth/PasswordResetScreen.kt" to listOf("busy_changing_password"),
            "ui/auth/ConsentScreen.kt" to listOf("busy_confirming"),
            "ui/components/VoiceConsentSheet.kt" to listOf("busy_confirming"),
            "ui/home/HomeComponents.kt" to listOf("busy_deleting_account"),
            "ui/billing/BillingPanels.kt" to listOf("busy_purchasing", "busy_restoring", "busy_cancelling"),
            "ui/settings/ConsentHistoryScreen.kt" to listOf("busy_withdrawing"),
            "ui/editor/AlarmEditorScreen.kt" to listOf("busy_ad_loading", "busy_ad_verifying"),
            "ui/editor/AlarmSnoozeSettings.kt" to listOf("editor_saving"),
            "ui/voices/ClipPreparationScreen.kt" to listOf("busy_retrying"),
            "ui/app/StockReplacementScreen.kt" to listOf("r3app_stock_replacement_working"),
        ).forEach { (path, keys) ->
            val source = readSource(path)
            keys.forEach { key -> assertTrue("$path: $key 진행 문구가 없다", "R.string.$key" in source) }
        }
    }

    @Test
    fun `알럿 액션이 진행 중이면 알럿 전체가 잠긴다`() {
        val body = functionBody(readSource("ui/components/IosAlertDialog.kt"), "internal fun IosAlertDialog(")
        // 바깥 탭·뒤로가기로 닫히지 않는다 — 닫히면 결과(실패 이유)를 받을 화면이 사라진다.
        assertTrue("onDismissRequest = { if (!anyBusy) onDismiss() }" in body)
        // 다른 액션도 눌리지 않는다.
        assertTrue("it.copy(enabled = false)" in body)
    }

    @Test
    fun `광고 버튼은 게이트를 닫지 않고 기다린다 — 끝나면 닫는다`() {
        val source = readSource("ui/editor/AlarmEditorScreen.kt")
        val watch = functionBody(source, "fun watchRewardedAd(onFinished: () -> Unit)")
        assertTrue("무엇으로 끝났든 onFinished 를 부른다", "onFinished()" in watch.substringAfter("finally"))
    }
}
