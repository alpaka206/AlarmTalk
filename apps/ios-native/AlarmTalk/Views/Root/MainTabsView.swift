import SwiftUI
import UserNotifications

/// 인증된 상태에서 보여주는 본 메인 화면. 3개 탭 라우팅 + 보조 화면 호스트.
///
/// ContentView 의 `mainApp` 을 그대로 옮겨 router 책임에 집중시켰다.
/// 설정/보조/편집 화면을 같은 `NavigationStack`의 push 화면으로 관리한다.
struct MainTabsView: View {
    @Environment(\.voiceAlarmTheme) private var theme
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var store: LocalAlarmStore
    /// 아래 다섯은 본문에서 그리지 않고 **동작(갱신·관문·안내)에서만** 부른다 — 관측하지 않는다(`AppActionObjects`).
    /// 예전에는 선다운로드의 배치마다, 이용권·목소리 갱신마다 탭 껍데기 전체가 다시 그려졌다.
    /// ⚠ 본문에서 이 값을 읽게 되면 그 객체는 `@EnvironmentObject` 로 되돌릴 것 — 여기서 읽으면 바뀌어도 다시 그려지지 않는다.
    @Environment(\.appActionObjects) private var actionObjects
    private var objects: AppActionObjects { AppActionObjects.require(actionObjects) }
    private var alarmKit: AlarmKitViewModel { objects.alarmKit }
    private var voiceStudio: VoiceStudioViewModel { objects.voiceStudio }
    private var billing: BillingViewModel { objects.billing }
    private var stockClipPrefetcher: StockClipPrefetcher { objects.stockClipPrefetcher }
    private var subscriptions: SubscriptionManager { objects.subscriptions }

    /// 기본 목소리를 다 받기 전에 알람 설정을 열려고 했다 — 그 이유를 말하는 알럿.
    @State private var voicesNotReadyProgress: (done: Int, total: Int)?
    @State private var voicesNotReadyAlert = false

    @State private var selectedTab: NativeTab = UIPreviewSeed.initialTab ?? .alarms

    /// `editorTarget` 이 nil 이 아니면 알람 편집 시트가 뜬다.
    @State private var editorTarget: AlarmEditorTarget?

    /// 설정 시트 표시 여부.
    @State private var settingsPresented = false

    /// 보조 화면 표시 — 이용권.
    @State private var billingPresented = false

    /// ＋FAB 가 알람 목록에 '만들기' 를 요청하는 신호. 값이 바뀌면 목록이
    /// `openCreateAlarm()`(권한 확인)을 탄다.
    @State private var alarmCreateRequest: UUID?

    /// 목소리 탭의 '이 목소리로 새 알람 만들기' 가 고른 목소리 — 다음 새 알람 편집기에 한 번 싣는다.
    @State private var pendingPreferredVoiceID: String?

    /// 알람 탭이 다중 선택 모드인가(＋FAB 를 숨긴다).
    @State private var alarmSelectionActive = false

