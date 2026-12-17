package com.alarmtalk.app.alarm

import android.Manifest
import android.app.AlarmManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * 정확한 알람을 걸 수 있는가 — S 미만은 권한이 없어 언제나 참이다.
 * 권한 게이트(`PermissionSnapshot`)와 예약(`AlarmScheduler`)이 같은 판정을 쓴다.
 */
internal fun Context.exactAlarmsAllowed(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
        getSystemService(AlarmManager::class.java)?.canScheduleExactAlarms() == true

/**
 * 알림을 띄울 수 있는가 — 런타임 권한(TIRAMISU+)과 사용자가 앱 알림을 껐는지를 함께 본다.
 * 권한 게이트(`PermissionSnapshot`)와 계정 알림(`SocialNotificationFactory`)이 같은 판정을 쓴다.
 */
internal fun Context.notificationsAllowed(): Boolean {
    val runtimeGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
        PackageManager.PERMISSION_GRANTED
    return runtimeGranted && NotificationManagerCompat.from(this).areNotificationsEnabled()
}

/** 마이크(녹음) 권한이 있는가. 녹음 버튼(`RecordingSession`)과 녹음기(`AlarmVoiceRecorder`)가 같은 판정을 쓴다. */
internal fun Context.micPermissionGranted(): Boolean =
    checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
