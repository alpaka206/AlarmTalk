package com.alarmtalk.app.ui.voices

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.res.stringResource
import com.alarmtalk.app.BusyButtonLabel
import com.alarmtalk.app.R
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.alarmtalk.app.data.ClipReadiness

/**
 * **목소리 준비 화면** — 생성과 다운로드를 한 퍼센트로 보여 준다.
 *
 * iOS `ClipPreparationView.swift` 와 같은 화면이고 같은 문구를 쓴다.
 *
 * ⚠ **'준비됐어요' 상태가 없다**(2026-11-15 오너: "이거 없이 다 되면 자동으로 닫히도록"). 다 받으면 띄운 쪽이 저절로 닫는다
 * (편집기 `preparationVoiceId`). 그래서 이 화면은 언제나 퍼센트와 '무엇을 기다리는지' 만 말하고, 닫기는 '백그라운드에서 계속' 하나다
 * (실패해서 '다시 시도하기' 가 떠 있으면 '닫기').
 *
 * ⚠ **이 화면이 알람 만들기를 막지 않는다.** (알람 설정 관문은 따로 있다 — 그 알람의 목소리를 다
 * 받기 전에는 `AlarmTalkApp.whenAlarmVoiceReady` 가 막는다, 2026-10-26.) 여기서 나가도 알람은 만들 수 있어야 한다 —
 * 새벽에 전파가 나빠 내일 알람을 못 맞추는 일이 있어서는 안 된다. 못 받은 목소리만
 * 고를 수 없을 뿐이다.
 */
@Composable
fun ClipPreparationScreen(
    voices: List<ClipReadiness.VoiceProgress>,
    onRetry: () -> Unit,
    onDismiss: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
    // '다시 시도하기' 가 보낸 요청이 도는 중 — 버튼이 잠기고 스피너 + '다시 시도하는 중'(`MainViewModel.clipRetryBusy`).
    retrying: Boolean = false,
) {
    val percent = ClipReadiness.percent(voices)
    val hasFailure = voices.any { it.renderFailed }
    val rendering = voices.any { it.isRendering }

    Column(
        modifier = modifier.fillMaxSize().padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = "$percent%",
            style = MaterialTheme.typography.displaySmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.padding(top = 16.dp))
        // ⚠ **막대 끝의 점(머티리얼 기본 stop indicator)과 틈을 끈다**(2026-11-15 오너 "끝에 표시는 왜 있는거야").
        // 목소리 만들기의 진행 막대(`VoiceProfileManagementPanel`)와 같은 모양이다 — iOS `ProgressView` 에도 점이 없다.
        LinearProgressIndicator(
            progress = { percent / 100f },
            modifier = Modifier.fillMaxWidth().widthIn(max = 280.dp),
            strokeCap = StrokeCap.Round,
            trackColor = MaterialTheme.colorScheme.surfaceVariant,
            gapSize = 0.dp,
            drawStopIndicator = {},
        )
        Spacer(Modifier.padding(top = 16.dp))
        Text(
            // ⚠ **무엇을 기다리는지 말한다.** 퍼센트만 있으면 멈춘 것처럼 보인다 —
            // 특히 서버 렌더 구간은 다운로드와 달리 몇 분이 걸릴 수 있다.
            text = when {
                hasFailure -> stringResource(R.string.voices_clip_prep_failed_body)
                rendering -> stringResource(R.string.voices_clip_prep_rendering_body)
                else -> stringResource(R.string.voices_clip_prep_downloading_body)
            },
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )

        if (hasFailure) {
            Spacer(Modifier.padding(top = 24.dp))
            // 서버가 만들다 실패한 목소리만 다시 큐에 올린다. 다운로드 실패는 선다운로드가
            // 다음 회차에 부족분만 다시 받으므로 버튼이 필요 없다.
            Button(onClick = onRetry, enabled = !retrying) {
                BusyButtonLabel(
                    text = stringResource(R.string.voices_clip_prep_retry),
                    busy = retrying,
                    busyText = stringResource(R.string.busy_retrying),
                )
            }
        }

        if (onDismiss != null) {
            Spacer(Modifier.padding(top = 12.dp))
            TextButton(onClick = onDismiss) {
                // ⚠ 문구를 여기 박아 두면 en·ja 기기에 한국어가 그대로 뜬다(Codex #701 P2).
                // 실패해서 '다시 시도하기' 가 떠 있으면 **'닫기'** 다 — 뒤에서 이어지는 일이 없는데 '백그라운드에서 계속' 이라고
                // 하면 거짓말이다(2026-11-22 오너). 나가는 길은 남긴다(바깥 탭은 눈에 잘 안 띈다). iOS `ClipPreparationView` 와 같다.
                // 글자색은 흐린 색이다 — 강조색이면 위 '다시 시도하기' 와 무게가 같아진다(2026-11-22 두 앱 통일, 등록 마지막
                // 단계의 '백그라운드에서 계속' 과 같은 색).
                Text(
                    text = stringResource(if (hasFailure) R.string.r3dlg_modal_dialog_close else R.string.onb_voice_download_background),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}
