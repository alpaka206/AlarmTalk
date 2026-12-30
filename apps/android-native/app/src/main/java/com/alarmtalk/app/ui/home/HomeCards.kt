package com.alarmtalk.app

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material3.IconButton
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.OutlinedButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
internal fun EmptyAlarmHeroCard(
    onCreateAlarm: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    Card(
        onClick = onCreateAlarm,
        modifier = Modifier.wakerPressScale(interactionSource),
        interactionSource = interactionSource,
        shape = WakerHeroShape,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = wakerCardBorder(),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
    ) {
        // 좌측 텍스트 블록 / 우측 액션의 2단 구도 — + 를 문장 줄이 아니라 카드 전체에
        // 세로 중앙 정렬해, 버튼이 '카드의 액션'으로 읽히고 무게중심이 가운데로 온다.
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(20.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // '아직 알람이 없어요' 같은 상황 라벨은 두지 않는다 — 빈 화면이 이미 말해주고,
                // 제목의 '첫'이 상황 설명을 겸한다(라벨+제목+설명+CTA 템플릿 인상 제거).
                Text(
                    text = stringResource(R.string.hs_create_alarm_button),
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                // 기능 설명 대신 제품 약속 — '목소리로 깨우는 앱'이라는 정체성을
                // 첫 화면부터 말한다. 특정 목소리 이름은 쓰지 않는다(처음 온 사용자가
                // 모르는 이름을 만나 당황하지 않게; 이름은 실제 알람 카드에서만).
                Text(
                    text = stringResource(R.string.hs_empty_card_helper),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            // FAB(+)와 같은 아이콘·색 — 같은 액션은 같은 생김새. 알람이 생기면
            // 이 +가 우하단 FAB 로 자리만 옮겨가는 연속성을 만든다.
            Surface(
                modifier = Modifier.padding(start = 12.dp),
                shape = WakerPillShape,
                color = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ) {
                Box(
                    modifier = Modifier.size(40.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = stringResource(R.string.r3app_bottom_create_alarm_desc),
                        modifier = Modifier.size(22.dp),
                    )
                }
            }
        }
    }
}

/**
 * 알람 목록의 '내 목소리 녹음' 안내 카드를 그릴지(`docs/spec/voice-and-message.md` §4-1 「미리듣기로 가는 입구」).
 *
 * 2026-12-14 운영 기록: 최근 90일 가입자 161명 중 이용권 화면을 본 사람이 3명, 목소리 등록을 해 본 사람이 2명이었다 —
 * 결제 전 미리듣기(1.4)는 목소리 탭에 들어가 '추가' 를 눌러야만 만난다. 그래서 알람을 쓰는 자리에서 한 번 알려 준다.
 *
 * - **무료가 확인된 계정만.** 응답 전의 기본값을 '무료' 로 읽지 않는다(배너와 같은 신호 — `BannerAdGate`).
 * - **알람이 하나라도 있을 때만.** 첫 알람 전에는 빈 상태 카드 하나만 말한다 — 할 일이 둘이면 둘 다 안 한다.
 * - 내 목소리가 있으면 그리지 않는다. 목소리 목록을 아직 못 받았으면(모른다) 그리지 않는다. 저장 전 초안은 보지 않는다 —
 *   초안이 있는 사람이 누르면 목소리 탭이 그 초안의 확정 화면을 다시 연다.
 * - 한 번 닫으면 그 계정에 다시 그리지 않는다.
 */
internal object VoicePreviewEntryGate {
    fun shows(
        confirmedFree: Boolean,
        voicesLoaded: Boolean,
        hasOwnVoice: Boolean,
        hasAnyAlarm: Boolean,
        dismissed: Boolean,
    ): Boolean = confirmedFree && voicesLoaded && !hasOwnVoice && hasAnyAlarm && !dismissed
}

@Composable
internal fun VoicePreviewEntryCard(
    onOpen: () -> Unit,
    onDismiss: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    Card(
        onClick = onOpen,
        modifier = Modifier.wakerPressScale(interactionSource),
        interactionSource = interactionSource,
        shape = WakerCardShape,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = wakerCardBorder(),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = Icons.Outlined.Mic,
                contentDescription = null,
                modifier = Modifier.size(24.dp),
                tint = MaterialTheme.colorScheme.primary,
            )
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(start = 12.dp, top = 8.dp, bottom = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = stringResource(R.string.voice_preview_card_title),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                // 결제 조건을 녹음 **전에** 말한다 — 저장하는 순간에야 알면 허탕으로 읽힌다.
                Text(
                    text = stringResource(R.string.voice_preview_card_body),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = onDismiss) {
                Icon(
                    imageVector = Icons.Outlined.Close,
                    contentDescription = stringResource(R.string.voice_preview_card_close),
                    modifier = Modifier.size(20.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/**
 * 알람이 울린 뒤 한 번 묻는 한 줄 질문 — 순수 판정(`docs/spec/usage-events.md` §7.1).
 *
 * 한 번 써 보고 떠나는 사람이 왜 떠나는지 기록만으로는 알 수 없다(2026-12-21 운영 기록 — 오류 없이 하루 쓰고 끝난다).
 * 그래서 알람이 한 번이라도 울린 기기에서, 그 계정에 한 번만 묻는다. 답하거나 닫으면 다시 묻지 않는다.
 */
internal object RingFeedbackGate {
    /** 답의 종류 — 기록의 `step` 은 `ring_feedback_<key>` 다. iOS `RingFeedbackGate.answers` 와 같은 목록·순서. */
    val answers = listOf(
        "good" to R.string.ring_feedback_good,
        "voice_awkward" to R.string.ring_feedback_voice_awkward,
        "not_waking" to R.string.ring_feedback_not_waking,
        "hard_to_use" to R.string.ring_feedback_hard_to_use,
    )

    fun shows(hasRung: Boolean, done: Boolean, hasAnyAlarm: Boolean): Boolean = hasRung && !done && hasAnyAlarm
}

/**
 * 질문 카드의 상태 — 그릴지를 **목록이** 먼저 알아야 해서 카드 밖으로 올렸다. 카드가 스스로 아무것도 안 그리는 자리에
 * 목록 항목을 넣어 두면 `spacedBy` 가 빈 항목 몫의 간격을 더해 목록 위가 벌어진다.
 */
@androidx.compose.runtime.Stable
internal class RingFeedbackState(
    private val store: com.alarmtalk.app.data.RingFeedbackStore,
    val accountId: String?,
) {
    var done by mutableStateOf(store.isDone(accountId))
        private set

    // 답한 직후에는 같은 자리에서 고맙다고 말하고, 화면을 떠나면 사라진다.
    var thanked by mutableStateOf(false)
        private set

    // ⚠ '울렸다' 는 울림 서비스가 디스크에 적는다 — Compose 가 지켜보지 않는 값이라 화면으로 돌아올 때 다시 읽는다
    //   ([rememberRingFeedbackState] 의 재개 효과). 안 그러면 목록을 띄워 둔 채 첫 알람이 울린 사람은 탭을 오갈 때까지
    //   질문을 못 본다.
    var hasRung by mutableStateOf(store.hasRung())
        private set

    fun refreshHasRung() {
        hasRung = store.hasRung()
    }

    fun asking(hasAnyAlarm: Boolean): Boolean =
        RingFeedbackGate.shows(hasRung = hasRung, done = done, hasAnyAlarm = hasAnyAlarm)

    /** 카드가 무엇이든 그리는가 — 묻는 중이거나, 방금 답해 고맙다고 말하는 중. */
    fun visible(hasAnyAlarm: Boolean): Boolean = asking(hasAnyAlarm) || thanked

    fun finish(thank: Boolean) {
        store.markDone(accountId)
        done = true
        thanked = thank
    }
}

@Composable
internal fun rememberRingFeedbackState(accountId: String?): RingFeedbackState {
    val context = LocalContext.current
    val store = remember { com.alarmtalk.app.data.RingFeedbackStore(context) }
    val state = remember(accountId) { RingFeedbackState(store, accountId) }
    androidx.lifecycle.compose.LifecycleResumeEffect(state) {
        state.refreshHasRung()
        onPauseOrDispose {}
    }
    return state
}

/** 알람 목록 맨 위의 질문 카드 — 그릴지는 부르는 쪽이 [RingFeedbackState.visible] 로 먼저 정한다. */
@Composable
internal fun RingFeedbackCard(state: RingFeedbackState, hasAnyAlarm: Boolean) {
    val context = LocalContext.current
    val accountId = state.accountId
    val asking = state.asking(hasAnyAlarm)
    val thanked = state.thanked
    if (!asking && !thanked) return
    LaunchedEffect(asking) {
        if (asking) com.alarmtalk.app.data.FirstRunSignals.record(context, "ring_feedback_offered", accountId)
    }
    val finish = { step: String, thank: Boolean ->
        com.alarmtalk.app.data.FirstRunSignals.record(context, step, accountId)
        state.finish(thank)
    }
    Card(
        shape = WakerCardShape,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = wakerCardBorder(),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
    ) {
        if (thanked) {
            Text(
                text = stringResource(R.string.ring_feedback_thanks),
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            Column(modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, bottom = 16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = stringResource(R.string.ring_feedback_title),
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    IconButton(onClick = { finish("ring_feedback_dismissed", false) }) {
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = stringResource(R.string.voice_preview_card_close),
                            modifier = Modifier.size(20.dp),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                // 두 줄에 둘씩 — 글자 크기를 키워도 칸 안에서 줄바꿈으로 흐른다.
                Column(
                    modifier = Modifier.padding(end = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    RingFeedbackGate.answers.chunked(2).forEach { pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            pair.forEach { (key, label) ->
                                OutlinedButton(
                                    onClick = { finish("ring_feedback_$key", true) },
                                    modifier = Modifier.weight(1f),
                                    shape = WakerChipShape,
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 10.dp),
                                ) {
                                    Text(
                                        text = stringResource(label),
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        textAlign = TextAlign.Center,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
