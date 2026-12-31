package com.alarmtalk.app

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.alarmtalk.app.network.VoiceProfile

// VoiceProfileManagement 행/필드 하위 컴포넌트.

internal enum class VoiceRegistrationStep {
    Source,
    Details,

    /** 등록 요청 후 클론 생성 대기 — 결정 전까지 플로우 밖으로 나가지 않는다. */
    Creating,

    /** 생성 완료 — 미리듣기 문구 확인·수정 후 유지/삭제를 결정하는 스텝. */
    Preview,

    /** 승격 직후 — 알람 문구(사전렌더)를 사용자 주도로 즉시 생성·다운로드하는 스텝.
     *  건너뛰어도 서버 cron 이 백그라운드에서 이어받으므로 언제든 닫을 수 있다. */
    Prerendering,
}

/**
 * 목소리 등록 세부 정보의 칸 위 라벨 — 칸 안에 떠 있는 M3 라벨을 쓰지 않는다(2026-11-15). 첫 칸의 떠 있는 라벨이 상단바에
 * 붙어 보였고, 빈 칸만 라벨이 칸 안에 있어 칸마다 모양이 달랐다. iOS `VoiceCloneUploadFlow.fieldLabel` 과 같은 결이다
 * (12 · 굵게 · 흐린 글자).
 */
@Composable
internal fun VoiceFieldLabel(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/**
 * **실패를 보이지 않고 다시 건다**(2026-11-09 오너: "생성에 실패했어요를 하지 말고 실패했으면 그냥 생성되고 재시도해야지").
 * 사전렌더가 `failed`(서버 cron 이 5번 시도하고 멈춤)면 목소리 탭이 재시도 라우트를 **스스로** 부른다 — 한 목소리에
 * **앱 프로세스당 한 번**. cron 이 다시 5번을 시도하고, 다음 실행이 또 한 번 다시 건다. iOS 짝 `VoiceAutoRetry`.
 * (말투 분석 재시도는 2026-12-06 에 분석과 함께 없앴다.)
 */
internal object VoiceAutoRetry {
    private val prerender = java.util.Collections.synchronizedSet(mutableSetOf<String>())

    /** 이번 프로세스에서 이 목소리의 사전렌더를 처음 다시 거는가(그렇다면 표시를 남긴다). */
    fun claimPrerender(voiceId: String): Boolean = prerender.add(voiceId)
}

/**
 * 목소리 목록의 섹션 머리 — [내 목소리][기본 목소리].
 *
 * ⚠ **접지 않는다**(2026-11-09 오너 — 접기 표시와 기능 삭제). 목소리는 계정당 하나 + 기본 넷이라 접어서 아낄 자리가 없고,
 * 접힌 채로 두면 쓸 수 있는 목소리가 가려진다. iOS 짝 `VoiceSectionCard`.
 *
 * [trailing] 은 '내 목소리' 머리의 [생성 가능 n/1회][추가] 자리.
 */
@Composable
internal fun VoiceCatalogSectionHeader(
    title: String,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 40.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            modifier = Modifier.padding(vertical = 4.dp),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
        )
        Spacer(modifier = Modifier.weight(1f))
        trailing?.invoke(this)
    }
}

/**
 * 목소리 목록 전체를 감싸는 그룹 카드. 목소리마다 카드를 하나씩 띄우면 같은 크기 상자가
 * 대여섯 개 떠 있어 산만한데, 한 덩어리 안에서 헤어라인으로만 나누면 조용해진다
 * (설정 화면·시트에서 이미 쓰는 문법).
 */
@Composable
internal fun VoiceCatalogGroup(
    rows: List<@Composable () -> Unit>,
) {
    if (rows.isEmpty()) return
    OutlinedCard(
        shape = WakerCardShape,
        border = wakerCardBorder(),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            rows.forEachIndexed { index, row ->
                row()
                if (index != rows.lastIndex) {
                    // 이름 시작선까지 들여쓴 헤어라인 — 시트 옵션 행과 같은 문법.
                    WakerRowDivider(Modifier.padding(start = 16.dp))
                }
            }
        }
    }
}