    /// 알람 설정 화면(새로 만들기·고치기)을 연다 — **그 알람이 쓸 기본 목소리를 다 받았을 때만.**
    ///
    /// 2026-09-17 에는 기본 목소리 넷 전부를 다 받아야 열었다. 2026-10-26(v1.3 W05)부터는 그 알람의 목소리 하나만 본다 —
    /// 새 알람은 편집기가 처음 고를 목소리, 기존 알람은 그 알람의 목소리다. 나머지는 뒤에서 계속 받는다. 막히면 그 목소리를
    /// 먼저 받게 적는다. 규칙은 `docs/spec/voice-and-message.md` 「알람마다 필요한 목소리만 본다」, 안드로이드 짝은
    /// `AlarmTalkApp.whenAlarmVoiceReady`.
    ///
    /// ⚠ **탭 하나에 한 번 센다**(`StockClipPrefetcher.voiceGate`). 세는 일은 메인 액터에서 캐시 디렉터리를
    /// 읽는다 — 예전에는 판정과 알럿 퍼센트를 따로 세어 막힐 때마다 두 번 읽었다. 막히면 센 값 그대로 알럿에 쓴다.
    private func openEditorIfVoiceReady(_ requested: AlarmEditorTarget) {
        var target = requested
        if target.editingAlarmID == nil, let preferred = pendingPreferredVoiceID {
            target.preferredVoiceID = preferred
        }
        pendingPreferredVoiceID = nil
        #if DEBUG
        if UIPreviewSeed.isEnabled { editorTarget = target; return }
        #endif
        let voiceID = gateVoiceID(for: target)
        let gate = StockClipPrefetcher.voiceGate(voiceID: voiceID)
        guard gate.ready else {
            voicesNotReadyProgress = gate.progress
            if let voiceID { stockClipPrefetcher.request(voiceID: voiceID) }
            // 막았으면 받기부터 깨운다 — 멈춰 있던 다운로드를 사용자가 따로 찾게 하지 않는다. 돌고 있는 회차가 그 목소리를 받기로
            // 했으면 다음 배치부터 순서를 다시 읽고, 받지 않기로 한 목소리면(필요할 때 받는다) `start` 가 넓혀 다시 시작한다.
            if stockClipPrefetcher.isRunning {
                stockClipPrefetcher.start(session: auth.session, ownedVoiceProfileIDs: voiceStudio.ownedVoiceProfileIDs)
            } else {
                restartDefaultVoiceDownload()
            }
            voicesNotReadyAlert = true
            return
        }
        editorTarget = target
    }

    /// 관문이 볼 목소리 — 기존 알람은 그 알람의 목소리, 새 알람은 **편집기가 처음 고를 목소리**다. 판정은 편집기와 같은 한 벌
    /// (`AlarmEditorSheet.resolveInitialVoiceID` — 고를 수 있는 목소리·정리 중 제외·무료면 기본 목소리만). 저장된 직전 선택을
    /// 그대로 믿으면, 못 쓰게 된 클론을 보고 통과시킨 뒤 편집기는 아직 받는 중인 기본 목소리로 연다(코덱스 #952).
    private func gateVoiceID(for target: AlarmEditorTarget) -> String? {
        // 목소리 탭의 '이 목소리로 새 알람 만들기' 가 넘긴 목소리가 있으면 그 새 알람은 그것으로 연다.
        if target.editingAlarmID == nil, let preferred = target.preferredVoiceID { return preferred }
        if let alarmID = target.editingAlarmID {
            return store.alarms.first(where: { $0.id == alarmID })?.voiceProfileId.nilIfBlank
        }
        let readyOwn = AlarmEditorSheet.readySelectableVoices(in: voiceStudio)
        let plan = PlanTier.bestKnown(
            serverSubscription: billing.subscription,
            storeTier: subscriptions.currentTier,
            user: auth.session?.user
        )
        // 지금 선택은 넘기지 않는다 — 새 알람의 편집기는 첫 상태를 읽을 때 선택을 비운 뒤 고른다(`loadInitialState` →
        // `loadVoicePromptState(from: nil)`). 다른 알람을 열었다 취소해 남은 선택을 넘기면 관문이 엉뚱한 목소리를 본다(코덱스 #952).
        return AlarmEditorSheet.resolveInitialVoiceID(
            selected: nil,
            readyOwn: readyOwn,
            lastUsedID: voiceStudio.lastUsedVoiceId,
            freeTier: auth.session != nil && !plan.isPaid
        )
    }

    private func restartDefaultVoiceDownload() {
        stockClipPrefetcher.cancel()
        stockClipPrefetcher.start(
            session: auth.session,
            ownedVoiceProfileIDs: voiceStudio.ownedVoiceProfileIDs
        )
    }

