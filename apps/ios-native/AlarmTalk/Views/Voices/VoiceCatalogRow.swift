import SwiftUI

/// 목소리 목록의 한 행 — **내 목소리·기본 목소리를 같은 모양으로** 세운다.
///
/// 안드로이드 `ui/voices/VoiceProfileRowComponents.kt` 의 `VoiceCatalogRow`.
/// 그 주석이 이 컴포넌트가 생긴 이유를 못박는다: 둘 다 "알람에 쓸 수 있는 목소리" 라는
/// 같은 종류인데 예전에는 섹션과 시트로 흩어져 있어서, **무료 사용자에겐 정작 쓸 수 있는
/// 기본 목소리 4개가 시트를 열기 전까진 보이지 않았다.**
///
/// - 행을 누르면: 내 목소리는 관리(이름 수정·삭제), 그 외에는 미리듣기.
///   내 목소리는 손댈 게 있는 유일한 행이라 행 전체를 그 입구로 준다 — 작은 ⋮ 만 과녁으로
///   두면 매번 조준해야 한다.
/// - **듣기 버튼은 어느 행에나 있다.** iOS 는 기본 목소리 시트 안에서만 재생할 수 있었다.
struct VoiceCatalogRow<Below: View>: View {
    @Environment(\.voiceAlarmTheme) private var theme

    let name: String
    var subtitle: String?
    let isPlaying: Bool
    let onPreview: () -> Void
    var enabled: Bool = true
    /// 있으면 ⋮ 버튼이 생기고 행 전체가 이 액션으로 간다(내 목소리 전용).
    var onOpenActions: (() -> Void)?
    /// 기본 목소리 행의 받기 상태 — 다 받았으면 nil(아무것도 더 그리지 않는다). 안드로이드 `VoiceDownloadState` 짝.
    var download: VoiceDownloadState?
    /// 받기 버튼을 눌렀을 때.
    var onDownload: () -> Void = {}
    @ViewBuilder var below: () -> Below

    /// 행 내용 높이 — 미리듣기 버튼(48pt) 기준. 부가설명이 있든 없든 같게 둬야
    /// 목록이 들쭉날쭉해지지 않는다.
    static var contentHeight: CGFloat { 48 }

    /// 지금 이 행에 손가락이 닿아 있는가(눌림 축소 표시용).
    @State private var isRowPressed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(name)
                        .font(theme.typography.titleMedium)
                        .fontWeight(.semibold)
                        .foregroundStyle(theme.palette.onSurface)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(theme.typography.bodyMedium)
                            .foregroundStyle(theme.palette.onSurfaceVariant)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if let onOpenActions {
                    Button(action: onOpenActions) {
                        // ⚠ `ellipsis` 는 점이 **가로**(…)다. 안드로이드는 `MoreVert`(⋮) 라 방향이 반대였다.
                        Image(systemName: "ellipsis.vertical")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(theme.palette.onSurfaceVariant)
                            .frame(width: Self.contentHeight, height: Self.contentHeight)
                            // ⚠ 없으면 글리프만 눌린다 — `frame`/`padding` 이 넓힌 자리는 투명해 히트테스트를 건너뛴다.
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!enabled)
                    // 잠긴 행은 행 전체가 아니라 **버튼만** 흐리다 — 안드로이드 `IconButton(enabled = false)` 의 0.38 과 같다(2026-11-22).
                    .opacity(enabled ? 1 : 0.38)
                    .accessibilityLabel("더보기")
                } else if let download {
                    // 아직 폰에 없는 기본 목소리 — 받기 버튼, 받는 동안은 그 자리에 0~100% 원(스펙 voice-and-message 「필요할 때 받는다」).
                    // 미리듣기는 앱에 들어 있어 받지 않아도 들린다 — 듣기 버튼은 그대로 둔다.
                    VoiceDownloadControl(state: download, enabled: enabled, size: Self.contentHeight, onDownload: onDownload)
                } else {
                    // ⋮ 가 없는 행도 같은 폭을 비워 둔다 — 안 그러면 '듣기' 가 행마다
                    // 좌우로 어긋나 목록이 들쭉날쭉해 보인다.
                    Color.clear.frame(width: Self.contentHeight, height: 1)
                }

