package com.alarmtalk.app.data

/**
 * 목소리 등록 한 건(= 초안 클론 요청 하나).
 *
 * 이름·녹음·언어뿐이다 — 관계·호칭·목소리의 결은 2026-12-06 에 없앴다(대사가 기본 목소리 문장 그대로다).
 */
data class VoiceProfileCreationDraft(
    val name: String,
    val audio: CachedAlarmAudio,
    /** 미리듣기·사전렌더 문구 언어(ko/en/ja). null 이면 앱 로케일. */
    val language: String? = null,
)
