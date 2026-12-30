package com.alarmtalk.app.ads

import android.app.Activity
import android.util.Log
import android.view.ViewGroup
import com.alarmtalk.app.findHostActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.alarmtalk.app.BuildConfig
import com.alarmtalk.app.core.AlarmTalkLog
import com.alarmtalk.app.PaidVoiceAccess
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

/**
 * 무료 계정의 **목록 끝 배너**를 그릴지 — 순수 판정(`docs/spec/ad-rewards.md` §2-1). iOS `BannerAdGate.shows` 와 같은 표다.
 *
 * 넷이 다 참이어야 한다: 서버 스위치(`banner_ads`) · 이 빌드에 배너 단위가 있다 · 구독 현황을 **이번 실행에 서버에서
 * 받았다**(디스크에서 되살린 지난 답은 세지 않는다) · 그 결과가
 * 이용권 없음이다. ⚠ **모르면 그리지 않는다** — 콜드 스타트에 세션의 옛 `plan=free` 만 보고 그리면 결제한 사람에게 광고가
 * 번쩍인다(플러스의 '광고 없이 쓰기' 가 깨진다).
 */
internal object BannerAdGate {
    fun shows(
        serverEnabled: Boolean,
        configured: Boolean,
        subscriptionLoaded: Boolean,
        access: PaidVoiceAccess,
    ): Boolean = serverEnabled && configured && subscriptionLoaded && access == PaidVoiceAccess.NotEntitled
}

/** 배너 높이 상한(dp) — 목록 끝의 한 줄짜리 자리다. 인라인 적응형은 상한이 없으면 화면만큼 커질 수 있다. iOS 도 같은 값. */
private const val BANNER_MAX_HEIGHT_DP = 100

/** 목록의 좌우 여백(dp) — 알람 탭·목소리 탭 모두 20 씩이다(`AlarmListScreen`·`VoicesTabScreen` 의 `contentPadding`). */
private const val LIST_HORIZONTAL_PADDING_DP = 20

/**
 * 미리 받는 배너의 폭을 자리 폭보다 이만큼 좁게 잡는다(dp). `screenWidthDp` 는 정수로 맞춘 값이라 실제 자리가 1dp 좁을 수
 * 있다 — 그러면 폭 규칙([BannerSlotHolder])이 미리 받은 배너를 버리고 다시 받는다. 1~2dp 좁은 배너는 가운데에 놓여 티가 안 난다.
 */
private const val PREFETCH_WIDTH_SLACK_DP = 2

/** 목록 끝 배너의 자리 — 알람 탭과 목소리 탭(스펙 ad-rewards §2-1). 자리마다 배너 한 장을 들고 있는다. */
internal enum class BannerSlot { Alarms, Voices }

/**
 * 자리별 배너 보관함 — 순수 로직이다(뷰 타입을 떼어 JVM 테스트가 돈다, `BannerSlotHolderTest`). iOS `BannerSlotHolder` 짝.
 *
 * - **자리마다 한 장을 만들어 들고 있는다.** 목록 항목이 화면 밖으로 나가거나 탭을 옮겨도 버리지 않는다 — 돌아오면 이미 받은
 *   광고가 곧바로 보인다(예전에는 그때마다 새로 만들고 처음부터 받아 "리스트 밑 광고가 늦게 뜬다", 2026-12-30 오너).
 * - **폭은 처음 만든 폭을 쓰고, 자리가 그보다 좁아질 때만 새로 만든다.** 넓어지면 그대로 두고 가운데에 놓는다 — 폭이 조금
 *   바뀔 때마다 다시 받으면 지금의 지연이 그대로 돌아온다.
 * - **주인(owner)이 다르면 새로 만든다.** 안드로이드에서 주인은 화면(Activity)이다 — 다른 화면의 컨텍스트로 만든 배너를
 *   붙이지 않는다(그 화면이 사라졌으면 깨진 뷰다).
 * - [release] 는 그 주인의 배너를(주인을 주지 않으면 전부) 없앤다.
 */
