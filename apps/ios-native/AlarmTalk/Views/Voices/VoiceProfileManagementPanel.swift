import SwiftUI

/// AlarmTalk 의 목소리 프로필 관리 화면.
///
/// Android `VoiceProfileManagementPanel.kt` (1158 줄) 의 SwiftUI 포팅. 슬롯 상태,
/// 프로필 행, 편집/삭제 다이얼로그, 슬롯 부족 시 PlanGate 트리거, errorCode
/// 매핑까지 한 화면이 책임진다. 녹음/업로드 워크플로우는 형제 컴포넌트
/// `VoiceCloneUploadFlow` 가 맡고 본 화면은 라우팅만 한다.
struct VoiceProfileManagementPanel: View {
    @Environment(\.voiceAlarmTheme) private var theme
    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var voice: VoiceStudioViewModel
    @EnvironmentObject private var alarmStore: LocalAlarmStore
    @EnvironmentObject private var billing: BillingViewModel
    @EnvironmentObject private var subscriptions: SubscriptionManager
    /// 기본 목소리 행의 받기 버튼이 받기를 걸고, 받는 중인지 본다(앱 전역 인스턴스).
    @EnvironmentObject private var stockClipPrefetcher: StockClipPrefetcher

    @Binding var route: VoicesRoute

    /// **이번 달 등록 한도**를 다 썼다는 알럿. 이용권 안내와 **다른 모달**이다 — 이미 이용권이
    /// 있는 사람에게 이용권을 사라고 하면 안 된다.
    ///
    /// 여는 자리는 등록 창을 가진 부모다(`VoicesPanelView`): 서버가 등록·저장을 월 한도로 거절해
    /// 등록 창이 닫히면, 창이 **다 내려간 뒤에** 연다(스펙 voice-and-message §4-1 「월 등록 한도」
    /// ③). 그래서 화면 상태가 아니라 바인딩이다. `추가` 버튼의 같은 갈래는 버튼이 같은 조건에서
    /// 꺼져 있어 닿지 않는다 — 2026-10-11 전에는 이 알럿이 통째로 닿지 않는 자리였다.
    @Binding var monthlyLimitNoticeOpen: Bool

    /// Phase 4-D1: PlanGate "결제 화면으로" 를 눌렀을 때 호출되는 라우팅 콜백.
    /// 부모가 MainTabsView 의 `billingPresented = true` 으로 chain 한다.
    /// 시트 충돌을 피하기 위해 본 화면의 시트를 먼저 닫고, 다음 runloop 에서
    /// 부모가 BillingPanel 시트를 띄우는 패턴을 사용한다.
    var onRequestBilling: (() -> Void)? = nil
    /// '이 목소리로 새 알람 만들기' — 알람 탭으로 가 그 목소리를 고른 새 알람 편집기를 연다(전역 기본값은 바꾸지 않는다).
    var onCreateAlarmWithVoice: ((String) -> Void)? = nil

    /// 프로필 편집 다이얼로그 입력값.
    @State private var editTarget: VoiceProfile?
    @State private var editName: String = ""

    /// 삭제 확인 다이얼로그 입력값. force 토글 포함.
    @State private var deleteTarget: VoiceProfile?

    /// 슬롯 가득 시 노출하는 플랜 안내 시트.

    /// 내 목소리 행의 ⋮ 가 여는 관리 시트 대상.
    @State private var actionSheetTarget: VoiceProfile?

    /// 지우는 중인 내 목소리 — 그 행을 '삭제 중' 진행 행으로 그린다(안드로이드는 같은 자리에서 그 행의 `status` 를
    /// `deleting` 으로 바꿔 둔다 — `MainViewModelVoiceActions.deleteVoiceProfile`).
    @State private var deletingProfileID: String?
    /// 이름 수정을 보내는 중인 목소리 — 알럿은 '저장' 을 누르는 순간 닫히므로(시스템 알럿) 진행은 그 목소리 행이 보인다
    /// (스피너 + '저장 중', 지우는 중과 같은 진행 행). 그동안 그 행은 손대지 못한다.
    @State private var renamingProfileID: String?

    /// 사전렌더(알람 음성 준비) 상태 — 목소리 id → 상태. 5초 폴링으로 채운다.
    @State private var prerenderStatuses: [String: VoicePrerenderStatus] = [:]
    @State private var downloadProgress: [String: (done: Int, total: Int)] = [:]
    /// 기본 목소리마다 폰에 받았는가(목소리 탭 행의 받기 버튼·퍼센트) — 아래 `.task` 가 센다.
    @State private var systemVoiceProgress: [String: (done: Int, total: Int)] = [:]
    /// 이 계정이 받겠다고 한 기본 목소리(`StockClipPrefetcher.wantedVoiceIDs`).
    @State private var wantedSystemVoices: Set<String> = []

    /// 시스템(스톡) 목소리 = 무료에서도 쓰는 기본 목소리. 내 목소리와 분리해 노출.
    private var systemVoices: [VoiceProfile] {
        voice.profiles.filter { isSystemVoice($0) }
    }
    /// ⚠ **무료면 내 목소리를 목록에서 숨긴다**(2026-08-31, 안드로이드
    /// `VoiceProfileManagementPanel.ownVoices` 미러). 유료여야 쓸 수 있는데 그대로 보여
    /// 주면 미리듣기·이름 수정·**삭제**까지 눌린다 — 보관 유예 안에 다시 시작하면
    /// 돌아올 목소리를 사용자가 모르고 지운다. 대신 그 자리에 안내 한 줄을 둔다
    /// (`freeLockedNotice`) — 아무 말 없이 사라지면 이미 지워진 것으로 읽힌다.
    private var ownVoices: [VoiceProfile] {
        guard paidVoiceEntitledNow else { return [] }
        return voice.profiles.filter { !isSystemVoice($0) }
    }

