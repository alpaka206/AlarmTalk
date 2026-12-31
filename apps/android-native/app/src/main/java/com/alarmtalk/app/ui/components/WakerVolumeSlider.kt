package com.alarmtalk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.SliderState
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp

/**
 * 음량 슬라이더 — **목소리 크기와 알람음 볼륨이 함께 쓴다.**
 *
 * ⚠ **머티리얼 기본 `Slider` 를 그대로 쓰지 말 것**(2026-08-16 지시 "아이폰처럼").
 * M3 기본형은 `steps` 를 주면 트랙 위에 **눈금 점**을 찍고 손잡이가 **세로 막대(pill)** 다.
 * iOS 슬라이더는 얇은 트랙 + 원형 손잡이뿐이라, 같은 값을 고르는 컨트롤이 두 앱에서
 * 전혀 다른 물건으로 보였다. 눈금은 **동작에는 그대로 살아 있고**(`steps` 인자) 그리지만
 * 않는다 — 10단위로 딱딱 끊기는 감각은 유지된다.
 *
 * ⚠ **눈금을 다시 그리지 말 것.** 값은 옆에 숫자(`100%`)로 이미 나와 있어서, 점을 찍으면
 * 같은 정보를 두 번 말하면서 트랙만 시끄러워진다.
 *
 * 크기는 iOS 기준이다 — 트랙 4dp, 손잡이 20dp(iOS `Slider` 의 knob 이 27pt 지만 그건
 * 그림자를 포함한 지름이고, 눈으로 같은 크기가 20dp 다).
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
internal fun WakerVolumeSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    valueRange: ClosedFloatingPointRange<Float>,
    /**
     * 값이 끊기는 단위(예: 10 → 10·20·…·100). **마디 '개수' 가 아니다.**
     *
     * ⚠ **컴포즈 `Slider(steps=)` 에 이 값을 그대로 넘기지 말 것.** 거긴 양 끝을 뺀
     * **사이 마디 수**라, 10~100 을 10단위로 끊으려면 8 이다(9 를 주면 간격이 9 가 되어
     * 19·28·37… 이 나온다). 실기기에서 슬라이더 가운데를 눌러 **45%** 가 찍히는 것으로
     * 확인했다 — 주석은 "10단위" 라고 적혀 있었지만 실제 값은 그렇지 않았다.
     * iOS 는 `step: 10` 이라 진짜 10단위였고, 그래서 같은 알람이 두 기기에서 다른 숫자로
     * 보였다.
     */
    stepSize: Int,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    /**
     * 손을 뗀 순간(또는 트랙을 눌러 값이 정해진 순간). 목소리 크기 화면이 이때 샘플을
     * 들려준다 — 끄는 동안 매 눈금마다 다시 트는 것은 시끄럽기만 하다.
     */
    onValueChangeFinished: (() -> Unit)? = null,
) {
    WakerStepSlider(
        value = value,
        onValueChange = onValueChange,
        valueRange = valueRange,
        stepSize = stepSize.toFloat(),
        modifier = modifier,
        enabled = enabled,
        onValueChangeFinished = onValueChangeFinished,
    )
}