                Button(action: onPreview) {
                    // ⚠ **스피커 아이콘이다**(안드로이드 `ic_voice_listen_24`).
                    // 목록 행의 이 버튼은 "이 목소리가 어떤지 들어본다" 는 뜻이라
                    // 재생(▶)보다 스피커가 맞다 — 정지는 실제로 정지다(다시 누르면 처음부터).
                    Image(systemName: isPlaying ? "stop.fill" : "speaker.wave.2.fill")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(theme.palette.primary)
                        .frame(width: Self.contentHeight, height: Self.contentHeight)
                        // ⚠ 없으면 글리프만 눌린다 — `frame`/`padding` 이 넓힌 자리는 투명해 히트테스트를 건너뛴다.
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!enabled)
                .opacity(enabled ? 1 : 0.38)
                .accessibilityLabel(isPlaying ? String(localized: "정지") : String(localized: "듣기"))
            }
            .frame(minHeight: Self.contentHeight)

            below()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        // ⚠ **행 전체가 눌린다**(진행 표시 줄·여백까지) — 안드로이드 `VoiceCatalogRow` 는 행 `Column` 전체에 `clickable` 을
        // 건다. 예전 iOS 는 이름 영역만 눌려, 오른쪽 빈 자리나 진행 줄을 누르면 아무 일이 없었다. ⋮·듣기는 자식 버튼이라
        // 제 탭을 먼저 가져간다.
        .contentShape(Rectangle())
        // 누름은 축소(0.98)로만 알린다 — 안드로이드 `VoiceCatalogRow` 의 `voiceRowPressScale` 과 같은 값. 누름 상태는
        // 알람 행(`AlarmRow`)처럼 길게 누르기의 `pressing:` 에서 받는다 — 탭 제스처를 하나 더 달면 빈 자리 탭이 죽는다.
        .pressScale(isRowPressed && enabled)
        .onTapGesture { performRowAction() }
        .onLongPressGesture(
            minimumDuration: 0.5,
            pressing: { pressing in isRowPressed = pressing },
            // 길게 눌렀다 떼도 행 동작이다 — 안드로이드 `clickable` 은 길게 누른 뒤 떼어도 같은 동작을 한다.
            perform: { performRowAction() }
        )
    }

    /// 관리할 게 있는 행(내 목소리)은 관리 시트, 나머지는 미리듣기.
    private func performRowAction() {
        guard enabled else { return }
        (onOpenActions ?? onPreview)()
    }
}

extension VoiceCatalogRow where Below == EmptyView {
    init(
        name: String,
        subtitle: String? = nil,
        isPlaying: Bool,
        enabled: Bool = true,
        onOpenActions: (() -> Void)? = nil,
        download: VoiceDownloadState? = nil,
        onDownload: @escaping () -> Void = {},
        onPreview: @escaping () -> Void
    ) {
        self.init(
            name: name,
            subtitle: subtitle,
            isPlaying: isPlaying,
            onPreview: onPreview,
            enabled: enabled,
            onOpenActions: onOpenActions,
            download: download,
            onDownload: onDownload,
            below: { EmptyView() }
        )
    }
}

/// 기본 목소리 행의 받기 상태(스펙 voice-and-message 「필요할 때 받는다」). 안드로이드 `VoiceDownloadState` 짝.
enum VoiceDownloadState: Equatable {
    /// 아직 폰에 없다 — 누르면 받는다.
    case notDownloaded
    /// 받는 중 — 0~100.
    case downloading(percent: Int)

    /// 다 받았거나 셀 것이 없거나 모르면 nil. 받는 중이면 퍼센트, 아니면 받기 버튼. 안드로이드 `systemVoiceDownloadState` 짝.
    static func of(progress: (done: Int, total: Int)?, downloading: Bool) -> VoiceDownloadState? {
        guard let progress, progress.total > 0, progress.done < progress.total else { return nil }
        return downloading ? .downloading(percent: ClipReadiness.percent(done: progress.done, total: progress.total)) : .notDownloaded
    }
}

/// 받기 버튼 / 받는 중 원. 눌림은 행이 아니라 이 버튼이 가져간다(행 전체 탭은 미리듣기다).
struct VoiceDownloadControl: View {
    @Environment(\.voiceAlarmTheme) private var theme
    let state: VoiceDownloadState
    let enabled: Bool
    let size: CGFloat
    var onDownload: () -> Void = {}