internal class BannerSlotHolder<V : Any>(
    private val create: (slot: BannerSlot, widthDp: Int, owner: Any) -> V,
    private val destroy: (V) -> Unit,
) {
    private class Entry<V>(val view: V, val widthDp: Int, val owner: Any)

    private val entries = mutableMapOf<BannerSlot, Entry<V>>()

    /** 그 자리의 배너 — 쓸 수 있으면 그대로, 아니면(없음·주인이 다름·자리가 더 좁음) 옛것을 없애고 새로 만든다. */
    fun obtain(slot: BannerSlot, widthDp: Int, owner: Any): V {
        val current = entries[slot]
        if (current != null && current.owner === owner && current.widthDp <= widthDp) return current.view
        current?.let { destroy(it.view) }
        return create(slot, widthDp, owner).also { entries[slot] = Entry(it, widthDp, owner) }
    }

    /**
     * 그 주인의 배너가 아직 없을 때만 만든다 — 미리 받기용. 이미 있으면(목록이 먼저 그려 정확한 폭으로 만들었다) 근사한 폭으로
     * 갈아 치우지 않는다 — 그러면 보이고 있던 배너를 없앤다.
     */
    fun prefetch(slot: BannerSlot, widthDp: Int, owner: Any) {
        val current = entries[slot]
        if (current != null && current.owner === owner) return
        obtain(slot, widthDp, owner)
    }

    /** [owner] 의 배너를(null 이면 전부) 없앤다. 없앤 것이 있었는가. */
    fun release(owner: Any? = null): Boolean {
        val gone = entries.filterValues { owner == null || it.owner === owner }
        gone.forEach { (slot, entry) ->
            entries.remove(slot)
            destroy(entry.view)
        }
        return gone.isNotEmpty()
    }

    /** 그 자리에 들고 있는 배너의 폭(없으면 null) — 테스트가 본다. */
    fun widthOf(slot: BannerSlot): Int? = entries[slot]?.widthDp
}

/** 들고 있는 배너 한 장 — 뷰와 '광고가 왔는가'(높이 0 이 아닌가). */
internal class HeldBanner(val view: AdView, val loaded: MutableState<Boolean>)

internal object BannerAds {
    /** 이 빌드에 배너 단위가 있는가. 없으면(빈 운영 ID) 배너 자리 자체를 만들지 않는다. */
    val configured: Boolean get() = BuildConfig.ADMOB_BANNER_AD_UNIT_ID.isNotBlank()

    /**
     * 조용한 동의 갱신을 거쳐 광고를 요청해도 된다고 확인했는가 — 목록 끝 배너가 이 값이 참일 때만 그린다. 앱 시작 직후
     * [prepare] 가 미리 채운다(Compose 상태라 참이 되는 순간 다시 그려진다).
     */
    var canRequest by mutableStateOf(false)
        private set

    /** [release] 로 배너를 없앨 때마다 오른다 — 목록 항목이 쥐고 있던(이미 없앤) 배너를 다시 꺼내게 하는 열쇠. */
    var generation by mutableIntStateOf(0)
        private set

    private val scope = MainScope()
    private var preparing: CompletableDeferred<Boolean>? = null

    // 메인 스레드에서만 만진다(Compose 효과·광고 콜백).
    private val holder = BannerSlotHolder(
        create = { _, widthDp, owner -> createBanner(owner as Activity, widthDp) },
        destroy = { banner: HeldBanner ->
            (banner.view.parent as? ViewGroup)?.removeView(banner.view)
            banner.view.destroy()
        },
    )

