package com.alarmtalk.app

import android.content.Context
import android.util.Log
import androidx.lifecycle.viewModelScope
import com.alarmtalk.app.core.AlarmTalkLog
import com.alarmtalk.app.data.UsageEventProps
import com.alarmtalk.app.data.UsageEvents
import com.alarmtalk.app.data.UsageSignals
import com.alarmtalk.app.network.AlarmTalkApiClient
import com.alarmtalk.app.network.AuthSession
import com.alarmtalk.app.network.AuthSessionStore
import com.alarmtalk.app.network.AuthUser
import com.alarmtalk.app.network.InstallRequest
import com.alarmtalk.app.network.apiFailureOf
import com.alarmtalk.app.network.apiFailureText
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/*
 * **로그인 없음 — 설치 식별자로 세션을 받는다**(2026-12-30, `docs/spec/session-and-auth.md`
 * 「로그인 없음 — 설치 식별자로 계정을 만든다」). 앱에는 로그인 화면이 없다. 세션은 언제나 여기서 받는다:
 *
 * | 언제 | 무엇을 |
 * | --- | --- |
 * | 처음 실행 · 세션이 없다 | `POST /auth/install` — 없던 설치면 서버가 익명 계정을 만든다 |
 * | 옛 로그인 세션이 남아 있다(업데이트한 첫 실행) | (구글이면 연결 끊기) → `POST /auth/install/adopt`. 4xx 면 `install` |
 * | 401(만료·폐기·파기) | 같은 식별자로 `install` — 화면은 그대로다([recoverSessionViaInstall]) |
 * | 데이터 삭제 · 탈퇴 유예 계정 | 같은 식별자로 `install` → `created: true` 면 알람·로컬 데이터·세션을 지우고 처음부터, `false` 면 세션만 갈아 끼운다([leaveAccountAndStartFresh]) |
 *
 * iOS 는 `AuthViewModel` 이 같은 일을 한다.
 */

private const val TAG = "InstallSession"

/** 구글 연결 끊기를 기다리는 상한 — 끊기는 최선 노력이라 앱 시작을 오래 붙잡지 않는다. */
private const val GOOGLE_REVOKE_TIMEOUT_MS = 5_000L

/**
 * 세션이 없거나 아직 이 설치에 붙지 않았으면 받는다. 이미 붙은 세션이면 아무것도 하지 않는다(null).
 * 앱 시작과 진입마다(`AppSignals.appEntries`) 부른다 — 앞선 시도가 오프라인이었으면 여기서 다시 한다.
 */
internal fun MainViewModel.ensureInstallSession(): Job? {
    // 데이터 삭제가 진행 중이면 그쪽이 같은 식별자로 받는다([leaveAccountAndStartFresh]).
    if (signingOut && authSession != null) return null
    val stored = runCatching { authSessionStore.read() }.getOrNull()
    if (authSession != null && stored != null && authSessionStore.isInstallLinked()) return null
    return launchInstallSession(forceInstall = false)
}

/** 시작 화면의 '다시 시도'. */
internal fun MainViewModel.retryInstallSession() {
    launchInstallSession(forceInstall = false)
}

/**
 * 받기를 하나만 돌린다 — 이미 돌고 있으면 그 작업을 돌려준다. 시작 화면의 스피너·오류([MainViewModel.installSessionBusy]·
 * [MainViewModel.installSessionFailed])도 여기서만 바꾼다.
 */
private fun MainViewModel.launchInstallSession(forceInstall: Boolean): Job {
    installSessionJob?.takeIf { it.isActive }?.let { return it }
    val job = viewModelScope.launch {
        installSessionBusy = true
        installSessionFailed = false
        try {
            runInstallSession(forceInstall)
        } finally {
            installSessionBusy = false
        }
    }
    installSessionJob = job
    return job
}

