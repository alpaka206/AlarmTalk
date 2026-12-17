package com.alarmtalk.app.data

/**
 * 계정별 SharedPreferences 키 — `<prefix>_<userId>`. 로그인 전(아이디가 비었으면)이면 null — 그때는 읽지도 적지도 않는다.
 *
 * ⚠ **키 글자를 바꾸지 말 것.** 이미 기기에 저장된 값을 찾는 이름이라, 바뀌면 사용자의 직전 선택·기록이 말없이
 * 사라진다(`AccountScopedKeyTest`).
 */
internal fun accountScopedKey(prefix: String, userId: String?): String? =
    userId?.trim()?.takeIf { it.isNotEmpty() }?.let { "${prefix}_$it" }