    /**
     * 동의 정보를 **조용히** 갱신하고(양식 없음), 광고를 요청해도 되면 SDK 를 시작한다. 광고를 **요청하지는 않는다.**
     * 메인 스레드에서 부른다.
     *
     * - 앱 시작 직후(구독 답을 기다리는 것과 나란히)와 게이트가 열릴 때 부른다 — 게이트가 열리는 순간에는 대개 이미 끝나 있다.
     * - 겹치면 하나만 돈다. '요청해도 된다' 를 한 번 받으면 이번 실행 동안 다시 갱신하지 않고 저장된 동의만 읽는다. '안 된다' 는
     *   남겨 두지 않는다 — 다음 부름이 다시 갱신한다.
     * - SDK 초기화(앱 측정 시작)는 `canRequestAds` 가 참일 때만이다 — 매니페스트의 `DELAY_APP_MEASUREMENT_INIT` 와 같은 약속.
     */
    suspend fun prepare(activity: Activity): Boolean {
        if (!configured) return false
        if (canRequest) {
            if (RewardedAds.storedCanRequestAds(activity)) return true
            canRequest = false
        }
        val running = preparing ?: CompletableDeferred<Boolean>().also { deferred ->
            preparing = deferred
            scope.launch {
                val allowed = runCatching { RewardedAds.refreshConsentInfo(activity).canRequestAds() }.getOrDefault(false)
                if (allowed) RewardedAds.ensureInitialized(activity)
                canRequest = allowed
                preparing = null
                deferred.complete(allowed)
            }
        }
        return running.await()
    }

    /** 그 자리의 배너를 꺼낸다(없으면 만들어 요청을 시작한다). 메인 스레드에서 부른다. */
    fun obtain(slot: BannerSlot, widthDp: Int, activity: Activity): HeldBanner = holder.obtain(slot, widthDp, activity)

    /** 게이트가 열린 순간 두 자리의 첫 요청을 시작한다 — 목록 항목이 그려지기를 기다리지 않는다. */
    fun prefetchAll(widthDp: Int, activity: Activity) {
        BannerSlot.entries.forEach { holder.prefetch(it, widthDp, activity) }
    }

    /** [owner] 화면의 배너를(null 이면 전부) 없앤다. */
    fun release(owner: Activity? = null) {
        if (holder.release(owner)) generation++
    }

    private fun createBanner(activity: Activity, widthDp: Int): HeldBanner {
        val loaded = mutableStateOf(false)
        val view = AdView(activity).apply {
            adUnitId = BuildConfig.ADMOB_BANNER_AD_UNIT_ID
            setAdSize(AdSize.getInlineAdaptiveBannerAdSize(widthDp, BANNER_MAX_HEIGHT_DP))
            adListener = object : AdListener() {
                override fun onAdLoaded() {
                    loaded.value = true
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    Log.w(AlarmTalkLog.TAG, "BannerAds load failed code=${error.code}")
                    loaded.value = false
                }
            }
            // 자동 새로고침(AdMob 콘솔 설정)은 그대로 둔다 — 한 번 요청하면 SDK 가 이어서 바꿔 단다.
            loadAd(AdRequest.Builder().build())
        }
        return HeldBanner(view, loaded)
    }
}

/**
 * 배너의 앱 수준 수명 — `AlarmTalkApp` 최상단에서 한 번 부른다(스펙 ad-rewards §2-1).
 *
 * - [warmUp]: 앱 시작 직후 동의 갱신 + SDK 초기화를 미리 해 둔다(구독 답을 기다리는 것과 나란히). 결제한 것이 확실한 계정은
 *   부르는 쪽이 거짓을 넘긴다. 광고는 요청하지 않는다.
 * - [gateOpen]([BannerAdGate.shows])이 참이 되는 순간 두 자리의 첫 요청을 시작한다 — 폭은 화면 폭에서 목록 좌우 여백을 뺀
 *   근사값이다(자리가 더 좁으면 폭 규칙이 다시 만든다).
 * - **게이트가 닫히거나 계정이 바뀌거나 이 화면(Activity)이 사라지면** 이 화면의 배너를 모두 없앤다. Activity 컨텍스트로 만든
 *   AdView 를 다음 화면(회전·다크 모드 전환으로 다시 만든 Activity)이 물려받지 않는다 — 그 화면에서 새로 받는다.
 *   주인이 화면이라 다른 화면의 배너는 건드리지 않는다(옛 화면의 정리가 새 화면보다 늦게 와도 새 배너가 살아남는다).
 */
