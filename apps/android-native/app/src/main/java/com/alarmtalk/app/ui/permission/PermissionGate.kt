package com.alarmtalk.app

import android.Manifest
import android.app.NotificationManager
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.alarmtalk.app.alarm.exactAlarmsAllowed
import com.alarmtalk.app.core.AlarmTalkLog
import com.alarmtalk.app.alarm.notificationsAllowed
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

enum class PermissionTarget {
    Notifications,
    ExactAlarms,
    FullScreenIntent,
    RecordAudio,
}

internal data class PermissionSnapshot(
    val exactAlarms: Boolean,
    val notifications: Boolean,
    val fullScreenIntent: Boolean,
) {
    val alarmReady: Boolean
        get() = exactAlarms && notifications && fullScreenIntent

    fun firstMissingAlarmTarget(): PermissionTarget? = when {
        !notifications -> PermissionTarget.Notifications
        !exactAlarms -> PermissionTarget.ExactAlarms
        !fullScreenIntent -> PermissionTarget.FullScreenIntent
        else -> null
    }

    companion object {
        fun read(context: Context): PermissionSnapshot {
            val platformNotificationManager = requireNotNull(context.getSystemService<NotificationManager>())

            val exactAlarms = context.exactAlarmsAllowed()
            val notifications = context.notificationsAllowed()
            val fullScreenIntent = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
                platformNotificationManager.canUseFullScreenIntent()

            return PermissionSnapshot(
                exactAlarms = exactAlarms,
                notifications = notifications,
                fullScreenIntent = fullScreenIntent,
            )
        }
    }
}

@Stable
internal class PermissionStatusState internal constructor(
    private val context: Context,
) {
    var snapshot by mutableStateOf(PermissionSnapshot.read(context))
        private set
    var refreshTick by mutableStateOf(0)
        private set

    fun refresh() {
        snapshot = PermissionSnapshot.read(context)
        refreshTick += 1
    }
}

@Composable
internal fun rememberPermissionStatusState(): PermissionStatusState {
    val appContext = LocalContext.current.applicationContext
    val lifecycleOwner = LocalLifecycleOwner.current
    val state = remember(appContext) { PermissionStatusState(appContext) }

    DisposableEffect(lifecycleOwner, state) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START || event == Lifecycle.Event.ON_RESUME) {
                state.refresh()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        state.refresh()
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    return state
}

internal fun Context.shouldRequestNotificationRuntimePermission(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED

internal fun Context.openExactAlarmSettings() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return

    val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
        data = Uri.parse("package:$packageName")
    }
    startSettingsActivity(intent)
}

internal fun Context.openFullScreenIntentSettings() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return

    val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
        data = Uri.parse("package:$packageName")
    }
    startSettingsActivity(intent)
}

internal fun Context.openNotificationSettings() {
    val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
    }
    startSettingsActivity(intent)
}

internal fun Context.openAppDetailsSettings() {
    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
        data = Uri.parse("package:$packageName")
    }
    startSettingsActivity(intent)
}

@Composable
internal fun PermissionGateDialog(
    target: PermissionTarget,
    onDismiss: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val title = when (target) {
        PermissionTarget.Notifications -> stringResource(R.string.common_permission_gate_notifications_title)
        PermissionTarget.ExactAlarms -> stringResource(R.string.common_permission_gate_exact_alarm_title)
        PermissionTarget.FullScreenIntent -> stringResource(R.string.common_permission_gate_full_screen_title)
        PermissionTarget.RecordAudio -> stringResource(R.string.common_permission_gate_mic_title)
    }
    // 로그아웃·계정삭제 등 확인형 모달과 동일한 iOS 알럿 스타일(IosAlertDialog)로 통일한다.
    // 설명(message)은 없애고 제목=결론만 노출.
    val allow = IosAlertAction(
        label = stringResource(R.string.common_permission_gate_allow_action),
        emphasized = true,
        onClick = onOpenSettings,
    )
    // ⚠ **알람 권한 셋(알림·정확한 알람·잠금 화면)은 앱 진입을 막는다**(2026-11-16 오너 — "권한 게이트를 항상 켜두고 진입
    // 못하게… 닫기를 누르면 앱이 꺼지도록"). 그래서 바깥 탭·뒤로가기로 닫히지 않고, 버튼은 [닫기][허용하기] 둘이다.
    // '닫기' 는 취소가 아니라 **앱을 끈다**(`finishAndRemoveTask`) — 허용하지 않으면 쓸 수 없다는 뜻이다. 다 채워지면
    // 호출부(`AlarmTalkApp`)가 스스로 닫는다. 예전에는 알람 기능만 막고 바깥 탭으로 닫혔다(목록 위 배너가 대신 말했다).
    // 마이크(`RecordAudio`)는 녹음할 때만 묻는 요청이라 예전 그대로다 — 허용하기 하나, 바깥 탭·뒤로가기로 닫힌다.
    // iOS 에는 없다 — 앱이 스스로 꺼지는 버튼·권한을 앱 사용 조건으로 거는 것은 App Store 심사에 걸린다.
    val blocksApp = target != PermissionTarget.RecordAudio
    val context = LocalContext.current
    // 첫 경험 단계 — 진입 게이트를 봤다 / '닫기' 로 앱을 껐다. 여기서 떠나는 사람을 세려는 것이다(마이크 요청은 세지 않는다).
    if (blocksApp) {
        androidx.compose.runtime.LaunchedEffect(Unit) {
            com.alarmtalk.app.data.FirstRunSignals.record(context, "permission_gate_shown")
        }
    }
    IosAlertDialog(
        title = title,
        message = null,
        onDismiss = if (blocksApp) ({}) else onDismiss,
        actions = if (blocksApp) {
            listOf(
                IosAlertAction(
                    label = stringResource(R.string.common_permission_gate_close_app),
                    onClick = {
                        com.alarmtalk.app.data.FirstRunSignals.record(context, "permission_gate_closed")
                        context.findHostActivity()?.finishAndRemoveTask()
                    },
                ),
                allow,
            )
        } else {
            listOf(allow)
        },
    )
}

internal fun Context.startSettingsActivity(intent: Intent) {
    if (this !is Activity) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    runCatching {
        startActivity(intent)
    }.recoverCatching { error ->
        if (error is ActivityNotFoundException) {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:$packageName")
                },
            )
        } else {
            throw error
        }
    }.onFailure { error ->
        AlarmTalkLog.reportError("Failed to open settings", error)
    }
}