private suspend fun MainViewModel.runInstallSession(forceInstall: Boolean) {
    val app = getApplication<android.app.Application>()
    val installId = runCatching { authSessionStore.installIdOrCreate() }.getOrElse { error ->
        AlarmTalkLog.reportError("Failed to create install id", error)
        if (authSession == null) installSessionFailed = true
        return
    }
    val request = InstallRequest(installId = installId)
    val stored = runCatching { authSessionStore.read() }.getOrNull()
    val previous = authSession ?: stored

    // ── 옛 로그인 세션 → 익명 계정(adopt) ─────────────────────────────────────────
    // 저장된 세션이 있는데 이 설치에 붙지 않았다 = 로그인하던 옛 앱에서 업데이트했다. 저장소에 세션이 없으면(워커가 401 로
    // 비웠다) 바꿀 토큰이 없으니 곧바로 install 이다.
    if (!forceInstall && stored != null && !authSessionStore.isInstallLinked()) {
        // 구글: 서버에는 구글 토큰이 없다 — 바꾸기 **전에** 이 기기의 구글 로그인 연결을 끊는다(최선 노력).
        if (stored.provider == AuthSessionStore.PROVIDER_GOOGLE) {
            revokeGoogleAccess(app)
        }
        val adopted = runCatching {
            api.adoptInstall(AlarmTalkApiClient.bearer(stored.token), request)
        }
        adopted.getOrNull()?.let { response ->
            applyInstallSession(previous, response.token, response.user, AUTH_METHOD_ADOPT)
            return
        }
        val error = adopted.exceptionOrNull()
        if (error is CancellationException) throw error
        val status = error?.let(::apiFailureOf)?.status
        if (status == null || status >= 500 || status == 429) {
            // 네트워크·서버 오류 — 옛 세션 그대로 쓰고 다음 진입에서 다시 한다(옛 토큰도 아직 유효하다).
            Log.w(TAG, "Adopting the old login session failed; will retry at next entry", error)
            return
        }
        // 409 `INSTALL_ALREADY_LINKED`·400 `INSTALL_ID_INVALID`·401(옛 토큰이 이미 죽었다) — 바꿀 수 없다. 새 익명 계정을 받는다.
        Log.i(TAG, "Old login session could not be adopted (status=$status); falling back to a fresh install session")
    }

    // ── 설치 식별자로 세션 받기 ─────────────────────────────────────────────────
    runCatching { api.install(request) }
        .onSuccess { response -> applyInstallSession(previous, response.token, response.user, AUTH_METHOD_INSTALL) }
        .onFailure { error ->
            if (error is CancellationException) throw error
            AlarmTalkLog.reportError("Failed to get an install session", error)
            // 세션이 없으면 시작 화면이 이유와 '다시 시도' 를 그린다. 세션이 있으면(옛 세션·오프라인) 지금처럼 쓴다.
            if (authSession == null) {
                installSessionFailed = true
                installSessionErrorText = apiFailureText(app, error, app.getString(R.string.install_session_failed))
            }
        }
}

/**
 * 받은 세션을 적용한다.
 *
 * - **같은 계정**(adopt · 401 을 되찾았는데 계정이 그대로): 토큰·사용자만 갈아 끼운다. 화면 상태는 그대로다.
 * - **다른 계정**(처음 실행 · 옛 계정을 못 바꿨다 · 계정이 파기돼 새 계정이 됐다): 이 기기의 알람을 새 계정으로 옮기고
 *   (`AlarmRepository.transferAlarmOwnership` — 알람의 주인은 이 기기를 쓰는 사람 하나다), 계정 범위 상태를 비운 뒤
 *   새 세션으로 시작한다([onSignedIn]). 약관 동의는 서버의 `collect` 가 정한다 — 새 계정이면 처음부터 묻는다.
 */
