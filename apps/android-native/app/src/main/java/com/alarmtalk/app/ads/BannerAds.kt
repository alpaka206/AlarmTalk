package com.alarmtalk.app.ads

import android.util.Log
import com.alarmtalk.app.findHostActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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

internal object BannerAds {
    /** 이 빌드에 배너 단위가 있는가. 없으면(빈 운영 ID) 배너 자리 자체를 만들지 않는다. */
    val configured: Boolean get() = BuildConfig.ADMOB_BANNER_AD_UNIT_ID.isNotBlank()
}

/**
 * 목록 끝의 적응형 배너 한 장. 부르는 쪽이 [BannerAdGate.shows] 로 그릴지를 먼저 정한다.
 *
 * - **동의 양식을 여기서 띄우지 않는다.** 목록을 보다가 양식이 튀어나오면 안 된다 — 동의 정보만 조용히 갱신하고
 *   `canRequestAds` 가 거짓이면(규정이 있는 지역에서 아직 고르지 않았다) 요청하지 않는다. 양식은 보상형 광고를 고른 순간과
 *   동의 내역 화면의 '광고 개인정보 설정' 이 띄운다(`RewardedAds`).
 * - **광고가 실제로 올 때까지 자리를 차지하지 않는다**(높이 0) — 재고가 없을 때 빈 상자가 남지 않는다.
 * - 화면을 떠나면 `destroy` 한다(목록 항목이 재사용 밖으로 나가도 같다).
 */
@Composable
internal fun ListEndBannerAd(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val activity = remember(context) { context.findHostActivity() } ?: return
    var canRequest by remember { mutableStateOf(false) }
    var loaded by remember { mutableStateOf(false) }
    LaunchedEffect(activity) {
        canRequest = RewardedAds.refreshConsentInfo(activity).canRequestAds()
        if (canRequest) RewardedAds.ensureInitialized(activity)
    }
    if (!canRequest) return
    BoxWithConstraints(modifier = modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val widthDp = maxWidth.value.toInt().coerceAtLeast(1)
        val adView = remember(widthDp) {
            AdView(activity).apply {
                adUnitId = BuildConfig.ADMOB_BANNER_AD_UNIT_ID
                setAdSize(AdSize.getInlineAdaptiveBannerAdSize(widthDp, BANNER_MAX_HEIGHT_DP))
                adListener = object : AdListener() {
                    override fun onAdLoaded() {
                        loaded = true
                    }

                    override fun onAdFailedToLoad(error: LoadAdError) {
                        Log.w(AlarmTalkLog.TAG, "BannerAds load failed code=${error.code}")
                        loaded = false
                    }
                }
                loadAd(AdRequest.Builder().build())
            }
        }
        DisposableEffect(adView) {
            onDispose { adView.destroy() }
        }
        Box(modifier = if (loaded) Modifier else Modifier.height(0.dp)) {
            AndroidView(factory = { adView })
        }
    }
}
