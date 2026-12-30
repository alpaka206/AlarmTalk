package com.alarmtalk.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * 오래 걸리는 버튼의 라벨 — 평소에는 [text], 진행 중([busy])이면 **작은 원형 스피너 + [busyText]**(「저장」 → 「저장 중」).
 * 2026-12-30 오너: "버튼 눌렀을 때 로딩 걸리는 곳들은 버튼을 잠그고 스피너 로딩을 넣어줘(예로 저장 → 스피너 돌면서 저장 중)".
 *
 * 앱의 모든 '기다리는 버튼'(M3 `Button`·`OutlinedButton`·`TextButton` 의 내용, [GradientCta], `IosAlertDialog` 의 액션)이
 * **이것 하나**를 쓴다 — 자리마다 스피너를 따로 그리면 크기·간격·색이 화면마다 갈린다(2026-12-30 전에는 편집기 저장·목소리
 * 저장·교체 받기 세 곳이 제각각이었다).
 *
 * ⚠ **잠그는 것은 이 컴포넌트가 아니라 버튼이다.** 부르는 쪽이 버튼의 `enabled` 에 `!busy` 를 넣는다(두 번 실행 금지).
 * '저장할 수 없는 사유' 로는 잠그지 않는다(CLAUDE.md 「저장 뒤 검은 화면」) — 잠금은 진행 중일 때뿐이다.
 *
 * **버튼 크기가 바뀌지 않는다.** 두 라벨을 늘 겹쳐 재고(보이지 않는 쪽은 투명), 넓은 쪽에 맞춘다 — 눌렀더니 버튼이 줄거나
 * 늘면 옆 버튼이 밀려 오조작이 된다. 스피너는 진행 중일 때만 돌고, 평소에는 같은 크기의 빈자리만 남는다.
 *
 * 색은 [color] 가 없으면 `LocalContentColor` — 잠긴 버튼의 흐린 글자색을 그대로 따라간다(색을 새로 박지 않는다).
 */
@Composable
internal fun BusyButtonLabel(
    text: String,
    busy: Boolean,
    busyText: String,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    color: Color = Color.Unspecified,
    fontWeight: FontWeight? = null,
    spinnerSize: Dp = BusySpinnerSize,
    // 한 줄이 기본(버튼 라벨은 잘리면 말줄임). 큰 글꼴에서 두 줄로 자라야 하는 버튼([GradientCta])만 늘린다.
    maxLines: Int = 1,
) {
    val resolved = if (color != Color.Unspecified) color else style.color.takeOrElse { LocalContentColor.current }
    Box(modifier = modifier, contentAlignment = Alignment.Center) {
        Text(
            text = text,
            style = style,
            color = resolved,
            fontWeight = fontWeight,
            maxLines = maxLines,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .alpha(if (busy) 0f else 1f)
                .then(if (busy) Modifier.clearAndSetSemantics {} else Modifier),
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .alpha(if (busy) 1f else 0f)
                .then(if (busy) Modifier else Modifier.clearAndSetSemantics {}),
        ) {
            if (busy) {
                CircularProgressIndicator(
                    modifier = Modifier.size(spinnerSize),
                    strokeWidth = 2.dp,
                    color = resolved,
                )
            } else {
                Spacer(Modifier.size(spinnerSize))
            }
            Spacer(Modifier.width(BusySpinnerGap))
            Text(
                text = busyText,
                style = style,
                color = resolved,
                fontWeight = fontWeight,
                maxLines = maxLines,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** 버튼 안 스피너 지름 — 라벨 글자(14~17sp) 높이에 맞춘다. 편집기 저장 버튼이 먼저 쓰던 값이다. */
internal val BusySpinnerSize = 16.dp

/** 스피너와 진행 문구 사이. */
internal val BusySpinnerGap = 8.dp