internal suspend fun MainViewModel.applyInstallSession(previous: AuthSession?, token: String, user: AuthUser, method: String) {
    val previousUserId = previous?.user?.id?.takeIf { it.isNotBlank() }
        ?: runCatching { authSessionStore.sessionExpiredOwnerUserId() }.getOrNull()?.takeIf { it.isNotBlank() }
    if (previous != null && authSession != null && previous.user.id == user.id) {
        authSession = authSessionStore.saveInstallSession(token, user)
        // 워커가 401 로 저장소를 비우며 남긴 '자동 만료' 표시가 이 계정이면 내린다 — 다시 붙었다.
        if (runCatching { authSessionStore.sessionExpiredOwnerUserId() }.getOrNull() == user.id) {
            runCatching { authSessionStore.clearSessionExpiredOwner() }
        }
        Log.i(TAG, "Install session applied to the same account")
        recordInstallSessionResult(method)
        return
    }
    if (previousUserId != null && previousUserId != user.id) {
        runCatching { repository.transferAlarmOwnership(previousUserId, user.id) }
            .onFailure { error -> AlarmTalkLog.reportError("Failed to move alarms to the install account", error) }
    }
    // ⚠ **비우기와 새 세션 쓰기 사이에 중단점을 두지 않는다** — 그 사이 한 프레임이라도 세션이 null 이면 시작 화면이 번쩍인다.
    if (authSession != null) clearSessionKeepingAlarms()
    authSession = authSessionStore.saveInstallSession(token, user)
    Log.i(TAG, "Install session applied to a new account")
    recordInstallSessionResult(method)
    onSignedIn()
}

/** `auth_result` 의 `method` — iOS `AuthViewModel.adoptInstalledSession` 의 `method` 와 같은 값이다(`docs/spec/usage-events.md` §7.1). */
private const val AUTH_METHOD_INSTALL = "install"
private const val AUTH_METHOD_ADOPT = "install_adopt"
private const val AUTH_METHOD_ACCOUNT_MOVE = "account_move"

/** 세션 결과 한 줄 — 세션을 저장한 **뒤**에 적어 새 계정의 기록이 된다. 새 계정은 동의 전이라 서버가 버린다(iOS 와 같다). */
private fun MainViewModel.recordInstallSessionResult(method: String) {
    UsageSignals.record(
        getApplication(),
        UsageEvents.AUTH_RESULT,
        props = UsageEventProps(outcome = UsageEventProps.OUTCOME_SUCCESS, method = method),
    )
}

/**
 * 401 을 받았다 — 같은 설치 식별자로 세션을 되찾는다(`MainViewModel.handleUnauthorized`). 이미 받기가 돌고 있으면 그것을
 * 기다린 뒤, 그 사이 세션이 바뀌었으면 아무것도 하지 않는다. 실패하면(오프라인) 세션을 그대로 두고 다음 401·진입에서
 * 다시 한다 — 알람은 세션과 무관하게 운다.
 */
internal suspend fun MainViewModel.recoverSessionViaInstall(failedToken: String) {
    installSessionJob?.takeIf { it.isActive }?.join()
    if (authSession?.token != failedToken || signingOut) return
    launchInstallSession(forceInstall = true).join()
}

/**
 * **탈퇴 신청된 계정에서 벗어난다** — 데이터 삭제 신청 성공([deletionConfirmed] = true)과 탈퇴 유예 계정(403
 * `ACCOUNT_PENDING_DELETION`). **설치 식별자는 그대로 두고** 같은 식별자로 `POST /auth/install` 을 먼저 부른다 — 서버는 탈퇴
 * 신청 때 그 계정의 설치 행을 이미 뗐으므로 답이 둘로 갈린다(`docs/spec/session-and-auth.md` 「세션을 잃었을 때 · 데이터 삭제」):
 *
 * | 답 | 뜻 | 앱이 하는 일 |
 * | --- | --- | --- |
 * | `created: true` | 진짜 탈퇴였다 | 알람을 모두 끄고 지우고 로컬 데이터·세션을 비운 뒤(`MainViewModel.clearSignedInSession`) 새 계정으로 처음 실행처럼(약관 동의부터) |
 * | `created: false` | 구매 복원이 이 설치를 다른 계정으로 옮겼는데 그 응답을 놓쳤다 | 세션만 갈아 끼우고 계속한다(알람은 새 주인으로 옮긴다) |
 *
 * 받지 못하면(오프라인): 데이터 삭제를 신청한 것이 확실하면 그대로 비우고 시작 화면의 '다시 시도' 에 맡긴다(그때 받는 답은
 * `created: true` 다). 403 만 보고 온 경우는 아무것도 지우지 않는다 — 다음 403·진입에서 다시 판단한다.
 *
 * @return 이 기기의 데이터를 지우고 처음부터 시작했는가(부르는 쪽이 안내를 띄울지 정한다).
 */
