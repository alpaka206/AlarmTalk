package com.alarmtalk.app.core

import java.security.MessageDigest
import java.util.Locale

/**
 * SHA-256 hex(소문자 64자). 오디오 캐시 키(`AlarmAudioStore`)와 결제 계정 바인딩(`PlayBillingManager` — 서버와 공유하는
 * 계약)이 같이 쓴다. ⚠ 결과가 저장된 캐시 키·서버 계약이라 형식을 바꾸지 말 것.
 */
internal fun sha256Hex(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(Locale.ROOT, it) }

internal fun sha256Hex(value: String): String = sha256Hex(value.toByteArray(Charsets.UTF_8))