    var body: some View {
        switch state {
        case .notDownloaded:
            Button(action: onDownload) {
                Image(systemName: "arrow.down.circle")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(theme.palette.primary)
                    .frame(width: size, height: size)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!enabled)
            .opacity(enabled ? 1 : 0.38)
            .accessibilityLabel(String(localized: "voice.download.action", defaultValue: "받기"))
        case let .downloading(percent):
            ZStack {
                Circle()
                    .stroke(theme.palette.surfaceVariant, lineWidth: 3)
                Circle()
                    .trim(from: 0, to: CGFloat(min(max(percent, 0), 100)) / 100)
                    .stroke(theme.palette.primary, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text(verbatim: "\(percent)%")
                    .font(theme.typography.labelSmall)
                    .foregroundStyle(theme.palette.onSurfaceVariant)
                    .monospacedDigit()
            }
            .frame(width: 34, height: 34)
            .frame(width: size, height: size)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(String(localized: "voice.download.progress", defaultValue: "받는 중 \(Int(percent))%"))
        }
    }
}

/// 목소리 섹션 — **제목은 카드 밖**, 내용만 한 장의 카드.
///
/// 안드로이드 `VoiceCatalogSectionHeader` 미러. 섹션 하나가 한 장의 카드고 행 사이는
/// 구분선이다 — 행마다 카드를 두면 목록이 계단처럼 보인다.
///
/// ⚠ **접지 않는다**(2026-11-09 오너 — 접기 표시와 기능 삭제). 목소리는 계정당 하나 + 기본 넷이라 접어서 아낄 자리가 없고,
/// 접힌 채로 두면 쓸 수 있는 목소리가 가려진다. 안드로이드 짝 `VoiceCatalogSectionHeader`.
struct VoiceSectionCard<Content: View>: View {
    @Environment(\.voiceAlarmTheme) private var theme
    let title: String
    var trailing: AnyView?
    /// 머리 바로 아래 한 줄 — 이 탭에서 한 일의 안내(흐린 글자)나 실패(빨간 글자). 안드로이드는 '내 목소리' 머리와 목록 사이에
    /// `localMessage` 를 둔다(`ui/voices/VoiceProfileManagementPanel.kt`).
    var message: VoiceSectionMessage?
    /// 내용이 하나도 없으면 **카드(배경·테두리)를 그리지 않는다.** 헤더는 남긴다 —
    /// '내 목소리' 헤더의 '추가' 가 목소리 등록으로 가는 **유일한 진입점**이라
    /// 헤더까지 감추면 만들 길이 사라진다.
    var hasContent: Bool = true
    @ViewBuilder var content: () -> Content

    var body: some View {
        // 머리 → (안내 줄) → 카드 사이 12 — 안드로이드 목소리 탭은 머리·안내·목록을 한 `Column(spacedBy(12))` 에 둔다.
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 4) {
                // 16 SemiBold — 안드로이드 `VoiceCatalogSectionHeader`(titleMedium · SemiBold)와 같다. 예전 iOS 는 14 Bold 였다.
                Text(title)
                    .font(theme.typography.titleMedium)
                    .fontWeight(.semibold)
                    .foregroundStyle(theme.palette.onSurface)
                    .padding(.vertical, 4)
                    .accessibilityAddTraits(.isHeader)

                Spacer(minLength: 8)
                trailing
            }
            .frame(minHeight: 40)

