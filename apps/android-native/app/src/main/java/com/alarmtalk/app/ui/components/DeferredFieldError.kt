package com.alarmtalk.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged

/**
 * 입력칸 **형식·규칙 오류를 언제 보이는가** — 늦게 꾸짖고 일찍 칭찬한다(2026-12-30 오너: "입력 검사 하는 곳들 다음 칸으로
 * 넘어갈 때만 해줘").
 *
 *  - 오류는 그 칸을 **떠날 때**(다음 칸으로 넘어가기·IME 다음/완료·바깥 탭 — [onFocusLeave]) 또는 **제출을 눌렀을 때** 처음 보인다
 *    ([reveal]). 치는 동안에는 새 오류를 띄우지 않는다 — 아직 다 치지도 않은 주소를 틀렸다고 하는 셈이다.
 *  - 한 번 뜬 오류는 치는 중에 값이 올바르게 되는 순간 **곧바로 지운다**([onValidity]). 지운 뒤 다시 틀려도 칸을 떠나기 전까지는
 *    말하지 않는다.
 *  - 화면에 그릴지는 [shows] 로 묻는다 — '보이기로 했다' 와 '지금도 틀렸다' 가 둘 다 참일 때만이다. 그래서 다른 칸이 바뀌어(비밀번호를
 *    고쳐 확인 칸과 같아짐) 맞게 된 경우도 그 자리에서 사라진다.
 *
 * ⚠ **이것은 검사 시점만 정한다.** 판정(형식·규칙)은 각 칸의 단일 출처에 그대로 있다(로그인 화면의 이메일·비밀번호 칸은 2026-12-30 에 없앴다).
 * 길이 상한에서 입력이 막힌 이유(`voices_name_too_long` 류 — CLAUDE.md 「말없이 자르지 말 것」)와 서버가 돌려준 오류는 여기를
 * 거치지 않는다 — 앞의 것은 검사가 아니라 막힌 이유 설명이고, 뒤의 것은 이미 제출한 뒤의 답이다.
 *
 * 화면 밖에서도 쓸 수 있게 Compose 상태만 쓴다(단위 테스트 `DeferredFieldErrorTest`).
 */
@Stable
internal class DeferredFieldError {
    var revealed by mutableStateOf(false)
        private set

    /** 칸을 떠났거나 제출을 눌렀다 — 지금 틀렸으면 보이기 시작한다(맞으면 접는다). */
    fun reveal(invalid: Boolean) {
        revealed = invalid
    }

    /** 값이 바뀌었다 — 맞게 됐으면 곧바로 접는다. 틀렸다고 새로 펴지는 않는다. */
    fun onValidity(invalid: Boolean) {
        if (!invalid) revealed = false
    }

    /** 지금 오류를 그릴지. */
    fun shows(invalid: Boolean): Boolean = revealed && invalid

    /** 화면 문맥이 바뀌었다(로그인↔가입 전환 등) — 아무것도 보이지 않은 처음으로. */
    fun reset() {
        revealed = false
    }
}

/**
 * [invalid] 가 지금 칸의 판정이다. 값이 맞게 되면 저절로 접힌다([DeferredFieldError.onValidity]) — 칸 자신이 아닌 곳에서
 * 판정이 바뀌어도(비밀번호 칸을 고쳐 확인 칸과 같아짐) 따로 챙길 일이 없다.
 */
@Composable
internal fun rememberDeferredFieldError(invalid: Boolean): DeferredFieldError {
    val state = remember { DeferredFieldError() }
    LaunchedEffect(invalid) { state.onValidity(invalid) }
    return state
}

/**
 * 이 칸에서 초점이 **떠나는 순간** 한 번 [onLeave] 를 부른다 — 처음 그려질 때의 '초점 없음' 은 떠난 것이 아니다.
 * 다음 칸으로 넘어가기(IME 다음)·IME 완료(칸이 초점을 내려놓을 때)·바깥 탭(`clearFocusOnOutsideTap`)·칸이 잠김(제출 중) 모두
 * 여기로 온다. 입력칸의 `modifier` 에 붙인다(칸 내부의 초점 대상보다 **앞**이어야 그 초점을 본다).
 */
internal fun Modifier.onFocusLeave(onLeave: () -> Unit): Modifier = composed {
    val latest by rememberUpdatedState(onLeave)
    val wasFocused = remember { booleanArrayOf(false) }
    onFocusChanged { state ->
        if (wasFocused[0] && !state.isFocused) latest()
        wasFocused[0] = state.isFocused
    }
}