    /// 목록에 그리는 내 목소리 — 교체 정리가 끝나지 않은 목소리(정리 중)는 **보이지 않는다**(2026-11-15 오너
    /// "목소리페이지에서도 안뜨게"). 안드로이드 `VoiceProfileManagementPanel` 의 `settlingVoiceProfileIds` 거르기와 같다.
    private var visibleOwnVoices: [VoiceProfile] {
        ownVoices.filter { !voice.isReplacementSettling($0.id) }
    }

    /// ⚠ **만료까지 보는 판정**(2026-08-31 리뷰, 안드로이드 `isPaidVoiceEntitledNow` 미러).
    /// `PlanTier.bestKnown` 은 구매 직후 깜빡임을 줄이려고 만료 시각을 보지 않는데,
    /// 오프라인이거나 갱신이 느리면 **만료된 스냅샷으로도** 유료로 읽혀 숨겨야 할 목소리가
    /// 미리듣기·이름 수정·삭제까지 가능한 채로 드러난다.
    ///
    /// ⚠ **단 StoreKit 이 살아 있다고 하면 서버 만료로 뒤집지 않는다**(2026-08-31 리뷰 2차).
    /// 「구독 수명주기 — **스토어가 권위다**」(docs/spec/billing-lifecycle.md). 갱신 직후
    /// 백엔드 동기화가 아직 안 왔을 뿐인데 옛 만료시각으로 거부하면, **지금 돈을 내고 있는
    /// 사용자가** 자기 목소리 목록을 통째로 잃는다 — 고치려던 것과 정반대 방향의 사고다.
    /// 서버 만료는 StoreKit 이 확인해 주지 못할 때만 본다.
    ///
    /// 만료 시각을 못 읽으면 **막지 않는다** — 과차단이 더 나쁘다(안드로이드와 같은 규칙).
    private var paidVoiceEntitledNow: Bool {
        // **유일 판정기**를 통과시킨다(`PaidVoiceGate.resolve`) — 안드로이드
        // `resolvePaidVoiceAccess` 와 같은 우선순위: 스토어 → 서버 구독(만료) → 모름.
        // 여기는 표시·생성 게이트라 **모르면 잠그지 않는다.**
        // 살아 있는 StoreKit 신호의 기한·`userPlan` 을 싣는 이유는 `liveSnapshot` 주석에 있다.
        // ⚠ **등록 제출(`VoiceCloneUploadFlow.hasPaidVoiceAccess`)도 같은 스냅샷으로 본다** —
        // 입구와 제출이 다른 판정기를 쓰면 녹음을 다 마치고 제출에서 막힌다.
        // '세션이 free 면 모름을 낙관하지 않는다' 는 **판정기 안으로 옮겼다**(2026-09-01 리뷰,
        // 안드로이드 `ui/util/PlatformAndLabelUtils.kt` 와 같은 규칙) — 같은 규칙을 화면마다
        // 손으로 쓰면 또 갈라진다.
        PaidVoiceGate.isEntitled(snapshot: PaidVoiceGate.liveSnapshot(billing: billing, subscriptions: subscriptions, auth: auth))
    }