/**
 * 목소리 목록의 한 행. 내 목소리·기본 목소리를 같은 모양으로 세운다 —
 * 둘 다 "알람에 쓸 수 있는 목소리"라는 같은 종류인데 예전에는 섹션과 시트로 흩어져 있어서,
 * 무료 사용자에겐 정작 쓸 수 있는 기본 목소리 4개가 시트를 열기 전까진 보이지 않았다.
 *
 * 행을 누르면: 내 목소리는 관리 시트(이름 수정·삭제), 그 외에는 미리듣기.
 * 내 목소리는 손댈 게 있는 유일한 행이라 행 전체를 그 입구로 준다 — 작은 ⋮ 만 과녁으로
 * 두면 매번 조준해야 한다. 듣기는 어느 행에서든 '듣기' 글자로 따로 누른다.
 */
@Composable
internal fun VoiceCatalogRow(
    name: String,
    isPlaying: Boolean,
    onPreview: () -> Unit,
    enabled: Boolean = true,
    onOpenActions: (() -> Unit)? = null,
    download: VoiceDownloadState? = null,
    belowContent: (@Composable ColumnScope.() -> Unit)? = null,
) {
    // 관리할 게 있는 행(내 목소리)은 행 전체가 그 입구, 나머지는 행 전체가 재생.
    val rowAction = onOpenActions ?: onPreview
    // ⚠ **리플 대신 축소로 알린다**(2026-09-06, 알람 행과 같은 규칙 —
    // `ui/components/ControlsAndPermissions.kt` 의 `pressScale`). 리플을 끄면서 아무 반응도
    // 없어져, 목소리를 눌러도 미리듣기가 시작되기 전까지는 눌렸는지 알 수 없었다.
    val rowInteractionSource = remember { MutableInteractionSource() }
    val rowPressed by rowInteractionSource.collectIsPressedAsState()
    val pressScale by animateFloatAsState(
        targetValue = if (rowPressed) 0.98f else 1f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMedium),
        label = "voiceRowPressScale",
    )
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .graphicsLayer {
                scaleX = pressScale
                scaleY = pressScale
            }
            // 눌림 리플은 끈다 — 행 전체를 덮는 사각 하이라이트가 그룹 카드 모서리와 어긋난다.
            .clickable(
                enabled = enabled,
                interactionSource = rowInteractionSource,
                indication = null,
                onClick = rowAction,
            )
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                // ⋮ 가 있든 없든 행 높이를 같게 — 목록이 들쭉날쭉해지지 않는다.
                .heightIn(min = VoiceCatalogRowContentHeight),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = name,
                modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            if (onOpenActions != null) {
                IconButton(onClick = onOpenActions, enabled = enabled) {
                    Icon(
                        imageVector = Icons.Outlined.MoreVert,
                        contentDescription = stringResource(R.string.voicesr_more),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else if (download != null) {
                // 아직 폰에 없는 기본 목소리 — 받기 버튼, 받는 동안은 그 자리에 0~100% 원(스펙 voice-and-message 「필요할 때 받는다」).
                // 미리듣기는 앱에 들어 있어 받지 않아도 들린다 — 재생 버튼은 그대로 둔다.
                VoiceDownloadControl(download, enabled)
            } else {
                // ⋮ 가 없는 행도 같은 폭을 비워 둔다 — 안 그러면 '듣기'가 행마다
                // 좌우로 어긋나 목록이 들쭉날쭉해 보인다.
                Spacer(modifier = Modifier.width(VoiceCatalogRowContentHeight))
            }
            // 듣기 ↔ 정지 — 머티리얼 아이콘(2026-08-17 "글리프는 각 OS 것").
            IconButton(onClick = onPreview, enabled = enabled) {
                Icon(
                    imageVector = if (isPlaying) Icons.Filled.Stop else Icons.AutoMirrored.Filled.VolumeUp,
                    contentDescription = stringResource(
                        if (isPlaying) R.string.voicesr_preview_stop else R.string.voicesr_preview_action,
                    ),
                    tint = MaterialTheme.colorScheme.primary,
                )
            }
        }
        belowContent?.invoke(this)
    }
}