internal suspend fun MainViewModel.leaveAccountAndStartFresh(departing: AuthSession, deletionConfirmed: Boolean): Boolean {
    // 떠 있는 받기가 끝난 세션을 되살리지 않게 먼저 멈춘다.
    installSessionJob?.takeIf { it.isActive }?.cancelAndJoin()
    val installId = runCatching { authSessionStore.installIdOrCreate() }.getOrNull()
    val response = installId?.let { id ->
        runCatching { api.install(InstallRequest(installId = id)) }
            .onFailure { error ->
                if (error is CancellationException) throw error
                AlarmTalkLog.reportError("Failed to get an install session after account deletion", error)
            }
            .getOrNull()
    }
    return when {
        response != null && !response.created -> {
            // 계정이 옮겨졌을 뿐이다 — 지우지 않는다. 같은 계정이면 토큰만, 다른 계정이면 알람을 옮기고 새 세션으로 시작한다.
            Log.i(TAG, "Install session survived the pending-deletion signal: the install was moved to another account")
            signingOut = false
            endSignOutMarker()
            applyInstallSession(departing, response.token, response.user, AUTH_METHOD_ACCOUNT_MOVE)
            false
        }
        response != null -> {
            clearSignedInSession(departing.user.id)
            applyInstallSession(null, response.token, response.user, AUTH_METHOD_INSTALL)
            true
        }
        deletionConfirmed -> {
            clearSignedInSession(departing.user.id)
            launchInstallSession(forceInstall = true)
            true
        }
        else -> {
            // 403 만 봤고 서버에 묻지 못했다 — 지우지 않는다. 잠금도 풀어 다음 403·401 이 다시 판단하게 한다.
            signingOut = false
            endSignOutMarker()
            false
        }
    }
}

/**
 * **구매 복원이 결제한 계정을 데려왔다**(`account_moved` — `docs/spec/session-and-auth.md` 「구매 복원 — 결제가 계정을 데려온다」).
 * 서버가 이 설치를 결제한 계정으로 옮기고 그 토큰을 줬다 — 세션을 갈아 끼우고 화면을 다시 불러온다. 알람은 이 기기에 남는다
 * (새 주인으로 옮긴다).
 */
internal suspend fun MainViewModel.applyMovedAccountSession(token: String, user: AuthUser) {
    applyInstallSession(authSession, token, user, AUTH_METHOD_ACCOUNT_MOVE)
}

/**
 * 옛 구글 로그인 계정을 익명 계정으로 바꾸기 직전, 이 기기의 구글 로그인 연결을 끊는다(`revokeAccess`). 그 기기에 구글
 * 로그인이 남아 있지 않으면 실패한다 — 최선 노력이라 결과를 보지 않는다(사용자가 구글 계정 설정의 '연결된 앱' 에서 지운다).
 * play-services-auth 는 이것 하나에만 쓴다.
 */
internal suspend fun revokeGoogleAccess(context: Context) {
    runCatching {
        val client = GoogleSignIn.getClient(
            context,
            GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN).requestEmail().build(),
        )
        withTimeoutOrNull(GOOGLE_REVOKE_TIMEOUT_MS) {
            suspendCancellableCoroutine { continuation ->
                client.revokeAccess().addOnCompleteListener { task ->
                    if (!task.isSuccessful) Log.i(TAG, "Google revokeAccess did not succeed", task.exception)
                    if (continuation.isActive) continuation.resume(Unit)
                }
            }
        }
        runCatching { client.signOut() }
    }.onFailure { error ->
        if (error is CancellationException) throw error
        Log.w(TAG, "Google revokeAccess failed", error)
    }
}