/**
 * [WakerVolumeSlider] 와 같은 물건(얇은 트랙 + 흰 원형 손잡이, 눈금 점 없음)이되 눈금이 소수일 수
 * 있다(목소리 보정의 0.5 dB·0.5 반음). 눈금 규약은 [WakerVolumeSlider] 주석 그대로다 —
 * [stepSize] 는 마디 '개수' 가 아니라 **간격**이다.
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
internal fun WakerStepSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    valueRange: ClosedFloatingPointRange<Float>,
    stepSize: Float,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onValueChangeFinished: (() -> Unit)? = null,
    // 채움을 시작할 값 — null 이면 왼쪽 끝부터(음량처럼). 값이 있으면 그 값부터 손잡이까지 양쪽으로 채우고 그 자리에 눈금을
    // 둔다(목소리 높이의 '원래' — 높아졌는지 낮아졌는지가 채움 방향으로 보인다, 2026-11-15).
    fillOrigin: Float? = null,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val span = valueRange.endInclusive - valueRange.start
    val intervals = Math.round(span / stepSize).coerceAtLeast(1)
    // 사이 마디 = 구간 수 - 1.
    val steps = (intervals - 1).coerceAtLeast(0)
    val active = MaterialTheme.colorScheme.primary
    val inactive = MaterialTheme.colorScheme.surfaceVariant
    // material3 1.5 부터 손잡이·트랙을 직접 그리는 갈래는 `SliderState` 를 받는 것 하나뿐이다. 상태는 옛 값 갈래가 속으로 하던
    // 그대로 만든다(범위·마디가 바뀔 때만 새로 만들고, 바깥 값을 매번 다시 싣는다) — 값의 주인은 여전히 호출부다.
    val state = remember(steps, valueRange) { SliderState(value, steps, valueRange) }
    state.value = value
    Slider(
        state = state,
        // ⚠ **반올림해서 올려보낸다.** 호출부가 `toInt()` 로 자르면 46 이 45 로 떨어진다
        // (부동소수 오차). 값이 눈금과 어긋나면 옆 숫자와 슬라이더 위치가 서로 다른 말을 한다.
        onValueChange = { raw: Float ->
            val snapped = valueRange.start +
                (((raw - valueRange.start) / stepSize).let { Math.round(it) } * stepSize)
            onValueChange(snapped.coerceIn(valueRange.start, valueRange.endInclusive))
        },
        onValueChangeFinished = onValueChangeFinished,
        enabled = enabled,
        interactionSource = interactionSource,
        modifier = modifier,
        thumb = {
            Surface(
                modifier = Modifier.size(20.dp),
                shape = CircleShape,
                // ⚠ **손잡이는 흰색이다** — `onPrimary` 는 다크 테마에서 진네이비라
                // 트랙 위에서 '꺼진 점' 처럼 보인다. 스위치 손잡이도 같은 이유로 흰색이다
                // (`AlarmTalkSwitch` 주석 — iOS 시스템 컨트롤에 맞춘 규약).
                color = androidx.compose.ui.graphics.Color.White,
                shadowElevation = 2.dp,
                border = null,
                content = {},
            )
        },
        track = { state ->
            val fraction = if (state.trackRange.endInclusive > state.trackRange.start) {
                (state.value - state.trackRange.start) /
                    (state.trackRange.endInclusive - state.trackRange.start)
            } else {
                0f
            }
            if (fillOrigin != null) {
                OriginFilledTrack(
                    fraction = fraction.coerceIn(0f, 1f),
                    originFraction = ((fillOrigin - state.trackRange.start) /
                        (state.trackRange.endInclusive - state.trackRange.start)).coerceIn(0f, 1f),
                    active = active,
                    inactive = inactive,
                    tick = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(inactive),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(fraction.coerceIn(0f, 1f))
                            .height(4.dp)
                            .clip(CircleShape)
                            .background(active)
                            .align(Alignment.CenterStart),
                    )
                }
            }
        },
        colors = SliderDefaults.colors(
            activeTrackColor = active,
            inactiveTrackColor = inactive,
        ),
    )
}

/**
 * 기준값에서 손잡이까지만 채우는 트랙 — [WakerStepSlider] 의 `fillOrigin`. 트랙(4)·채움 색은 기본 트랙과 같고, 기준값 자리에
 * 세로 눈금(2×12)을 둔다.
 */
@Composable
private fun OriginFilledTrack(
    fraction: Float,
    originFraction: Float,
    active: androidx.compose.ui.graphics.Color,
    inactive: androidx.compose.ui.graphics.Color,
    tick: androidx.compose.ui.graphics.Color,
) {
    BoxWithConstraints(modifier = Modifier.fillMaxWidth().height(12.dp)) {
        val start = minOf(originFraction, fraction)
        val end = maxOf(originFraction, fraction)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(4.dp)
                .clip(CircleShape)
                .background(inactive)
                .align(Alignment.Center),
        )
        Box(
            modifier = Modifier
                .offset(x = maxWidth * start)
                .width(maxWidth * (end - start))
                .height(4.dp)
                .clip(CircleShape)
                .background(active)
                .align(Alignment.CenterStart),
        )
        Box(
            modifier = Modifier
                .offset(x = maxWidth * originFraction - 1.dp)
                .width(2.dp)
                .height(12.dp)
                .clip(CircleShape)
                .background(tick)
                .align(Alignment.CenterStart),
        )
    }
}
