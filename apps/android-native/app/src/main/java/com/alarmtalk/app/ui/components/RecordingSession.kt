package com.alarmtalk.app

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import com.alarmtalk.app.data.AlarmVoiceRecorder
import kotlinx.coroutines.delay

/**
 * 녹음하는 동안의 진행 — 250ms 마다 경과 시간과 소리 크기를 [onProgress] 로 알리고, 상한([maxDurationMillis])에 닿거나
 * 전화·다른 앱이 오디오를 가져가면(`recorder.interruption`) 그때까지의 녹음을 남기고 [onStop] 을 부른다.
 * 알람 편집기의 직접 녹음과 목소리 등록 녹음이 같이 쓴다.
 *
 * [isRecording] 은 값이 아니라 **지금 상태를 읽는 함수**다(`{ isRecording }`). 멈춤은 비동기라(`recorder.stop()` 뒤에
 * 상태가 내려간다) 상태가 내려간 뒤 화면이 다시 그려지기 전에 한 번 더 돌면, 멈춘 녹음의 실제 길이를 벽시계 경과로
 * 덮어쓴다 — 돌 때마다 지금 상태를 다시 본다.
 */
@Composable
internal fun RecordingProgressEffect(
    isRecording: () -> Boolean,
    recorder: AlarmVoiceRecorder,
    maxDurationMillis: Long,
    onProgress: (elapsedMillis: Long, level: Float) -> Unit,
    onStop: () -> Unit,
) {
    val currentIsRecording by rememberUpdatedState(isRecording)
    val currentOnProgress by rememberUpdatedState(onProgress)
    val currentOnStop by rememberUpdatedState(onStop)
    val recording = isRecording()
    LaunchedEffect(recording) {
        if (!recording) return@LaunchedEffect
        val startedAt = System.currentTimeMillis()
        while (currentIsRecording()) {
            val elapsed = (System.currentTimeMillis() - startedAt).coerceAtMost(maxDurationMillis)
            currentOnProgress(elapsed, (recorder.maxAmplitude().toFloat() / 32767f).coerceIn(0f, 1f))
            if (elapsed >= maxDurationMillis || recorder.interruption != null) {
                currentOnStop()
                break
            }
            delay(250)
        }
    }
}

/**
 * 마이크 버튼 한 번 — 녹음 중이면 멈추고, 아니면 마이크 권한을 확인해 시작한다(없으면 물어보고, 허용되면 시작,
 * 거절되면 [onPermissionDenied]). 돌려주는 동작을 버튼의 `onClick` 에 그대로 건다. [isRecording] 은 누른 순간의 상태를
 * 읽는 함수다(`{ isRecording }`).
 */
@Composable
internal fun rememberRecordToggle(
    isRecording: () -> Boolean,
    onStart: () -> Unit,
    onStop: () -> Unit,
    onPermissionDenied: () -> Unit,
): () -> Unit {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) onStart() else onPermissionDenied()
    }
    return {
        if (isRecording()) {
            onStop()
        } else if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            onStart()
        } else {
            launcher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }
}