            if let message {
                Text(message.text)
                    .font(theme.typography.bodySmall)
                    .foregroundStyle(message.isError ? theme.palette.error : theme.palette.onSurfaceVariant)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            if hasContent {
                // 카드 안 위아래 여백은 없다 — 행이 제 여백(10)을 갖는다(안드로이드 `VoiceCatalogGroup`).
                // 모서리 22 · 카드 테두리색 — 안드로이드 `VoiceCatalogGroup` 의 `WakerCardShape` · `wakerCardBorder()`.
                VStack(alignment: .leading, spacing: 0) {
                    content()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .wakerCardSurface(radius: theme.shapes.vocaCard, clipsContent: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// 목소리 섹션 머리 아래 한 줄(`VoiceSectionCard.message`). 안내는 흐린 글자, 실패는 빨간 글자다(2026-10-29 오너 — 실패는
/// 그 자리 빨간 글자).
struct VoiceSectionMessage: Equatable {
    let text: String
    let isError: Bool
}

/// 만드는 중·지우는 중인 내 목소리 행 — 이름 옆(행 끝)에 진행 알약만 둔다. 그동안은 미리듣기도 관리도 의미가 없어 ⋮·듣기를
/// 그리지 않는다. 안드로이드 `ui/voices/VoiceProfileRowComponents.kt` 의 `VoiceProfileRow`(만드는 중/지우는 중 갈래)와 같은
/// 모양이다 — 행 높이·여백은 보통 행(`VoiceCatalogRow`)과 같게 둔다.
struct VoiceProgressRow: View {
    @Environment(\.voiceAlarmTheme) private var theme

    let name: String
    let progressText: String

    var body: some View {
        HStack(spacing: 12) {
            Text(name)
                .font(theme.typography.titleMedium)
                .fontWeight(.semibold)
                .foregroundStyle(theme.palette.onSurface)
                .frame(maxWidth: .infinity, alignment: .leading)
            VoiceProgressPill(text: progressText)
        }
        .frame(minHeight: VoiceCatalogRow<EmptyView>.contentHeight)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .accessibilityElement(children: .combine)
    }
}

/// 진행 알약 — 작은 스피너 + 굵은 작은 글자, 옅은 primaryContainer 바탕(안드로이드 `VoiceProgressMessage` 와 같은 값).
struct VoiceProgressPill: View {
    @Environment(\.voiceAlarmTheme) private var theme

    let text: String

    var body: some View {
        HStack(spacing: 8) {
            ProgressView()
                .controlSize(.mini)
                .tint(theme.palette.onPrimaryContainer)
                .frame(width: 14, height: 14)
            Text(text)
                .font(theme.typography.bodySmall)
                .fontWeight(.semibold)
                .foregroundStyle(theme.palette.onPrimaryContainer)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(theme.palette.primaryContainer.opacity(0.58), in: Capsule())
    }
}

/// 사전렌더(알람 음성 준비) 진행 표시. 안드로이드 `VoiceProfileRowComponents.kt` 의 `VoiceProfileRow`.
///
/// ⚠ **실패도 '준비 중' 으로 그린다**(2026-11-09 오너) — 실패를 보이지 않고 목소리 탭이 스스로 다시 건다(`VoiceAutoRetry`).
///
/// ⚠ **iOS 에는 이게 아예 없었다.** 유료 클론을 등록하면 21개 클립이 서버에서 렌더되는
/// 동안 알람에 쓸 수 없는데, 화면에는 아무 표시도 없어 "만들었는데 안 쓰인다" 로 보였다.
struct VoicePrerenderStatusRow: View {
    @Environment(\.voiceAlarmTheme) private var theme

    let status: VoicePrerenderStatus
    /// 이 목소리의 클립을 **몇 개 중 몇 개 받았는가**. 생성이 끝난 뒤의 몫(50~100%)이다.
    var downloadProgress: (done: Int, total: Int)?

    /// 생성 0~50% + 다운로드 50~100% = **하나의 진행률**(`ClonePrerenderDrive.mergedPercent`).
    ///
    /// ⚠ **생성만 세지 말 것**(2026-09-21 정정). 예전에는 `generated/total` 을 그대로 100%
    /// 로 썼고 `done` 이 되면 행이 통째로 사라졌다 — 실제로는 그때부터 **받는 중**인데
    /// 화면에는 아무 표시가 없었다. 안드로이드는 처음부터 둘을 이어 붙인다.
    private var percent: Int {
        ClonePrerenderDrive.mergedPercent(
            generated: status.generated,
            generationTotal: status.total,
            downloaded: downloadProgress?.done ?? 0,
            downloadTotal: downloadProgress?.total ?? 0,
            phase: status.status == "done" ? .downloading : .generating
        )
    }

    /// 아직 말할 것이 있는가 — 생성 중이거나, 생성은 끝났는데 덜 받았을 때.
    private var isPreparing: Bool {
        if status.status == "failed" { return true }
        if status.status == "done" {
            guard let progress = downloadProgress else { return false }
            return progress.done < progress.total
        }
        return status.status == "pending" && status.total > 0
    }

    var body: some View {
        switch status.status {
        case _ where isPreparing:
            HStack(spacing: 8) {
                ProgressView(value: Double(percent), total: 100)
                    .progressViewStyle(.linear)
                    .tint(theme.palette.primary)
                    .frame(maxWidth: 120)
                Text("알람 음성 준비 중 \(percent)%")
                    .font(theme.typography.bodySmall)
                    .foregroundStyle(theme.palette.onSurfaceVariant)
                Spacer(minLength: 0)
            }
        default:
            // 다 받았거나("done" + 빠진 클립 없음), 큐 행이 없거나("none"), **아직 전체 개수를
            // 모르는 pending** 은 아무것도 그리지 않는다.
            // ⚠ 모르는 값을 catch-all 로 받아 진행률을 그리면 "준비 중 0%" 가 영영 남는다 —
            // 서버는 큐 행이 없을 때 `none` 을 돌려주는데 폴링은 그걸 pending 으로 치지
            // 않아 곧바로 멈추기 때문이다(안드로이드 Codex #673 P2 와 같은 함정).
            EmptyView()
        }
    }
}

/// **실패를 보이지 않고 다시 건다**(2026-11-09 오너: "생성에 실패했어요를 하지 말고 실패했으면 그냥 생성되고 재시도해야지").
/// 사전렌더가 `failed`(서버 cron 이 5번 시도하고 멈춤)면 목소리 탭이 재시도 라우트를 **스스로** 부른다 — 한 목소리에
/// **앱 실행당 한 번**. 안드로이드 짝 `VoiceAutoRetry`(`ui/voices/VoiceProfileRowComponents.kt`). 말투 분석 재시도는
/// 2026-12-06 에 분석과 함께 없앴다.
@MainActor
enum VoiceAutoRetry {
    private static var prerender: Set<String> = []

    /// 이번 실행에서 이 목소리의 사전렌더를 처음 다시 거는가(그렇다면 표시를 남긴다).
    static func claimPrerender(_ voiceID: String) -> Bool { prerender.insert(voiceID).inserted }
}
