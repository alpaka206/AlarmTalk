package com.alarmtalk.app

import com.alarmtalk.app.alarm.AlarmStreamVolume
import com.alarmtalk.app.core.AlarmTalkLog
import com.alarmtalk.app.alarm.alarmSpeechAttributes
import com.alarmtalk.app.alarm.openAlarmPreviewPlayer
import android.content.Context
import android.media.MediaPlayer
import android.net.Uri
import android.util.Base64
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.alarmtalk.app.network.StockClip
import com.alarmtalk.app.network.TtsMessageAudioResponse
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 알람 편집기의 미리듣기 — 목소리 고르기 시트의 인사말 '듣기', '목소리 크기' 화면의 알람 크기 미리듣기,
 * 직접 녹음 카드의 녹음 ▶([playUri]).
 *
 * ⚠ **편집기에서 기기 알람 볼륨(`AlarmStreamVolume.Owner.PREVIEW`)을 올리는 주인은 이것 하나다.** 예전에는 편집기가
 * 녹음 ▶ 용 `MediaPlayer` 를 따로 들고 같은 PREVIEW 슬롯을 올리고 되돌렸다. 슬롯에는 '누가' 가 PREVIEW 하나뿐이라,
 * 한쪽이 이미 가득 올려 둔 위에서 다른 쪽이 올리면(가득이라 아무것도 적지 않는다) 그 다른 쪽의 정리가 **먼저 올린 쪽의
 * 원래 값으로 되돌려** 아직 울리는 미리듣기를 작게 만들 수 있었다. 플레이어도 하나라 두 미리듣기가 겹쳐 나지 않는다.
 *
 * 둘 다 **울림과 같은 스트림**(`alarmSpeechAttributes` — USAGE_ALARM)으로 낸다(CLAUDE.md 「미리듣기는 울림과 같은
 * 스트림이어야 한다」). 다른 것은 크기다 — 인사말은 목소리 탭의 인사말 '듣기'(`VoiceProfileManagementPanel.playGreeting`)
 * 처럼 **스트림만** 맞추고(게인 그대로·기기 알람 볼륨을 올리지 않는다), 알람 크기 미리듣기는 울림과 같은 게인을 걸고
 * 기기 알람 볼륨을 울림처럼 가득 올린다.
 */