    private var voicesNotReadyMessage: String {
        if let progress = voicesNotReadyProgress, progress.total > 0 {
            let percent = ClipReadiness.percent(done: progress.done, total: progress.total)
            return String(localized: "이 알람에 쓸 목소리를 받고 있어요. 이 목소리부터 먼저 받아요. (\(percent)%)\n다른 기본 목소리도 이어서 받아요.")
        }
        return String(localized: "이 알람에 쓸 목소리를 받고 있어요.\n인터넷에 연결된 상태에서 잠시 기다려 주세요.")
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                // ⚠ **알람 탭은 스크롤을 스스로 소유한다.** 헤드라인(선택 모드에서는
                // [취소·삭제] 바)을 목록 **밖에 고정**해야 하기 때문이다. 예전처럼 전부
                // 한 `ScrollView` 에 넣으면, 목록을 내린 상태에서 길게 눌러 선택 모드에
                // 들어갔을 때 **삭제·취소 바가 화면 위로 밀려나 닿을 수 없다.**
                // 안드로이드도 헤더를 `LazyColumn` 밖 `Column` 에 둔다.
                if selectedTab == .alarms {
                    AlarmsListView(createRequest: alarmCreateRequest, openEditor: openEditorIfVoiceReady, openVoices: { selectedTab = .voices })
                        .onPreferenceChange(AlarmSelectionActiveKey.self) { alarmSelectionActive = $0 }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(theme.homeGradient)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            currentTabContent
                        }
                        .padding(.horizontal, 20)
                        // 위 24 · 아래 32 — 안드로이드 목소리·더보기 탭 목록의 여백과 같다(`AlarmListScreen` 의 `contentPadding`).
                        .padding(.top, 24)
                        .padding(.bottom, 32)
                    }
                    .background(theme.homeGradient)
                }

                BottomNavBar(
                    selected: $selectedTab,
                    onSelect: selectTab
                )
            }
            // ＋FAB — 알람 탭에서 **알람이 하나라도 있을 때만**. 비어 있을 때는 빈 상태
            // 카드의 '새 알람 만들기' 가 이미 그 일을 하고, 둘이 같이 뜨면 오른쪽 아래에서
            // 손가락이 뭘 노리는지 애매해진다(안드로이드 `AlarmTalkApp.kt:852-870`).
            .overlay(alignment: .bottomTrailing) {
                // 선택 모드에서는 숨긴다 — 삭제 바와 ＋가 함께 있으면 오른쪽 아래에서
                // 손가락이 뭘 노리는지 애매해진다(안드로이드 `!alarmSelectionActive`).
                // ⚠ **이 계정 것만 센다**(`AlarmsListView.visibleAlarms` 와 같은 목록). `store.alarms` 를 그대로 보면 다른
                //   계정의 알람만 남은 기기에서 목록은 빈 카드인데 ＋FAB 까지 함께 떠 같은 일을 하는 버튼이 둘이 된다.
                if selectedTab == .alarms && !store.alarms(visibleTo: auth.session?.user.id).isEmpty && !alarmSelectionActive {
                    Button {
                        // ⚠ **여기서 편집기를 직접 열지 말 것.** 예전에는 이 버튼이
                        // `editorTarget` 을 곧바로 세워, 알람 목록의 `openCreateAlarm()`
                        // 이 하는 알람 권한 확인·요청(굳은 거부면 설정으로 안내)을
                        // 건너뛰었다(2026-08-07 수정).
                        alarmCreateRequest = UUID()
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 24, weight: .medium))
                            .foregroundStyle(theme.palette.onPrimary)
                            .frame(width: FloatingChrome.fabSize, height: FloatingChrome.fabSize)
                            .background(theme.palette.primary, in: Circle())
                            .floatingChromeShadow()
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, FloatingChrome.fabTrailingInset)
                    // 하단바 위에 얹는다. 켜면 뜨는 안내(`RingInNoticeHost`)가 이 바로 위에 뜨므로 자리 값은 `FloatingChrome` 한 곳이다.
                    .padding(.bottom, FloatingChrome.bottomInset)
                    .accessibilityLabel(String(localized: "알람 만들기"))
                    .transition(.scale(scale: 0.85).combined(with: .opacity))
                }
            }
            .animation(.snappy(duration: 0.18), value: selectedTab)
            .task {
                // 알림 권한은 **로그인·약관 동의·목소리 받기가 다 끝난 뒤** 여기서 처음 묻는다
                // (2026-09-17 실기기: 로그인 직후 동의 화면보다 먼저 떴다). 이미 답했으면 no-op.
                // ⚠ **끝났다고 알린다** — 루트의 안내 판정(`RootView.overlayKey`)이 이 신호로 다시 돈다
                // (`SystemPermissionPrompts` 주석).
                // 결제 실패 안내(`billing_hold`)는 서버가 alert 로 보내므로 권한이 있어야 보인다.
                // 화면 확인 모드에서는 권한 팝업이 화면을 가린다(시뮬레이터엔 탭할 방법이 없다).
                await SystemPermissionPrompts.shared.track {
                    guard !UIPreviewSeed.isEnabled else { return }
                    let center = UNUserNotificationCenter.current()
                    guard await center.notificationSettings().authorizationStatus == .notDetermined else { return }
                    _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
                }
                SystemPermissionPrompts.shared.markNotificationRequestSettled()
            }
            .alert(String(localized: "목소리를 아직 받는 중이에요"), isPresented: $voicesNotReadyAlert) {
                // 받기는 막는 순간 이미 다시 걸었다 — 누를 버튼을 따로 두지 않는다.
                // 주행동 = 기본 액션(파란 채움) — 안드로이드 `AlarmTalkApp` 의 `emphasized = true` 짝(스펙 alarm-editor §4). `.cancel` 역할은 빼고 선언 순서로 자리를 맞춘다.
                Button(String(localized: "확인")) {}
                    .keyboardShortcut(.defaultAction)
            } message: {
                Text(voicesNotReadyMessage)
            }
            .task {
                // DEBUG 전용 — 편집기 화면 확인 진입점.
                if UIPreviewSeed.opensEditor, editorTarget == nil {
                    editorTarget = AlarmEditorTarget(id: UUID().uuidString, editingAlarmID: UIPreviewSeed.editorAlarmID)
                }
            }
            .background(theme.homeGradient)
            // ⚠ **상단 바를 두지 않는다.** 안드로이드에는 앱 전체에 TopAppBar 가 하나도
            // 없다(`AlarmListScreen.kt:174-176`). large title 을 켜면 '알람' 대제목과
            // 네비바 머티리얼이 그라데이션 위에 얹혀 배경이 두 겹으로 갈린다.
            .toolbar(.hidden, for: .navigationBar)
            // ⚠ **상단 프로필 드롭다운을 되살리지 말 것.** 여기 있던 항목(이용권·설정)은
            // **더보기 탭**으로 옮겼다. 안드로이드는
            // 이 메뉴를 더보기 탭으로 승격하면서 없앴다 — 같은 곳으로 가는 길이 둘이면
            // 어느 쪽이 정본인지 매번 헷갈린다.
            // ⚠ **화면급 이동은 `.sheet` 가 아니라 push 다.** 편집기·설정·이용권 같은
            // 화면이 iOS 만 아래에서 올라오는 시트였고, 안드로이드는
            // 다 NavHost 목적지(옆에서 밀려옴)다. 안드로이드는 그 push 전환을
            // `ui/app/AlarmTalkApp.kt` 의 `PushEnterTransition` 네 짝으로 **일부러 지정**해
            // 하위 화면 전부에 붙여 뒀다 — 의도한 차이가 아니라 iOS 가 틀린 것이었다
            // (2026-08-10 사용자 지적).
            //
            // 하단바·＋FAB 가 함께 사라지는 것도 안드로이드와 같다 — 그쪽은 `showAppChrome`
            // 이 `currentTab != null` 을 보므로 탭이 아닌 목적지에서는 크롬을 내린다.
            //
            // ⚠ 바텀시트로 남겨 둔 것들과 헷갈리지 말 것. 목소리 고르기·화면 테마·지역은
            // **안드로이드도 바텀시트**(`WakerSelectionSheet`)라 그대로 둔다.
            .navigationDestination(item: $editorTarget) { target in
                AlarmEditorSheet(
                    target: target,
                    onClose: { editorTarget = nil },
                    onJumpToVoices: {
                        editorTarget = nil
                        selectedTab = .voices
                    },
                    onRequestBilling: {
                        editorTarget = nil
                        presentBillingAfterTransition()
                    },
                    onSchedulingDidFinish: {
                        editorTarget = nil
                        selectedTab = .alarms
                    }
                )
            }
            .navigationDestination(isPresented: $settingsPresented) {
                SettingsView(
                    onClose: { settingsPresented = false }
                )
            }
            .navigationDestination(isPresented: $billingPresented) {
                BillingScreen()
            }
            // ⚠ **토큰을 id 로 쓰지 말 것 — 스스로를 취소한다.**
            // `GET /auth/me` 는 부를 때마다 **새 JWT** 를 발급하고
            // `refreshUser()` 가 그걸 세션에 갈아 끼운다. 전경 복귀마다 그게
            // 돌므로, 토큰을 id 로 두면 그 순간 이 task 가 접히고 진행 중이던
            // URLSession 요청이 `NSURLErrorCancelled` 로 끊긴다. 그 OS 문구의
            // 한국어가 "취소됨" 이라, 사용자는 취소한 적 없는 "취소됨" 을 본다
            // (2026-08-10 사용자 보고 → 원인 확인).
            // 다시 돌아야 하는 건 **계정이 바뀔 때**뿐이므로 user.id 로 건다.
            .task(id: auth.session?.user.id) {
                await refreshAll()
            }
            .task(id: selectedTab) {
                await refreshForSelectedTab(selectedTab)
            }
        }
        // 알람을 켜면 "N 후에 울려요" 를 하단 탭 위에 잠깐 띄운다(스펙 alarm-editor.md §7). 스택 **밖**에 단다 — 편집기에서
        // 저장하면 편집기가 닫히는 동안에도 보이고, 탭을 옮겨도 남는다(누르는 것은 막지 않는다 — `RingInNoticeHost`).
        .overlay(alignment: .bottom) { RingInNoticeHost() }
        // ⚠ **하단 탭이 가려진 동안에는 띄우지 않는다.** 편집기·설정·이용권 위에 남으면 어느 알람의 것인지 표시가 없어 지금 고치는
        //   알람의 시각처럼 읽힌다. 가려지면 떠 있던 것을 걷고, 다시 보이면 가려진 동안 켠 것을 그때의 행으로 띄운다(저장하면
        //   `onSchedulingDidFinish` 가 같은 턴에 편집기를 닫으니 그 안내는 편집기가 닫히며 뜬다). 안드로이드도 하단바가 있는
        //   화면(`showAppChrome`)에서만 띄운다.
        .onAppear { syncRingInNoticeHost() }
        .onChange(of: tabChromeHidden) { _, _ in syncRingInNoticeHost() }
        .onDisappear { RingInNoticePresenter.shared.reset() }
        // 백그라운드로 가면 떠 있던 것·기다리던 것을 버린다 — 3초가 다 가기 전에 잠그면 다음에 열 때 옛 남은 시간이 보인다.
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { RingInNoticePresenter.shared.reset() }
        }
    }

    /// 하단 탭이 가려져 있는가 — 편집기·설정·이용권은 push 화면이라 하단바·＋FAB 가 함께 사라진다.
    private var tabChromeHidden: Bool {
        editorTarget != nil || settingsPresented || billingPresented
    }

    /// 하단 탭이 보이는지를 "N 후에 울려요" 안내에 알린다(§7). 다시 보일 때는 가려진 동안 켠 알람을 **지금의 행**으로 다시
    /// 판정한다 — 그사이 꺼졌거나 지워졌으면 띄우지 않는다.
    private func syncRingInNoticeHost() {
        let presenter = RingInNoticePresenter.shared
        if tabChromeHidden {
            presenter.hostHidden()
        } else {
            presenter.hostShown(
                currentRecord: { store.record(id: $0) },
                alarmAuthorized: alarmKit.alarmAuthorized
            )
        }
    }

    /// 알람 탭을 **뺀** 나머지 탭 — 위 `body` 의 공용 `ScrollView` 안에 들어간다.
    /// 알람 탭은 헤더 고정 때문에 스크롤을 스스로 소유하므로 여기 없다.
    @ViewBuilder
    private var currentTabContent: some View {
        switch selectedTab {
        case .alarms:
            EmptyView()
        case .voices:
            // Phase 4-D1: 슬롯 가득 PlanGate 의 "결제 화면으로" 가 눌리면 BillingPanel
            // auxiliary 시트로 chain. PlanGate 시트가 자신을 닫는 dismiss animation 과
            // BillingPanel 시트의 present 가 겹치지 않도록 300ms 지연 후 띄운다.
            //
            // Settings sheet dismiss animation 과 BillingPanel present 가 겹치지
            // 않도록 직접 라우팅은 짧게 지연한다.
            VoicesPanelView(
                onRequestBilling: { presentBillingAfterTransition() },
                onCreateAlarmWithVoice: { voiceID in
                    // 알람 탭으로 옮긴 **뒤에** 만들기를 요청한다 — 목록은 요청 값이 바뀔 때만 반응하고(`onChange`), 같은
                    // 프레임에 바꾸면 새로 그려지는 목록이 그 변화를 못 본다. 만들기는 목록의 권한 확인을 그대로 탄다.
                    pendingPreferredVoiceID = voiceID
                    selectedTab = .alarms
                    Task { @MainActor in
                        try? await Task.sleep(nanoseconds: 150_000_000)
                        alarmCreateRequest = UUID()
                    }
                }
            )
        case .menu:
            MenuView(
                onOpenSettings: { settingsPresented = true },
                onOpenBilling: { billingPresented = true }
            )
        }
    }

    /// 이용권 화면을 **짧게 늦춰** 연다 — 앞 화면(편집기 팝·게이트 알럿)이 닫히는 애니메이션과 겹치지 않게.
    private func presentBillingAfterTransition() {
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 300_000_000)
            billingPresented = true
        }
    }

    private func selectTab(_ tab: NativeTab) {
        guard selectedTab != tab else { return }
        selectedTab = tab
    }

    /// 계정이 정해졌을 때 한 번(콜드 스타트·로그인·계정 전환).
    ///
    /// (알람을 서버로 올리는 동기화는 2026-10-29 에 없앴다 — 서버 알람 사본을 지웠다.)
    private func refreshAll() async {
        await voiceStudio.refreshOnEntry(session: auth.session)
        await billing.refreshOnEntry(session: auth.session)
        alarmKit.refreshAuthorizationState()
    }

    private func refreshForSelectedTab(_ tab: NativeTab) async {
        // 세션이 없으면 조용히 빠진다(각 refresh 는 session nil 이면 자체 no-op).
        guard auth.session != nil else { return }

        switch tab {
        // ⚠ **목소리·더보기 탭은 탭 스로틀 표를 쓰지 않는다**(2026-09-29, 스펙 plan-gates §4).
        //   건너뛸지는 뷰모델의 신선도 창(`refreshOnEntry`)이 가른다 — 그 창은 **끝까지 성공한**
        //   갱신만 연다. 탭 표는 갱신 **전에** 적혀서, 여기 쓰면 실패한 뒤 60초 동안 이 탭에
        //   다시 들어와도 재시도가 막힌다(목소리 패널의 중복 `.task` 가 있을 때는 그게 대신
        //   다시 받았지만 이제 없다).
        case .menu:
            await billing.refreshOnEntry(session: auth.session)
        case .voices:
            // ⚠ **목소리 탭의 이용권 갱신은 빼지 말 것**(2026-08-24 실기기, 스펙 plan-gates §4).
            //   목소리 탭이 앱 시작의 캐시 스냅샷에만 기대면, 다른 기기에서 플랜이 바뀐
            //   사용자가 '추가' 를 눌렀는데 이용권 안내 모달이 뜬다. 목소리 패널이 같은
            //   갱신을 한 번 더 부르던 것은 걷어냈다 — 이 자리가 그 진입의 한 번이다.
            await voiceStudio.refreshOnEntry(session: auth.session)
            await billing.refreshOnEntry(session: auth.session)
        case .alarms:
            // 권한 상태 새로고침은 로컬-only 라 저렴하다.
            alarmKit.refreshAuthorizationState()
            // 알람 홈의 머리 카드가 이용권을 쓴다 — 안드로이드 알람 탭 진입의 `refreshBilling` 짝. 건너뛸지는 신선도 창이
            // 가른다(목소리·더보기 탭과 같다). 예전에는 여기서 알람을 서버로 올렸다 — 그 사본을 2026-10-29 에 지웠다.
            await billing.refreshOnEntry(session: auth.session)
        }
    }
}

#if DEBUG
#Preview("MainTabsView (light)") {
    MainTabsView()
        .voiceAlarmPreviewEnvironment()
}

#Preview("MainTabsView (dark)") {
    MainTabsView()
        .preferredColorScheme(.dark)
        .voiceAlarmPreviewEnvironment()
}
#endif
