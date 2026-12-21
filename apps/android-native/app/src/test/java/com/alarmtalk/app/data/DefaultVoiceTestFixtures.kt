package com.alarmtalk.app.data

/**
 * 기본 목소리 대체 테스트들이 함께 쓰는 알람 행.
 *
 * 기본값은 2026-09-29 dev 리허설에서 **아무 소리 없이 울린** 알람의 모양이다 — 클론 목소리 +
 * 재생 방식 '목소리' + 날씨 테마, 그리고 목소리 알람이라 한 번도 쓰이지 않던 알람음 스위치(꺼짐,
 * 크기 10)와 진동 '없음'.
 */
internal const val TEST_CLONE_VOICE_ID = "clone-a"
internal val TEST_SYSTEM_VOICE_ID = bundledSystemVoiceProfiles().first().id
internal val TEST_SECOND_SYSTEM_VOICE_ID = bundledSystemVoiceProfiles()[1].id

internal fun rehearsalCloneAlarm(
    id: String = "rehearsal-1",
    owner: String? = "user-a",
    playMode: String = AlarmPlayModes.VOICE_ONLY,
    voiceProfileId: String? = TEST_CLONE_VOICE_ID,
    bucketId: String? = "weather",
    bucketClipKeysJson: String? = null,
    voiceRandomContext: String? = "wake_weather",
    localAudioUri: String? = "file:///clone/weather_0.mp3",
    audioCacheKey: String? = "stock_clone-weather-0",
    ttsMessageId: String? = "clone-weather-0",
    alarmSoundEnabled: Boolean = false,
    alarmVolumePercent: Int = 10,
    voiceVolumePercent: Int = 80,
    vibrationPattern: String = VibrationPatterns.NONE,
    preLockPlayMode: String? = null,
) = AlarmEntity(
    id = id,
    label = "리허설 알람",
    hour = 10,
    minute = 35,
    fireAtMillis = 1_000L,
    repeatDaysMask = 0,
    holidayOff = false,
    snoozeEnabled = true,
    snoozeMinutes = 5,
    snoozeRepeatLimit = SnoozeRepeatLimits.THREE,
    snoozeCount = 0,
    vibrationPattern = vibrationPattern,
    playMode = playMode,
    defaultAlarmSoundId = DefaultAlarmSounds.BUNDLED_DEFAULT,
    localAudioUri = localAudioUri,
    audioCacheKey = audioCacheKey,
    rawAudioUri = null,
    voiceSource = if (voiceProfileId == null) VoiceSources.LOCAL_AUDIO else VoiceSources.TTS_PROFILE,
    voiceProfileId = voiceProfileId,
    voiceListenerTitle = "우리 딸",
    voiceText = "비 온대, 우산 챙겨",
    voiceCategory = "custom",
    voiceLanguage = "ko",
    voiceRandomPrompt = false,
    voiceRandomContext = voiceRandomContext,
    voiceWeatherCountry = "KR",
    voiceWeatherCity = "Seoul",
    voiceFortuneGender = null,
    voiceFortuneBirthDate = null,
    voiceFortuneBirthTime = null,
    dynamicVoicePreparedForFireAtMillis = null,
    voiceRepeat = true,
    voiceVolumePercent = voiceVolumePercent,
    ttsMessageId = ttsMessageId,
    bucketId = bucketId,
    bucketRotationIndex = 0,
    bucketClipKeysJson = bucketClipKeysJson,
    contextVariantIndex = 1,
    alarmVolumePercent = alarmVolumePercent,
    alarmSoundUri = null,
    alarmSoundLabel = null,
    alarmSoundEnabled = alarmSoundEnabled,
    enabled = true,
    state = AlarmStates.SCHEDULED,
    createdAtMillis = 1_000L,
    updatedAtMillis = 1_000L,
    preLockPlayMode = preLockPlayMode,
    ownerUserId = owner,
)