internal class VoicePreviewController(
    private val context: Context,
    private val scope: CoroutineScope,
    private val downloadStockAudio: suspend (String) -> TtsMessageAudioResponse,
) {
    var playingVoiceId by mutableStateOf<String?>(null)
        private set
    var preparingVoiceId by mutableStateOf<String?>(null)
        private set

    private var mediaPlayer: MediaPlayer? = null

    /**
     * 지금 재생 중인 것이 **알람 크기 미리듣기**인가. 목소리를 고르는 자리의 미리듣기는
     * 크기를 건드리지 않으므로, 슬라이더가 움직여도 그쪽 게인까지 바꾸면 안 된다.
     */
    private var alarmVolumePreview = false
    private var previewRequestId by mutableIntStateOf(0)

    /** 녹음 ▶([playUri])이 재생(준비 포함) 중인가. */
    var uriPreviewActive by mutableStateOf(false)
        private set

    /** 녹음 ▶ 이 아직 준비 중인가(prepare 가 끝나기 전). */
    var uriPreviewPreparing by mutableStateOf(false)
        private set

    /**
     * 재생 중인 알람 크기 미리듣기의 **게인만** 바꾼다(다시 틀지 않는다).
     * 슬라이더를 끄는 동안 소리가 그 자리에서 커지고 작아진다.
     */
    fun updateAlarmVolume(volumePercent: Int) {
        if (!alarmVolumePreview) return
        val gain = com.alarmtalk.app.alarm.VoiceVolumeRamp.targetVolume(volumePercent)
        runCatching { mediaPlayer?.setVolume(gain, gain) }
    }

    /**
     * 슬라이더에서 손을 뗐을 때 — **토글이 아니다.**
     *
     * 이미 그 목소리를 그 모드로 듣고 있으면 크기만 맞추고 끝낸다(말 중간에 다시 트는 것이
     * 더 거슬린다). 안 듣고 있으면(대개 2~3초짜리 샘플이 이미 끝났다) 그때 튼다.
     * 행의 재생 버튼은 예전대로 [previewVoice] 의 토글을 쓴다 — 누르면 멈춰야 하니까.
     */
    fun ensureAlarmVolumePreview(
        voiceProfileId: String,
        stockClips: List<StockClip>,
        volumePercent: Int,
    ) {
        if (playingVoiceId == voiceProfileId) {
            if (alarmVolumePreview) {
                updateAlarmVolume(volumePercent)
                return
            }
            // ⚠ **다른 모드로 듣던 중이면 토글로 흘려보내지 않는다**(2026-09-07 리뷰 33차).
            //   목소리 시트의 인사말 미리듣기가 아직 울리는 채로 손을 떼면 [previewVoice] 의
            //   같은-id 토글에 걸려 **틀던 샘플만 꺼지고 아무 소리도 안 난다** — 손을 뗀 순간은
            //   토글이 아니다. 인사말은 기기 알람 볼륨을 올리지 않고 샘플 기록도 남기므로 멈추고
            //   알람 크기 미리듣기로 다시 튼다. iOS 는 게인만 바꾼다
            //   (`VoiceStudioViewModel.ensureGreetingPreview`).
            stopPreview()
        }
        previewVoice(voiceProfileId, stockClips, alarmVolumePercent = volumePercent)
    }

    fun stopPreview(invalidateRequest: Boolean = true) {
        if (invalidateRequest) previewRequestId += 1
        mediaPlayer?.release()
        mediaPlayer = null
        playingVoiceId = null
        preparingVoiceId = null
        uriPreviewActive = false
        uriPreviewPreparing = false
        restoreAlarmStreamIfRaised()
    }

    /** 녹음 ▶ 만 멈춘다 — 목소리 미리듣기가 나는 중이면 그대로 둔다. */
    fun stopUriPreview() {
        if (uriPreviewActive) stopPreview()
    }

    /** 목소리 미리듣기(인사말·알람 크기)만 멈춘다 — 녹음 ▶ 이 나는 중이면 그대로 둔다. */
    fun stopVoicePreview() {
        if (!uriPreviewActive) stopPreview()
    }

    /**
     * 녹음 ▶ — [uri] 의 오디오를 울릴 때와 같은 크기로 튼다. **토글이다** — 이미 틀고 있으면 멈춘다.
     *
     * 울림과 같은 게인([volumePercent])을 걸고 기기 알람 볼륨을 울림처럼 가득 올린다(2026-09-09 실기기 제보:
     * "예시로 들려준 것과 울리는 것의 크기가 달랐다"). `MediaPlayer.setVolume` 은 **스트림 볼륨에 곱해지는 상대값**이라,
     * 울림은 스트림을 가득 올려 놓고 나는데 미리듣기는 기기에 설정된 값 위에서 났다 — 알람 볼륨이 7/15 인 폰에서는 울림이
     * 두 배 컸다. 되돌리는 것은 [stopPreview] 다(프로세스가 죽어도 다음 실행의 `restoreIfLeftOver` 가 되돌린다).
     *
     * prepare 는 비동기다 — 그동안 [uriPreviewPreparing] 이 켜진다.
     */
    fun playUri(uri: Uri, volumePercent: Int) {
        if (uriPreviewActive) {
            stopPreview()
            return
        }
        stopPreview()
        uriPreviewActive = true
        uriPreviewPreparing = true
        val player = MediaPlayer()
        // 울림과 같은 스트림(USAGE_ALARM) — 기본값(USAGE_MEDIA)이면 미리듣기는 미디어 볼륨으로 나 크기 설정을 검증할 수 없다.
        runCatching { player.setAudioAttributes(alarmSpeechAttributes()) }
        mediaPlayer = player
        runCatching {
            player.setDataSource(context, uri)
            player.setOnPreparedListener { prepared ->
                if (mediaPlayer !== prepared) {
                    prepared.release()
                    return@setOnPreparedListener
                }
                runCatching {
                    uriPreviewPreparing = false
                    raiseAlarmStreamForPreview()
                    val gain = com.alarmtalk.app.alarm.VoiceVolumeRamp.targetVolume(volumePercent)
                    prepared.setVolume(gain, gain)
                    prepared.start()
                }.onFailure { error ->
                    AlarmTalkLog.reportError("Failed to start alarm audio preview", error)
                    stopPreview()
                }
            }
            player.setOnCompletionListener { completed ->
                if (mediaPlayer === completed) stopPreview() else completed.release()
            }
            player.setOnErrorListener { failed, what, extra ->
                AlarmTalkLog.reportError("Alarm audio preview error what=$what extra=$extra")
                if (mediaPlayer === failed) stopPreview() else failed.release()
                true
            }
            player.prepareAsync()
        }.onFailure { error ->
            AlarmTalkLog.reportError("Failed to prepare alarm audio preview", error)
            stopPreview()
        }
    }

    /**
     * 인사말 미리듣기. 프로필 객체가 아니라 **id** 를 받는다 — 여기서 필요한 건 id 뿐이라,
     * 기본 목소리와 내 목소리가 한 목록에 섞인 알람 편집기의 선택 시트도 같은 경로를 탄다.
     *
     * 모르는 id 면 인사말 클립을 못 찾아 조용히 아무것도 하지 않는다.
     */
    fun previewVoice(
        voiceProfileId: String,
        stockClips: List<StockClip>,
        /**
         * 목소리 크기 화면에서 부를 때의 **알람 음량**(0~100). 주면 울릴 때와 같은
         * 게인을 걸고 기기 알람 볼륨을 울림처럼 올려, 그 크기 그대로 들려준다.
         *
         * `null`(목소리 고르기)은 "이 사람 목소리가 어떤가" 를 듣는 자리라 크기를 건드리지 않는다 —
         * 스트림은 어느 쪽이든 울림과 같다(CLAUDE.md 「미리듣기는 울림과 같은 스트림이어야 한다」).
         */
        alarmVolumePercent: Int? = null,
    ) {
        // ⚠ **표식은 정리(`stopPreview`) 뒤에 세운다**(2026-09-07 리뷰 32차). 여기서 먼저
        //   세우면 아래 두 갈래가 곧바로 부르는 `stopPreview` 가 그걸 지워, **재생 중인데
        //   표식은 false** 인 상태가 된다 — 그러면 슬라이더를 끌어도 [updateAlarmVolume]
        //   이 첫 줄에서 돌아가고(소리가 안 변한다), 손을 뗐을 때
        //   [ensureAlarmVolumePreview] 가 '듣고 있지 않다' 로 읽어 **틀던 샘플을 꺼 버린다.**
        if (playingVoiceId == voiceProfileId) {
            stopPreview()
            return
        }
        // greeting 은 3개 언어가 있으므로 앱 언어로 골라야 한다(무필터 firstOrNull 이면 항상 en).
        val locales = context.resources.configuration.locales
        val appLanguage = com.alarmtalk.app.data.appVoiceLanguageOf(
            (if (!locales.isEmpty) locales[0] else null)?.language,
        )
        // 기본 목소리는 내장 인사말(res/raw)을 즉시 재생 — 스톡 매니페스트가 아직 안 왔거나
        // 네트워크가 없어도 '눌렀는데 아무 소리 없음'이 되지 않는다.
        val bundledRes = com.alarmtalk.app.data.bundledSystemGreetingRes(voiceProfileId, appLanguage)
        if (bundledRes != null) {
            previewRequestId += 1
            stopPreview(invalidateRequest = false)
            val player = runCatching {
                createPlayer(Uri.parse("android.resource://${context.packageName}/$bundledRes"), alarmVolumePercent)
            }.getOrNull() ?: return
            playingVoiceId = voiceProfileId
            if (alarmVolumePercent != null) raiseAlarmStreamForPreview()
            var sample: com.alarmtalk.app.data.SamplePlayback? = null
            mediaPlayer = player.apply {
                setOnCompletionListener {
                    // 끝까지 들었다 — 멈추거나 오류가 나면 이 콜백이 오지 않는다(오류 리스너가 true 를 돌려준다).
                    sample?.completed()
                    it.release()
                    if (mediaPlayer === it) mediaPlayer = null
                    if (playingVoiceId == voiceProfileId) playingVoiceId = null
                    restoreAlarmStreamIfRaised()
                }
                setOnErrorListener { p, _, _ ->
                    p.release()
                    if (mediaPlayer === p) mediaPlayer = null
                    restoreAlarmStreamIfRaised()
                    true
                }
                start()
            }
            sample = sampleStarted(voiceProfileId, alarmVolumePercent)
            return
        }
        val clip = com.alarmtalk.app.data.greetingStockClipFor(stockClips, voiceProfileId, appLanguage)
            ?: return

        val requestId = previewRequestId + 1
        previewRequestId = requestId
        scope.launch {
            stopPreview(invalidateRequest = false)
            preparingVoiceId = voiceProfileId
            runCatching {
                val response = downloadStockAudio(clip.messageId)
                val file = withContext(Dispatchers.IO) {
                    val bytes = Base64.decode(response.audioBase64, Base64.DEFAULT)
                    val ext = response.audioFormat.ifBlank { "mp3" }
                    File(context.cacheDir, "voice_onboarding_preview.$ext").apply { writeBytes(bytes) }
                }
                val player = createPlayer(Uri.fromFile(file), alarmVolumePercent)
                if (previewRequestId != requestId) {
                    player.release()
                    return@runCatching
                }
                preparingVoiceId = null
                playingVoiceId = voiceProfileId
                if (alarmVolumePercent != null) raiseAlarmStreamForPreview()
                var sample: com.alarmtalk.app.data.SamplePlayback? = null
                mediaPlayer = player.apply {
                    setOnCompletionListener {
                        sample?.completed()
                        it.release()
                        if (mediaPlayer === it) mediaPlayer = null
                        if (playingVoiceId == voiceProfileId) playingVoiceId = null
                        restoreAlarmStreamIfRaised()
                    }
                    setOnErrorListener { p, _, _ ->
                        p.release()
                        if (mediaPlayer === p) mediaPlayer = null
                        restoreAlarmStreamIfRaised()
                        true
                    }
                    start()
                }
                sample = sampleStarted(voiceProfileId, alarmVolumePercent)
            }.onFailure {
                if (previewRequestId == requestId) {
                    preparingVoiceId = null
                    if (playingVoiceId == voiceProfileId) playingVoiceId = null
                }
            }
        }
    }

    /**
     * 샘플 재생 기록(`sample_started`, `docs/spec/usage-events.md` §7.1) — `start()` 가 돌아온 **뒤에** 적는다.
     * 알람 크기 미리듣기(목소리 크기 화면)는 '이 목소리가 어떤가' 를 듣는 샘플이 아니라 크기를 재는 것이라 적지 않는다.
     */
    private fun sampleStarted(voiceProfileId: String, alarmVolumePercent: Int?): com.alarmtalk.app.data.SamplePlayback? =
        if (alarmVolumePercent != null) {
            null
        } else {
            com.alarmtalk.app.data.SamplePlayback.start(context, voiceProfileId, surface = "editor")
        }

    /**
     * 미리듣기 플레이어를 만든다 — 언제나 울림과 같은 스트림이다(`openAlarmPreviewPlayer`, 실패하면 던진다).
     * [alarmVolumePercent] 가 있으면 그 게인을 건다. 없으면(인사말) 게인을 건드리지 않는다.
     */
    private fun createPlayer(uri: Uri, alarmVolumePercent: Int?): MediaPlayer {
        val player = openAlarmPreviewPlayer { setDataSource(context, uri) }
        alarmVolumePercent?.let {
            // 울릴 때와 같은 매핑을 쓴다 — 여기만 다른 식으로 계산하면 미리듣기와 알람이 어긋난다.
            val gain = com.alarmtalk.app.alarm.VoiceVolumeRamp.targetVolume(it)
            player.setVolume(gain, gain)
        }
        // ⚠ **여기서 스트림을 올리지 않는다.** 이 함수는 실패하거나 버려질 수 있고
        //   (요청 취소·다운로드 경합), 그러면 되돌릴 주인이 없다. 올리는 것은 실제로
        //   재생을 시작하는 자리([raiseAlarmStreamForPreview])에서만 한다.
        return player
    }

    /**
     * 재생을 **실제로 시작할 때만** 기기 알람 볼륨을 울림과 같게 올린다.
     *
     * ⚠ 짝은 [restoreAlarmStreamIfRaised] 다. 올린 뒤 나가는 길이 넷이라(완료·에러·
     * 요청 취소·dispose) 하나만 빠져도 사용자의 알람 볼륨이 최대로 굳는다.
     */
    private fun raiseAlarmStreamForPreview() {
        alarmVolumePreview = true
        AlarmStreamVolume.applyForRinging(context, AlarmStreamVolume.Owner.PREVIEW)
    }

    /** 올린 적이 있으면 되돌린다. 없으면 아무 일도 하지 않는다(멱등). */
    private fun restoreAlarmStreamIfRaised() {
        if (!alarmVolumePreview) return
        alarmVolumePreview = false
        AlarmStreamVolume.restore(context, AlarmStreamVolume.Owner.PREVIEW)
    }

    fun dispose() {
        mediaPlayer?.release()
        mediaPlayer = null
        restoreAlarmStreamIfRaised()
    }
}

@Composable
internal fun rememberVoicePreviewController(
    onDownloadStockAudio: suspend (String) -> TtsMessageAudioResponse,
): VoicePreviewController {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val currentDownloadStockAudio = rememberUpdatedState(onDownloadStockAudio)
    val controller = remember(context, scope) {
        VoicePreviewController(
            context = context,
            scope = scope,
            downloadStockAudio = { messageId -> currentDownloadStockAudio.value(messageId) },
        )
    }
    DisposableEffect(controller) {
        onDispose { controller.dispose() }
    }
    return controller
}