    var body: some View {
        // ⚠ **페이지 대제목('목소리')을 두지 않는다.** 하단 탭 라벨이 이미 위치를 말해주고,
        // 첫 섹션 제목('내 목소리')이 곧바로 내용을 연다(안드로이드 `AlarmListScreen.kt:208`
        // 주석과 알람 탭의 무제목 규칙에 맞춤).
        //
        // ⚠ **'목소리 슬롯' 진행바 카드도 두지 않는다.** 안드로이드에 없는 컨트롤이다 —
        // 남은 개수는 '내 목소리' 섹션 헤더의 '생성 가능 n/m회'가 말하고, 슬롯이 가득 차면
        // 추가 버튼을 누를 때 안내 모달이 뜬다. 진행바는 상시로 자리만 차지했다.
        // 섹션 사이 12 — 안드로이드 목소리 탭은 머리·목록·다음 머리를 한 `Column(spacedBy(12))` 에 둔다.
        VStack(alignment: .leading, spacing: 12) {
            // 이 탭에서 한 일의 안내·실패 줄은 '내 목소리' 머리 바로 아래다(`ownProfilesSection` 의 `message` — 안드로이드
            // `localMessage` 와 같은 자리).

            // ⚠ **전용 '목소리 없음' 빈 화면을 두지 않는다.** 안드로이드는 기본 목소리
            // 섹션이 **항상** 나오므로 이 화면이 비는 일이 없다 — 빈 화면을 그리면
            // 무료 사용자에게 쓸 수 있는 기본 목소리 4개를 도로 가리게 된다.
            ownProfilesSection
            if !systemVoices.isEmpty {
                // 기본 제공 목소리는 맨 아래 — 내 목소리가 먼저다.
                systemVoicesSection
            }
            // 목록 끝의 배너 — 무료가 확인된 계정에만(`BannerAdGate`, 스펙 ad-rewards §2-1).
            ListEndBannerAd(slot: .voices)
        }
        // ⚠ **다른 화면이 남긴 문장을 이 탭에 띄우지 않는다**(2026-10-29 두 앱 비교). `statusMessage` 는 편집기도 쓴다 —
        //   직접 입력 알람을 저장하고 이 탭에 오면 "새 음성을 생성하고 로컬에 저장했어요." 가 맨 위에 남아 있었다. 안드로이드는
        //   동작마다 한 번 띄우고 사라진다.
        .onAppear {
            voice.statusMessage = nil
            voice.greetingPreviewNotice = nil
        }
        // ⚠ **자격을 잃으면 열려 있던 액션도 닫는다**(2026-09-01 리뷰). 목록에서 걷어내는
        // 것만으로는 부족하다 — 이미 떠 있는 액션시트·이름변경·**삭제 확인**은 그대로
        // 살아 있어, 유예 동안 숨겨야 할 목소리를 그 창에서 영구 삭제할 수 있다.
        .onChange(of: paidVoiceEntitledNow) { _, entitled in
            guard !entitled else { return }
            actionSheetTarget = nil
            editTarget = nil
            deleteTarget = nil
        }
        // ⚠ **진입 갱신은 여기가 아니라 목소리 탭 진입이다**(`MainTabsView.refreshForSelectedTab`
        // 의 `.voices` — 목소리 목록 + 이용권, 안드로이드 `NativeTab.Voices → preloadSocial()`).
        //
        // 예전에는 이 화면이 `.task` 두 개로 목소리 목록과 이용권을 **뜰 때마다** 또 받았다 —
        // 탭 진입이 막 받은 것을 곧바로 한 번 더 받은 것이다(2026-09-29 감사 M6). 주석은
        // "뷰모델의 스로틀에 맡긴다" 고 했지만 그런 스로틀은 없었다.
        //
        // ⚠ **탭 진입의 이용권 갱신은 빼지 말 것**(2026-08-24 실기기). 권한을 앱 시작의 캐시
        // 스냅샷(`restoreAccessSnapshot`)에만 기대면, 이 기기 밖에서 플랜이 바뀐(다른 기기
        // 결제) **유료 사용자가 '추가' 를 눌렀는데 이용권 안내 모달이 떴다.** 이용권 화면에 한 번 다녀와야 풀렸다 — 목소리를 만들려는 사람이 그 화면에
        // 들를 이유가 없으니 영영 막힌 것처럼 보인다. 규칙은 `docs/spec/plan-gates.md` §4.

        // 내 목소리 행의 ⋮ — 안드로이드와 같은 **바텀시트**(제목 = 목소리 이름, 취소 행 없음 — 바깥 탭·끌어내리기가 닫기다).
        // 안드로이드 `ui/voices/VoiceProfileRowComponents.kt` 의 `VoiceProfileMenuSheet`. 예전에는 시스템 액션시트였다.
        .bottomSheet(
            isPresented: Binding(presenting: $actionSheetTarget),
            onDismiss: { actionSheetTarget = nil }
        ) {
            SelectionSheet(
                title: actionSheetTarget?.name ?? "",
                items: rowMenuActions,
                selectedID: nil,
                onSelect: { action in runRowMenuAction(action) }
            ) { action in
                Text(action.title)
                    .font(theme.typography.bodyLarge)
                    .fontWeight(.semibold)
                    // 파괴적 항목은 색으로만 구분한다(안드로이드 `WakerSheetOptionRow` 의 `destructive`).
                    .foregroundStyle(action == .delete ? theme.palette.error : theme.palette.onSurface)
                    .lineLimit(1)
            }
        }
        // 사전렌더 진행 폴링 — 준비 중인 목소리가 하나라도 있는 동안만 돈다.
        .task(id: ownVoices.map(\.id).joined(separator: ",")) {
            await pollPrerenderStatuses()
        }
        // 받기 진행 — 덜 받은 목소리가 있거나 선다운로드가 도는 동안만 2초마다 센다. 다 받았으면 멈추고, 다시 셀 일이 생기면
        // 키가 바뀌어 다시 돈다: 받기가 시작·끝남(`isRunning`), 생성이 끝나 매니페스트가 바뀜(`stockClips`·생성 상태).
        // 예전에는 다 받은 뒤에도 화면이 열려 있는 내내 2초마다 디스크를 세고 같은 값을 다시 넣어 목록을 다시 그렸다.
        .task(id: downloadProgressTaskKey) {
            while !Task.isCancelled {
                var next: [String: (done: Int, total: Int)] = [:]
                for profile in ownVoices {
                    next[profile.id] = await StockClipPrefetcher.progressOffMain(voiceProfileID: profile.id)
                }
                guard !Task.isCancelled else { return }
                if !Self.sameProgress(downloadProgress, next) { downloadProgress = next }
                let allDownloaded = next.values.allSatisfy { $0.done >= $0.total }
                if next.isEmpty || (allDownloaded && !stockClipPrefetcher.isRunning) { return }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
        // 기본 목소리 받기 진행 — 받는 중이면 1초, 아니면 5초마다 센다(메인 밖, 캐시 디렉터리 한 번). 이 탭이 떠 있는 동안만 돈다.
        .task(id: auth.session?.user.id ?? "-") {
            while !Task.isCancelled {
                let next = await StockClipPrefetcher.defaultVoiceProgressByVoiceOffMain() ?? [:]
                guard !Task.isCancelled else { return }
                let wanted = StockClipPrefetcher.wantedVoiceIDs(userID: auth.session?.user.id)
                if !Self.sameProgress(systemVoiceProgress, next) { systemVoiceProgress = next }
                if wanted != wantedSystemVoices { wantedSystemVoices = wanted }
                let downloading = next.contains { wanted.contains($0.key) && $0.value.done < $0.value.total }
                try? await Task.sleep(nanoseconds: downloading ? 1_000_000_000 : 5_000_000_000)
            }
        }
        // 이름만 고친다.
        .alert(String(localized: "이름 수정"), isPresented: renameAlertBinding) {
            // 상한(`InputSanitizer.voiceNameMaxLength`)에서 입력을 막는다 — 알럿 본문이 그 상한을 말한다(시스템 알럿이라 칸 아래에
            // 경고를 띄울 수 없다). 예전에는 저장할 때 말없이 잘랐다(2026-10-29 두 앱 비교).
            TextField(String(localized: "목소리 이름"), text: Binding(
                get: { editName },
                set: { editName = InputSanitizer.boundedVoiceName($0, wasTooLong: false).value }
            ))
                .textInputAutocapitalization(.never)
            Button(String(localized: "닫기"), role: .cancel) { editTarget = nil }
            // ⚠ **빈 이름을 조용히 삼키지 말 것.** 예전에는 `editTarget = nil` 로
            // 알럿을 먼저 닫고 그다음 guard 로 return 했다 — 저장을 눌러도 알럿만
            // 닫히고 아무 일도 일어나지 않아, 사용자는 저장된 줄 안다.
            // 이제 빈 값이면 **버튼 자체가 비활성**이라 그 상태가 만들어지지 않는다.
            // 주행동 = 기본 액션(파란 채움) — 안드로이드 `ui/voices/VoiceProfileManagementComponents.kt` 의 `emphasized = true` 짝(스펙 alarm-editor §4).
            Button(String(localized: "저장")) {
                guard let profile = editTarget else { return }
                let newName = InputSanitizer.clampVoiceName(editName)
                editTarget = nil
                guard !newName.isEmpty, newName != profile.name else { return }
                Task {
                    renamingProfileID = profile.id
                    defer { renamingProfileID = nil }
                    await voice.renameProfile(profile, newName: newName, session: auth.session)
                }
            }
            .keyboardShortcut(.defaultAction)
            .disabled(
                InputSanitizer.sanitizeDisplayName(editName)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                    .isEmpty
            )
        } message: {
            // 첫 문장은 안드로이드 `voices_edit_name_desc` 와 같은 말이다. 둘째 문장은 시스템 알럿이라 칸 아래에 경고를 띄울 수
            // 없어서 남긴다(안드로이드는 칸 아래에 '꼭 입력해 주세요'·상한 경고를 띄운다).
            Text(String(localized: "알람 목록과 목소리 선택에서 보일 이름이에요. 이름은 비울 수 없고 \(InputSanitizer.voiceNameMaxLength)자까지 쓸 수 있어요."))
        }
        // ⚠ **확인형 모달은 시스템 `.alert` 다**(CLAUDE.md 「iOS 는 안드로이드를 원본으로
        // 삼는다」의 플랫폼 표준 갈래). 예전에는 커스텀 시트였고, 거기에 안드로이드에
        // 없는 '사용 중인 알람도 함께 정리' 토글이 붙어 있었다 — 끄면 사용 중인 목소리는
        // 삭제가 조용히 실패한다. 안드로이드는 선택지를 주지 않고 **항상 강등 삭제**다.
        .alert(
            monthlyExhausted ? String(localized: "정말 삭제할까요?") : String(localized: "목소리 삭제"),
            isPresented: Binding(presenting: $deleteTarget),
            presenting: deleteTarget
        ) { profile in
            Button(String(localized: "삭제"), role: .destructive) {
                let target = profile
                deleteTarget = nil
                // ⚠ **누르는 순간에도 자격을 다시 본다**(2026-09-01 리뷰). 알럿이 떠 있는
                // 사이 갱신이 무료로 바뀔 수 있는데, 이 삭제는 **되돌릴 수 없다** —
                // 무료 화면이 숨기려던 보관 중 목소리를 그 창에서 지워 버린다.
                guard paidVoiceEntitledNow else { return }
                Task {
                    deletingProfileID = target.id
                    defer { deletingProfileID = nil }
                    let didDelete = await voice.deleteProfile(
                        target,
                        session: auth.session,
                        // 안드로이드와 같이 **항상 강등 삭제**다. 선택지를 두면 끈 사람은
                        // 사용 중인 목소리를 영영 못 지운다.
                        force: true,
                        alarmStore: alarmStore,
                        audioCache: AudioCacheStore.shared
                    )
                    if didDelete {
                        await billing.refreshAll(session: auth.session, force: true)
                    }
                }
            }
            // 안드로이드와 같은 말: '목소리 삭제'(`ui/voices/VoiceProfileManagementComponents.kt`) 는 닫기, '정말 삭제할까요?'(`VoiceProfileManagementPanel`) 는 취소.
            Button(monthlyExhausted ? String(localized: "취소") : String(localized: "닫기"), role: .cancel) { deleteTarget = nil }
        } message: { profile in
            if monthlyExhausted {
                Text(String(localized: "이 목소리로 만든 알람은 기본 목소리로 바뀌고, 저장된 음성도 함께 지워져요. 되돌릴 수 없어요. 이번 달에는 새 목소리를 만들 수 없고, 다음 달부터 다시 만들 수 있어요."))
            } else {
                Text(String(localized: "'\(profile.name)' 목소리를 삭제할까요?\n이 목소리를 쓰는 알람은 기본 목소리로 바뀌어요. 저장된 음원 파일도 함께 삭제돼요."))
            }
        }
        // 화자 분리는 제품에서 사라졌다(VoicesPanelView 주석 참조) — 없는 기능을 근거로
        // 결제를 권하지 않는다.
        // 서버가 등록·저장을 월 등록 한도로 거절해 등록 창이 닫혔을 때 뜬다 — 이유를 말하는 것은
        // 이 알럿 하나이고 액션은 닫기 하나다(여는 자리는 `VoicesPanelView`). 제목·본문은 두 앱이
        // 같은 말을 쓰기로 한 문구다(스펙 voice-and-message §4-1 「월 등록 한도」 ③) — 한쪽만 고치지 말 것.
        .alert(String(localized: "이번 달 목소리는 다 만들었어요"), isPresented: $monthlyLimitNoticeOpen) {
            // 주행동 = 기본 액션(파란 채움) — 안드로이드 `VoiceProfileManagementPanel` 의 `emphasized = true` 짝(스펙 alarm-editor §4). `.cancel` 역할은 빼고 선언 순서로 자리를 맞춘다.
            Button(String(localized: "닫기")) {}
                .keyboardShortcut(.defaultAction)
        } message: {
            Text(String(localized: "목소리는 한 달에 1개 만들 수 있어요. 다음 달에 새로 만들 수 있고, 지금 목소리를 지워도 이번 달에는 다시 만들 수 없어요."))
        }
        // ⚠ **alert 제목에 마침표를 찍지 말 것**(Apple HIG). 제목은 짧은 구절이고,
        // 문장이 필요하면 `message` 로 내린다 — 다른 alert 들도 전부 그렇게 돼 있다.
        // ⚠ **코드 갈래('선물·초대 코드가 있어요')와 그 입력 시트(`RedeemCodeSheet`)를 되살리지 말 것**
        // (2026-10-14, App Store 지침 3.1.1 두 번째 반려 — 선물 코드 폐지). 2026-08-11 에 두 앱을 맞추려고
        // 넣었지만 코드를 쳐서 유료 기능을 여는 길 자체가 반려 사유였다 — 두 앱 모두에서 뺐다. 할인·무료
        // 이용은 스토어 오퍼 코드로 준다.
    }

    // MARK: - Slot status card

    /// 화면에 숫자를 띄울 쿼터. **유료 사용자에게만** 의미가 있다 —
    /// 무료에게 '생성 가능 0/1회'는 마치 이용권만 있으면 이미 다 쓴 것처럼 읽혀 거짓말이 된다.
    private var monthlyQuota: VoiceDraftQuotaResponse? {
        // 만료까지 보는 판정 — 목록만 숨기고 쿼터를 옛 판정으로 두면 숫자만 남는다.
        guard paidVoiceEntitledNow, let quota = voice.draftQuota, quota.registrationLimit > 0 else { return nil }
        return quota
    }

    /// ⚠ **정식 등록 쿼터로 판정한다.** 초안 쿼터의 `remaining` 은 제한 해제 후 호환용으로
    /// 0 고정이라, 그걸 쓰면 이번 달 등록이 남아 있어도 소진으로 읽힌다.
    private var monthlyExhausted: Bool {
        (monthlyQuota?.registrationRemaining ?? 1) <= 0
    }

    // MARK: - Own profiles list

    private var ownProfilesSection: some View {
        // ⚠ **'새로고침' 버튼은 두지 않는다.** 안드로이드에 없는 컨트롤이고, 화면 진입
        // `.task` 와 사전렌더 폴링이 이미 최신값을 가져온다 — 눌러야 최신이 되는 것처럼
        // 보이면 사용자가 그걸 매번 누르게 된다.
        // ⚠ 목소리가 없으면 **빈 카드를 그리지 않는다.** 예전에는 "아직 만든 목소리가
        // 없어요." 한 줄이 든 빈 상자가 항상 자리를 차지했다 — 바로 옆 '추가' 버튼이
        // 이미 무엇을 해야 하는지 말하고 있어서 같은 말을 두 번 하는 셈이었다.
        // (그 문구는 번역 카탈로그에도 없어 en/ja 기기에는 한국어로 떴다.)
        VoiceSectionCard(
            title: String(localized: "voice.section.own", defaultValue: "내 목소리"),
            trailing: AnyView(addVoiceHeaderTrailing),
            message: voiceTabMessage,
            hasContent: !visibleOwnVoices.isEmpty
        ) {
            ForEach(Array(visibleOwnVoices.enumerated()), id: \.element.id) { index, profile in
                if index > 0 {
                    AlarmSettingDivider(leadingInset: 16)
                }
                if let progressText = progressText(for: profile) {
                    // 만드는 중·지우는 중에는 손대지 못하게 한다 — 그 사이 이름을 바꾸거나 지우면 서버 상태와 어긋난 요청이
                    // 나간다. ⋮·듣기를 그리지 않고 진행 알약만 둔다(안드로이드 `VoiceProfileRow`).
                    VoiceProgressRow(name: profile.displayName, progressText: progressText)
                } else {
                    VoiceCatalogRow(
                        name: profile.displayName,
                        isPlaying: voice.previewingGreetingVoiceId == profile.id,
                        onPreview: {
                            Task { await voice.previewGreeting(voiceId: profile.id, session: auth.session) }
                        },
                        enabled: !voice.isBusy,
                        onOpenActions: { actionSheetTarget = profile },
                        below: {
                            if let status = prerenderStatuses[profile.id] {
                                VoicePrerenderStatusRow(
                                    status: status,
                                    // 생성이 끝난 뒤의 몫 — 받는 중에도 진행률이 이어진다.
                                    downloadProgress: downloadProgress[profile.id]
                                )
                            }
                        }
                    )
                }
            }
        }
    }

    /// '내 목소리' 머리 아래 한 줄 — 실패(이름 변경·삭제·다시 시도·미리듣기 재생)는 빨간 글자, 미리듣기 준비 안내는 흐린
    /// 글자다. 안드로이드는 같은 자리에 `localMessage` 를 둔다(`ui/voices/VoiceProfileManagementPanel.kt`).
    private var voiceTabMessage: VoiceSectionMessage? {
        if let error = voice.statusMessage.nilIfBlank {
            return VoiceSectionMessage(text: error, isError: true)
        }
        if let notice = voice.greetingPreviewNotice.nilIfBlank {
            return VoiceSectionMessage(text: notice, isError: false)
        }
        return nil
    }

    /// ⋮ 관리 시트의 항목 — '이 목소리로 새 알람 만들기'(있을 때만) · '이름 수정' · '삭제'.
    private var rowMenuActions: [VoiceRowMenuAction] {
        (onCreateAlarmWithVoice != nil ? [.createAlarm] : []) + [.rename, .delete]
    }

    private func runRowMenuAction(_ action: VoiceRowMenuAction) {
        guard let profile = actionSheetTarget else { return }
        actionSheetTarget = nil
        switch action {
        case .createAlarm:
            // ⚠ 예전의 '이 목소리 사용' 은 무엇을 바꾸는지 알 수 없었다(선택만 바꾸고 화면은 그대로 — 2026-10-26 v1.3 지시로
            //   지웠다). 이제 그 목소리를 고른 **새 알람**을 만든다. 기존 알람·전역 기본값은 건드리지 않는다.
            onCreateAlarmWithVoice?(profile.id)
        case .rename:
            editName = profile.name
            // 다음 런루프에 알럿을 띄운다 — 시트가 내려가는 프레임에 겹치면 둘 다 안 뜨는 상태로 끝난다.
            DispatchQueue.main.async { editTarget = profile }
        case .delete:
            DispatchQueue.main.async { deleteTarget = profile }
        }
    }

    /// 섹션 헤더 오른쪽 — 남은 생성 횟수 + '추가'. 안드로이드 `VoiceProfileManagementPanel.kt:1266-1297`.
    private var addVoiceHeaderTrailing: some View {
        HStack(spacing: 10) {
            // ⚠ **무료는 '생성 가능 0/0회'다**(2026-11-15 오너 "생성 못하는 상태면 0/0회로 표시"). 만들 몫이 없다는
            // 사실 그대로다 — '0/1회'는 이용권만 있으면 이미 다 쓴 것처럼 읽혀 거짓말이 되므로 쓰지 않는다. 버튼은
            // 끄지 않고 눌렀을 때 이용권 안내로 보낸다. 안드로이드 `VoiceProfileManagementPanel` 의 `quotaLabel` 과 같다.
            // (2026-12-06) 무료에는 횟수를 그리지 않는다 — 무료도 등록 창을 열어 미리듣기까지 할 수 있다(이용권은 저장이 묻는다).
            if paidVoiceEntitledNow, let quota = monthlyQuota, quota.registrationLimit > 0 {
                Text(String(localized: "생성 가능 \(max(quota.registrationRemaining, 0))/\(quota.registrationLimit)회"))
                    .font(theme.typography.bodySmall)
                    .foregroundStyle(theme.palette.onSurfaceVariant)
            }
            Button {
                // ⚠ **세 갈래를 구분한다**(안드로이드 `VoiceProfileManagementPanel.kt:1285-1291`).
                // 무료면 이용권 안내, 유료인데 이번 달을 다 썼으면 한도 안내.
                // 예전에는 둘 다 이용권 안내로 보내, 이용권이 있는 사람에게 이용권을
                // 사라고 말하고 있었다.
                // 안드로이드 `ui/voices/VoiceProfileManagementPanel.kt` 의 when 과 **같은 세 갈래**다:
                //   canOpenCreateForm → 폼 / !canCreateVoice → 이용권 안내 / else → 한도 안내
                // (2026-12-06) 무료도 등록 창을 연다 — 결제 전 무료 미리듣기. 이용권은 확정 화면의 저장이 묻는다.
                if paidVoiceEntitledNow && monthlyExhausted {
                    // ⚠ **이용권 안내를 띄우지 말 것.** 이미 유료인 사람에게 "이용권을
                    // 사세요" 라고 말하게 된다 — 한도를 다 쓴 것과 이용권이 없는 것은 다르다.
                    monthlyLimitNoticeOpen = true
                } else {
                    // ⚠ **슬롯이 찼다고 막지 않는다**(2026-08-12 확정).
                    // 이미 목소리가 있으면 등록을 끝까지 진행시키고, **마지막 확정 화면**
                    // (`VoicePreviewConfirmView`)의 저장이 곧 교체다(그 화면이 한 줄로 알린다).
                    // 예전에는 여기서 막아 그 화면에 도달할 수 없었고, 승격의
                    // `replace_existing` 갈래가 **죽은 코드**였다.
                    //
                    // 막는 기준은 **월 등록 한도 하나**다 — 그건 교체해도 풀리지 않으므로
                    // 녹음을 다 시킨 뒤 거절하지 않도록 입구에서 알린다.
                    //
                    // ⚠ **입구에서 권리 확인 모달을 띄우지 않는다**(2026-11-15 오너: "등록할때마다 확인받아야한다는건 없잖아").
                    // 권리 확인은 '등록' 을 누를 때 빠진 동의와 함께 시트 하나로, 계정마다 한 번만 받는다
                    // (`VoiceCloneUploadFlow.submit` → `VoiceConsentSheet`).
                    route = .clone
                }
            } label: {
                // ⚠ **여백은 라벨에 준다 — 바깥 `.frame` 은 캡슐을 못 키운다.**
                // `borderedProminent` 는 **라벨 크기**에 맞춰 색칠된 캡슐을 그리고,
                // 버튼 바깥에 건 `.frame(minHeight:)` 은 그 위에 **투명 여백**만 얹는다.
                // 그래서 예전에는 터치 타깃만 44 였고 **보이는 버튼은 31pt** 였다
                // (2026-08-11 스크린샷 픽셀로 실측 — 눈으로 작아 보인 게 맞았다).
                // 안드로이드 M3 `Button` 기본 높이 40dp 에 맞춘다.
                Text(String(localized: "추가"))
            }
            // 안드로이드 M3 `Button` + `wakerButtonColors()` 와 같은 알약 — 하늘색 바탕에 **남색 글자**(onPrimary), 높이 40, 좌우 24,
            // labelLarge. 잠기면 surfaceVariant/onSurfaceVariant(2026-11-22 — 그전에는 시스템 `.borderedProminent` 라 글자가 흰색이었다).
            .buttonStyle(WakerPillButtonStyle())
            // ⚠ `.controlSize(.small)` 을 쓰지 말 것 — 높이가 28pt 안팎으로 떨어져
            // **최소 터치 타깃(44pt)을 밑돈다.** 섹션 헤더에 있다고 작게 만들 이유가
            // 없다. 이 버튼이 목소리를 만드는 **유일한 진입점**이다.
            //
            // 44 는 스타일 안에서 건다(`WakerPillButtonStyle`) — 바깥 `.frame` 은 누르는 자리를 못 넓힌다. 예전에 그렇게 둔 채
            // 주석만 "44를 지킨다" 고 적혀 있었고 **실측은 31pt** 였다(2026-08-11, XCUITest `VoiceAddButtonUITests`).
            // ⚠ **이번 달을 다 썼으면 버튼을 끈다** — 안드로이드
            // (`ui/voices/VoiceProfileManagementPanel.kt` 의 `enabled = !voiceProfileBusy
            // && !monthlyExhausted`)와 같다. 흐려도 '왜' 가 읽히는 건 **바로 옆에
            // '생성 가능 0/1회'가 있기 때문**이고, 그 숫자는 유료일 때만 뜨는데
            // `monthlyExhausted` 도 유료일 때만 참이라 둘은 항상 같이 나타난다.
            //
            // (예전 주석은 "안드로이드는 켜 두고 눌렀을 때 이유를 말한다" 고 적어 두고
            // 켜 둔 채로 안내 모달을 띄웠는데, **안드로이드는 그런 적이 없다.** 없는 근거로
            // 갈라져 있었다 — 한 번 더 눌러야 이유를 듣는 만큼 iOS 쪽이 손해였다.)
            .disabled(voice.isBusy || monthlyExhausted)
        }
    }

    /// 진행 알약 글자 — 지우는 중이면 '삭제 중', 이름을 고치는 중이면 '저장 중', 만드는 중이면 '만드는 중', 아니면 nil(보통 행). ⚠ **실패는 보통 행이다** —
    /// '만들지 못했어요' 를 따로 그리지 않는다(안드로이드 `VoiceProfileRow` 도 `processing`·`deleting` 만 가른다).
    private func progressText(for profile: VoiceProfile) -> String? {
        if deletingProfileID == profile.id { return String(localized: "삭제 중") }
        if renamingProfileID == profile.id { return String(localized: "저장 중") }
        if normalizedStatus(profile.status) == "processing" { return String(localized: "만드는 중") }
        return nil
    }

    // MARK: - 기본(시스템) 목소리

    /// 기본 목소리 행의 받기 상태 — 받겠다고 했고 받기가 도는 중이면 퍼센트, 아니면 받기 버튼, 다 받았으면 nil.
    /// 진행은 헤더가 아니라 **행마다** 보인다(2026-12-31 — 필요할 때 받는다). 안드로이드 `systemVoiceDownloadState` 짝.
    private func systemVoiceDownload(_ voiceID: String) -> VoiceDownloadState? {
        VoiceDownloadState.of(
            progress: systemVoiceProgress[voiceID],
            downloading: wantedSystemVoices.contains(voiceID) && stockClipPrefetcher.isRunning
        )
    }

    private func downloadSystemVoice(_ voiceID: String) {
        stockClipPrefetcher.request(voiceID: voiceID)
        wantedSystemVoices.insert(voiceID)
        stockClipPrefetcher.start(session: auth.session, ownedVoiceProfileIDs: voice.ownedVoiceProfileIDs)
    }

    /// ⚠ **시트 뒤에 숨기지 말 것.** 안드로이드는 기본 목소리 4종을 목록에 그대로 펼친다.
    /// 예전 구조(값 + 셰브론 → 시트)에서는 **무료 사용자에게 정작 쓸 수 있는 기본 목소리
    /// 4개가 시트를 열기 전까진 보이지 않았다** — 안드로이드가 이 화면을 고친 이유가 그거다.
    ///
    /// '호칭' TextField 도 여기 두지 않는다(안드로이드에 없다). 호칭은 등록 플로우에서 받는다.
    @ViewBuilder
    private var systemVoicesSection: some View {
        VoiceSectionCard(title: String(localized: "voice.section.default", defaultValue: "기본 목소리")) {
            ForEach(Array(systemVoices.enumerated()), id: \.element.id) { index, profile in
                if index > 0 {
                    AlarmSettingDivider(leadingInset: 16)
                }
                // ⚠ **부가설명도 ⋮ 도 두지 않는다.** 섹션 이름이 이미 '기본 목소리' 라고
                // 말하고, 이 행에는 관리할 게 없다(안드로이드 `VoiceProfileManagementPanel.kt:1403`).
                // 행 전체가 미리듣기다.
                VoiceCatalogRow(
                    name: profile.displayName,
                    isPlaying: voice.previewingGreetingVoiceId == profile.id,
                    download: systemVoiceDownload(profile.id),
                    onDownload: { downloadSystemVoice(profile.id) },
                    onPreview: {
                        Task { await voice.previewGreeting(voiceId: profile.id, session: auth.session) }
                    }
                )
            }
        }
    }

    /// 사전렌더 상태 폴링. 안드로이드는 5초 간격으로 돈다(`VoiceProfileManagementPanel.kt:971-1028`).
    ///
    /// ⚠ **끝나면 멈춘다.** 준비 중(`pending`)인 목소리가 없으면 루프를 빠져나온다 —
    /// 안 그러면 목소리 탭을 열어 둔 내내 5초마다 네트워크를 친다.
    ///
    /// ⚠ **'못 물어봤다' 를 '준비 중이 아니다' 로 읽지 말 것**(2026-09-08 코덱스 지적).
    /// 조회가 실패한 회차를 그냥 건너뛰면 `anyPending` 이 false 로 남아 **루프를 통째로
    /// 빠져나온다.** 이 `.task(id:)` 는 목소리 id 목록으로만 걸려 있어(화면 상단),
    /// 화면을 다시 열거나 목록이 바뀌기 전까지 **재개되지 않는다** — 진행률도, 소유자
    /// 주도 `advance` 도 함께 멈춘다. 지하철에서 한 번 끊기는 것만으로 그렇게 된다.
    /// 그래서 **모르면 계속 묻는다.** 화면이 열려 있는 동안만 도는 루프라 비용은 같고,
    /// 안드로이드도 실패한 회차를 건너뛰고 5초 뒤 다시 묻는다
    /// (`ui/voices/VoiceProfileManagementPanel.kt`).
    /// ⚠ 실패를 `prerenderStatuses` 에 **꾸며 넣지는 않는다** — 화면에는 마지막으로
    /// 확인된 값이 남아야 한다. 루프만 살려 둔다.
    private func pollPrerenderStatuses() async {
        guard let token = auth.session?.token else { return }
        while !Task.isCancelled {
            var anyPending = false
            var askFailed = false
            for profile in ownVoices where !isSystemVoice(profile) {
                guard let status = try? await AlarmTalkAPI.shared.voicePrerenderStatus(id: profile.id, token: token)
                else {
                    askFailed = true
                    continue
                }
                let previous = prerenderStatuses[profile.id]?.status
                prerenderStatuses[profile.id] = status
                // ⚠ **생성이 끝난 순간 매니페스트를 다시 받는다**(2026-09-21). 새 클립은 그때
                //   생긴다 — 앱이 든 목록을 안 고치면 편집기 관문이 "아직 준비 안 됨" 으로
                //   판정해 방금 만든 목소리를 고를 수 없다(`hasCompleteBucket`).
                if previous == "pending", status.status == "done" {
                    _ = await voice.loadStockClips(session: auth.session, force: true)
                }
                // ⚠ **실패를 보이지 않고 다시 건다**(2026-11-09 오너, `VoiceAutoRetry`) — 이 목소리에 이번 실행 처음이면 재시도
                //   라우트를 부르고 계속 묻는다(서버 cron 이 다시 5번 시도한다). 이미 한 번 걸었으면 '준비 중' 으로 둔 채 멈춘다 —
                //   다음 실행이 또 건다. 안드로이드 짝 `VoiceProfileManagementPanel` 의 같은 루프.
                if status.status == "failed", VoiceAutoRetry.claimPrerender(profile.id),
                   (try? await AlarmTalkAPI.shared.retryVoicePrerender(id: profile.id, token: token)) == true {
                    var resumed = status
                    resumed.status = "pending"
                    prerenderStatuses[profile.id] = resumed
                    anyPending = true
                    continue
                }
                if status.status == "pending" {
                    anyPending = true
                    // 앱이 열려 있는 동안은 cron 을 기다리지 않고 우리가 앞당긴다
                    // (호출당 최대 2클립). 실패는 무시 — 다음 회차가 다시 시도한다.
                    _ = try? await AlarmTalkAPI.shared.advanceVoicePrerender(id: profile.id, token: token)
                }
            }
            guard anyPending || askFailed else { return }
            try? await Task.sleep(nanoseconds: 5_000_000_000)
        }
    }

    /// 받기 진행 루프(`downloadProgress`)를 다시 돌릴 때를 정하는 키 — 계정·목소리 목록·선다운로드가 도는가·매니페스트·생성 상태.
    private var downloadProgressTaskKey: String {
        let statuses = ownVoices.map { prerenderStatuses[$0.id]?.status ?? "-" }.joined(separator: ",")
        return [
            auth.session?.user.id ?? "-",
            ownVoices.map(\.id).joined(separator: ","),
            stockClipPrefetcher.isRunning ? "running" : "idle",
            String(voice.stockClips.count),
            statuses,
        ].joined(separator: "|")
    }

    /// 두 진행 표가 같은가 — 튜플은 `Equatable` 이 아니라 손으로 견준다. 같으면 넣지 않는다(목록을 다시 그리지 않게).
    static func sameProgress(
        _ lhs: [String: (done: Int, total: Int)],
        _ rhs: [String: (done: Int, total: Int)]
    ) -> Bool {
        guard lhs.count == rhs.count else { return false }
        return lhs.allSatisfy { key, value in
            guard let other = rhs[key] else { return false }
            return value.done == other.done && value.total == other.total
        }
    }

    /// `.alert` 는 `item:` 형태가 없어 Bool 바인딩으로 감싼다.
    private var renameAlertBinding: Binding<Bool> {
        Binding(presenting: $editTarget)
    }
}

/// 내 목소리 ⋮ 관리 시트의 항목(`VoiceProfileManagementPanel.rowMenuActions`).
enum VoiceRowMenuAction: String, Identifiable {
    case createAlarm
    case rename
    case delete

    var id: String { rawValue }

    var title: String {
        switch self {
        case .createAlarm: return String(localized: "이 목소리로 새 알람 만들기")
        case .rename: return String(localized: "이름 수정")
        case .delete: return String(localized: "삭제")
        }
    }
}
