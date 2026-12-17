package com.alarmtalk.app.alarm

import android.media.AudioAttributes
import android.media.MediaPlayer

/**
 * 목소리를 **울림과 같은 스트림**으로 내는 속성 — `USAGE_ALARM`·`CONTENT_TYPE_SPEECH`.
 *
 * 울림(`RingingService.createVoicePlayer`)과 모든 목소리 미리듣기가 이 하나를 쓴다. 기본값(USAGE_MEDIA)으로 두면
 * 미리듣기는 미디어 볼륨, 알람은 알람 볼륨으로 나가 같은 설정인데 크기가 다르게 들린다
 * (CLAUDE.md 「미리듣기는 울림과 같은 스트림이어야 한다」).
 */
internal fun alarmSpeechAttributes(): AudioAttributes =
    AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

/**
 * 알람음·진동·오디오 포커스·알람 채널 소리의 속성 — `USAGE_ALARM`·`CONTENT_TYPE_SONIFICATION`(말이 아니라 소리).
 * 목소리는 [alarmSpeechAttributes] 다.
 */
internal fun alarmToneAttributes(): AudioAttributes =
    AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

/**
 * 울림과 같은 스트림의 미리듣기 플레이어를 열어 **prepare 까지 끝내** 돌려준다. 실패하면 플레이어를 놓고 던진다.
 *
 * ⚠ `MediaPlayer.create` 로 바꾸지 말 것 — prepare 까지 끝낸 플레이어를 돌려주므로 그 뒤에 건 속성은 먹지 않는다.
 * 속성 → 데이터([setSource]) → prepare 차례를 지킨다.
 *
 * 기기 알람 볼륨은 여기서 올리지 않는다 — 이 플레이어는 버려질 수 있고(요청 취소·경합), 그러면 되돌릴 주인이 없다.
 * 올리는 것은 재생을 실제로 시작하는 자리뿐이다(`AlarmStreamVolume.applyForRinging`).
 */
internal fun openAlarmPreviewPlayer(setSource: MediaPlayer.() -> Unit): MediaPlayer {
    val player = MediaPlayer()
    try {
        player.setAudioAttributes(alarmSpeechAttributes())
        player.setSource()
        player.prepare()
    } catch (error: Throwable) {
        player.release()
        throw error
    }
    return player
}
