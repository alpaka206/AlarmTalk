package com.alarmtalk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * 목소리 탭 — 탭 공통 틀(홈 그라데이션 바탕 · 좌우 20 · 위 24 · 카드 간 16, 알람 목록 `AlarmListScreen` 과 같은 값) 안에
 * 맨 위 오류 줄, 목소리 패널([panel] — 라우트가 `VoiceProfileManagementPanel` 을 직접 그린다), 목록 끝 배너를 놓는다.
 *
 * 예전에는 알람 목록 화면이 이 탭까지 그려서 패널 인자 30여 개가 그 화면을 거쳐 그대로 넘어갔다. 탭 전환·화면 전환은
 * 라우트가 아니라 `NavHost` 가 정하므로 이 분리로 바뀌지 않는다(`isBottomBarTab()`).
 */
@Composable
internal fun VoicesTabScreen(
    contentPadding: PaddingValues,
    // 목소리 탭에서 한 일이 안 됐다는 이유(`MainViewModel.voiceTabError`) — 탭 맨 위에 빨간 글자로.
    errorText: String?,
    /** 목록 끝에 배너 광고를 그릴지 — 무료가 확인된 계정만(`BannerAdGate.shows`, 스펙 ad-rewards §2-1). */
    showBannerAd: Boolean,
    panel: @Composable () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            // 모든 탭에 같은 그라데이션 배경 — 탭 전환 시 배경 톤이 튀지 않게 한 공간으로.
            .background(homeGradientBrush()),
    ) {
        Column(modifier = Modifier.fillMaxSize().padding(contentPadding)) {
            LazyColumn(
                state = rememberLazyListState(),
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentPadding = PaddingValues(start = 20.dp, top = 24.dp, end = 20.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                // 페이지 대제목('목소리')은 두지 않는다 — 하단 탭 라벨이 이미 위치를 말해주고,
                // 첫 섹션 제목('내 목소리')이 곧바로 내용을 연다(알람 탭의 무제목과 일관).
                errorText?.let { reason ->
                    item {
                        Text(
                            text = reason,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.padding(horizontal = 4.dp),
                        )
                    }
                }
                item { panel() }
                if (showBannerAd) {
                    item(key = "banner_ad_voices") { com.alarmtalk.app.ads.ListEndBannerAd(com.alarmtalk.app.ads.BannerSlot.Voices) }
                }
            }
        }
    }
}
