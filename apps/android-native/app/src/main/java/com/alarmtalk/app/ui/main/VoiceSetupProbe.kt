package com.alarmtalk.app

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 기본 목소리 **받기 화면**을 띄울지·닫을지 — 기기에 기본 목소리 클립 파일이 몇 개 있는가로 본다
 * (`MainViewModel.checkVoiceSetupFor`·`completeVoiceSetupIfDownloaded`). 판정은 그 둘의 KDoc 그대로이고,
 * 이 클래스가 정하는 것은 **어디서** 세는가뿐이다.
 *
 * ⚠ **세는 일은 [ioDispatcher] 에서 한다**(2026-10-10 Sentry 조사). 세기는 캐시 디렉터리를 통째로 읽고
 * 항목마다 stat 한다(`AlarmAudioStore.cachedStockClipCount`) — 기본 목소리만 76개(본체+메타 150여 개)인
 * 폴더다. 예전에는 세션이 시작되는 콜드 스타트의 `LaunchedEffect` 에서 메인 스레드로 셌다.
 *
 * '나중에 받기' 를 누른 계정은 세지 않는다 — 파일이 몇 개든 화면을 띄우지 않으므로 셀 이유가 없다.
 */
internal class VoiceSetupProbe(
    private val countCachedStockClips: () -> Int,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    /** 받기 화면을 띄울 것인가 — 클립 파일이 하나도 없고, '나중에 받기' 를 누른 적이 없을 때. */
    suspend fun needsSetup(skipped: Boolean): Boolean = !skipped && count() == 0

    /** 받기가 끝나 화면을 닫아도 되는가 — **실제로 파일이 생겼을 때만**(워커는 받을 게 없어도 성공한다). */
    suspend fun anyDownloaded(): Boolean = count() > 0

    private suspend fun count(): Int = withContext(ioDispatcher) { countCachedStockClips() }
}

/**
 * 받기 화면이 **기다릴 목소리** — 첫 알람의 편집기가 처음 고를 기본 목소리 하나다(2026-12-14).
 *
 * 예전에는 기본 목소리 넷(268클립·45MB)을 다 받아야 화면이 닫혀 1분 반~4분을 기다렸다. 알람 설정 관문은 이미
 * **그 알람이 쓸 목소리만** 보므로(`AlarmTalkApp.whenAlarmVoiceReady`), 받기 화면도 같은 하나만 기다리고 나머지는
 * 워커가 뒤에서 계속 받는다(`docs/spec/voice-and-message.md` 「세는 법과 받기 화면」).
 *
 * [gateVoiceId] 는 관문이 볼 목소리(`initialVoiceForNewAlarm`). 그것이 기본 목소리가 아니면(내 목소리) 첫 기본 목소리로
 * 간다 — 내 목소리의 준비는 이 화면이 받는 것이 아니다. 기본 목소리 목록이 비었으면 null(= 예전처럼 전부를 본다).
 * iOS 짝은 `StockClipPrefetcher.setupVoiceID`.
 */
internal fun voiceSetupTargetVoiceId(gateVoiceId: String?, systemVoiceIds: List<String>): String? =
    gateVoiceId?.takeIf(systemVoiceIds::contains) ?: systemVoiceIds.firstOrNull()

/**
 * 그 목소리를 다 받아 받기 화면을 닫아도 되는가. 모르거나(null) 받을 것이 없으면(전체 0) 닫지 않는다 — 그때는 워커의
 * 성공과 '실제로 파일이 생겼는가'(`MainViewModel.completeVoiceSetupIfDownloaded`)가 닫는다.
 */
internal fun voiceSetupTargetReady(progress: Pair<Int, Int>?): Boolean =
    progress != null && progress.second > 0 && progress.first >= progress.second