@Composable
internal fun BannerAdsLifecycle(warmUp: Boolean, gateOpen: Boolean, accountId: String?) {
    val context = LocalContext.current
    val activity = remember(context) { context.findHostActivity() } ?: return
    val screenWidthDp = LocalConfiguration.current.screenWidthDp
    LaunchedEffect(activity, warmUp) {
        if (warmUp) BannerAds.prepare(activity)
    }
    LaunchedEffect(activity, gateOpen, accountId) {
        if (gateOpen && BannerAds.prepare(activity)) {
            val widthDp = (screenWidthDp - 2 * LIST_HORIZONTAL_PADDING_DP - PREFETCH_WIDTH_SLACK_DP).coerceAtLeast(1)
            BannerAds.prefetchAll(widthDp, activity)
        }
    }
    // 닫힐 때만 없앤다. 열리는 쪽까지 이 효과의 키로 걸면 열리는 순간 옛 효과의 정리가 돌아, 같은 프레임에 목록이 막 만든
    // 배너를 곧바로 없앤다(요청이 두 번 나간다).
    LaunchedEffect(activity, gateOpen) {
        if (!gateOpen) BannerAds.release(activity)
    }
    DisposableEffect(activity, accountId) {
        onDispose { BannerAds.release(activity) }
    }
}

/**
 * 목록 끝의 적응형 배너 한 장. 부르는 쪽이 [BannerAdGate.shows] 로 그릴지를 먼저 정한다.
 *
 * - **배너는 자리마다 앱이 들고 있다**([BannerAds]) — 이 항목이 사라질 때 `destroy` 하지 않고 부모에서 떼기만 한다. 다시
 *   그려지면 같은 뷰를 붙인다(이미 받은 광고가 곧바로 보인다). 없애는 것은 [BannerAdsLifecycle] 이다.
 * - **동의 양식을 여기서 띄우지 않는다.** 목록을 보다가 양식이 튀어나오면 안 된다 — 동의 정보만 조용히 갱신하고
 *   `canRequestAds` 가 거짓이면(규정이 있는 지역에서 아직 고르지 않았다) 요청하지 않는다. 양식은 보상형 광고를 고른 순간과
 *   동의 내역 화면의 '광고 개인정보 설정' 이 띄운다(`RewardedAds`).
 * - **광고가 실제로 올 때까지 자리를 차지하지 않는다**(높이 0) — 재고가 없을 때 빈 상자가 남지 않는다.
 */
@Composable
internal fun ListEndBannerAd(slot: BannerSlot, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val activity = remember(context) { context.findHostActivity() } ?: return
    // 보통은 앱 시작 때 이미 끝나 있다 — 그때는 저장된 동의만 읽고 곧바로 돌아온다.
    LaunchedEffect(activity) { BannerAds.prepare(activity) }
    if (!BannerAds.canRequest) return
    BoxWithConstraints(modifier = modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val widthDp = maxWidth.value.toInt().coerceAtLeast(1)
        val generation = BannerAds.generation
        val banner = remember(slot, widthDp, activity, generation) { BannerAds.obtain(slot, widthDp, activity) }
        val loaded by banner.loaded
        Box(modifier = if (loaded) Modifier else Modifier.height(0.dp)) {
            key(banner) {
                AndroidView(
                    // 같은 뷰를 다른 항목이 붙이고 있었으면 거기서 떼어 온다.
                    factory = { banner.view.also { (it.parent as? ViewGroup)?.removeView(it) } },
                    // 항목이 사라지면 떼기만 한다 — `destroy` 하지 않는다(다시 붙인다).
                    onRelease = { (it.parent as? ViewGroup)?.removeView(it) },
                )
            }
        }
    }
}