/** 기본 목소리 행의 받기 상태 — 다 받은 목소리는 null 이다(아무것도 더 그리지 않는다). */
internal sealed interface VoiceDownloadState {
    /** 아직 폰에 없다 — 누르면 받는다. */
    data class NotDownloaded(val onDownload: () -> Unit) : VoiceDownloadState

    /** 받는 중 — [percent] 는 0~100. */
    data class Downloading(val percent: Int) : VoiceDownloadState
}

@Composable
private fun VoiceDownloadControl(state: VoiceDownloadState, enabled: Boolean) {
    when (state) {
        is VoiceDownloadState.NotDownloaded -> IconButton(onClick = state.onDownload, enabled = enabled) {
            Icon(
                imageVector = Icons.Outlined.FileDownload,
                contentDescription = stringResource(R.string.voices_default_download_action),
                tint = MaterialTheme.colorScheme.primary,
            )
        }
        is VoiceDownloadState.Downloading -> Box(
            modifier = Modifier.size(VoiceCatalogRowContentHeight),
            contentAlignment = Alignment.Center,
        ) {
            val percent = state.percent.coerceIn(0, 100)
            CircularProgressIndicator(
                progress = { percent / 100f },
                modifier = Modifier.size(34.dp),
                strokeWidth = 3.dp,
                color = MaterialTheme.colorScheme.primary,
                trackColor = MaterialTheme.colorScheme.surfaceVariant,
            )
            Text(
                text = stringResource(R.string.voices_default_download_percent, percent),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** 목소리 행의 내용 높이 — 미리듣기 IconButton(48dp) 기준. */
private val VoiceCatalogRowContentHeight = 48.dp

/**
 * 목소리 행 아래의 '알람 음성 준비 중 n%' — **막대와 숫자를 함께** 보인다(스펙 voice-and-message §4-1). 2026-11-22 두 앱
 * 통일 전에는 스피너 알약이라 얼마나 남았는지가 숫자로만 읽혔다. iOS `VoicePrerenderStatusRow` 와 같은 값이다 — 막대는 최대
 * 120·강조색, 사이 8, 글자 `bodySmall`·흐린 색. 막대 모양은 등록 마지막 단계의 막대와 같다(끝 점·틈 없음).
 */
@Composable
private fun VoicePrerenderProgressLine(percent: Int) {
    val fraction = percent.coerceIn(0, 100) / 100f
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LinearProgressIndicator(
            progress = { fraction },
            // 남는 폭이 120 보다 좁으면(큰 글씨) 막대가 줄고 글자는 그대로다.
            modifier = Modifier
                .weight(1f, fill = false)
                .widthIn(max = 120.dp),
            color = MaterialTheme.colorScheme.primary,
            trackColor = MaterialTheme.colorScheme.surfaceVariant,
            strokeCap = StrokeCap.Round,
            gapSize = 0.dp,
            drawStopIndicator = {},
        )
        Text(
            text = stringResource(R.string.voicesr_prerender_progress, percent),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
internal fun VoiceProfileRow(
    profile: VoiceProfile,
    enabled: Boolean,
    isPlaying: Boolean,
    onPreview: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    /** 메뉴의 '이 목소리로 새 알람 만들기' — null 이면 그 행을 그리지 않는다. */
    onCreateAlarm: (() -> Unit)? = null,
    /**
     * 유료 클론 목소리의 알람 음성 준비 진행률(0~100, 서버 사전렌더 + 로컬 다운로드). null 이면 그리지 않는다(다 됐거나 모른다).
     *
     * 서버 생성과 로컬 다운로드는 사용자에게 두 가지 일이 아니라 "알람 음성이 준비되는 중" 하나다. 단계별로 n/21 을 따로
     * 세면 생성이 끝나는 순간 100% 에서 0% 로 되돌아가 진행이 후퇴한 것처럼 보인다. 그래서 생성 0~50%, 다운로드 50~100% 로
     * 이어 붙인다.
     */
    readinessPercent: Int? = null,
) {
    val isProcessing = profile.status == "processing"
    val isDeleting = profile.status == "deleting"
    val rowEnabled = enabled && !isProcessing && !isDeleting
    var menuExpanded by remember { mutableStateOf(false) }

    // 만드는 중/지우는 중에는 미리듣기도 기본 지정도 의미가 없어 진행 문구만 보여준다.
    if (isProcessing || isDeleting) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .heightIn(min = VoiceCatalogRowContentHeight),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = profile.name,
                modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            VoiceProgressMessage(
                stringResource(
                    if (isProcessing) R.string.voicesr_status_creating else R.string.voicesr_status_deleting,
                ),
            )
        }
        return
    }

    VoiceCatalogRow(
        name = profile.name,
        isPlaying = isPlaying,
        onPreview = onPreview,
        enabled = rowEnabled,
        onOpenActions = { menuExpanded = true },
        belowContent = {
            // 알람 음성(사전렌더 클립) 준비 상태 — 서버·로컬 둘 다 끝났으면 아무것도 표시하지 않는다.
            // 실패는 그리지 않는다 — 목소리 탭이 스스로 다시 걸고(`VoiceAutoRetry`) 그동안 '준비 중' 으로 보인다.
            readinessPercent?.let { VoicePrerenderProgressLine(it) }
        },
    )
    if (menuExpanded) {
        VoiceProfileMenuSheet(
            profileName = profile.name,
            onRename = onRename,
            onDelete = onDelete,
            onCreateAlarm = onCreateAlarm,
            onDismiss = { menuExpanded = false },
        )
    }
}

/**
 * 목소리 행의 '⋮' 메뉴. Material3 DropdownMenu(작은 흰 박스) 대신 앱 고유 바텀시트를 쓴다 —
 * 이 앱의 다른 선택 UI(테마·목소리)가 전부 이 시트라서 톤이 맞고, 손가락이 닿는
 * 화면 아래쪽에서 열려 한 손 조작이 쉽다.
 *
 * 고칠 것은 이름 하나다. 이름은 클립에 들어가지 않고 목록·선택 시트 표시용이라 언제든
 * 고칠 수 있어야 한다 — 목소리는 계정당 1개, 교체는 월 1회라 등록 때 낸 오타를 못 고치면
 * 한 달을 그대로 산다.
 */
@Composable
private fun VoiceProfileMenuSheet(
    profileName: String,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    /** 메뉴의 '이 목소리로 새 알람 만들기' — null 이면 그 행을 그리지 않는다. */
    onCreateAlarm: (() -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    WakerSelectionSheet(title = profileName, onDismiss = onDismiss) { dismiss ->
        // 행은 `WakerSheetOptionGroup` 안에 — 밖에 두면 시트 간격(14)이 행마다 끼어 구분선 아래가 빈다(편집기 목소리 시트와 같은 수정).
        WakerSheetOptionGroup {
            if (onCreateAlarm != null) {
                WakerSheetOptionRow(
                    title = stringResource(R.string.voicesr_create_alarm_with_voice),
                    selected = false,
                    onClick = {
                        dismiss()
                        onCreateAlarm()
                    },
                    divider = true,
                )
            }
            WakerSheetOptionRow(
                title = stringResource(R.string.voices_edit_name_title),
                selected = false,
                onClick = {
                    dismiss()
                    onRename()
                },
                divider = true,
            )
            WakerSheetOptionRow(
                title = stringResource(R.string.voicesr_delete),
                selected = false,
                onClick = {
                    dismiss()
                    onDelete()
                },
                // 파괴적 항목은 색으로만 구분한다 — 아이콘을 붙이면 나머지 행에도 장식용
                // 아이콘을 달아야 균형이 맞고, 그때부터 시트가 아이콘 목록처럼 보인다.
                destructive = true,
            )
        }
    }
}
