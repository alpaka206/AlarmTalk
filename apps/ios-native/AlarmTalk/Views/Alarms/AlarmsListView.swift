import SwiftUI

/// 알람 탭 본화면. 권한 카드 → 로컬 알람 리스트 순으로 쌓는다.
///
/// ContentView 의 `alarmsScreen` / `localAlarmSection` 합본.
/// 알람 추가 버튼/리스트 항목 액션은 부모(MainTabsView)가 넘긴 콜백을 호출한다.
struct AlarmsListView: View {
    @Environment(\.voiceAlarmTheme) private var theme
    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var store: LocalAlarmStore
    @EnvironmentObject private var alarmKit: AlarmKitViewModel
    @EnvironmentObject private var voiceStudio: VoiceStudioViewModel
    @EnvironmentObject private var holidayStore: HolidayStore
    @State private var actionMessage: String?
    /// 켜기·끄기·삭제가 실패했다는 안내 — 화면 **위쪽** 빨간 토스트로 띄우고 몇 초 뒤 스스로 걷는다(2026-11-22 두 앱 통일).
    /// 안드로이드는 같은 실패를 위쪽 안내 자리(`TopMessageHost` → `PrettySnackbar` 의 오류 색)에 띄운다. 예전 iOS 는 목록 맨 위
    /// 회색 한 줄(`actionMessage`)이라 실패가 안내처럼 읽혔다. 권한 안내는 실패가 아니라 그 줄에 남는다.
    @State private var failureToast: String?
    /// 알람 스위치는 손을 멈춘 뒤의 마지막 값만 적용한다 — 누르는 동안에는 화면만 바뀐다(`AlarmToggleCoalescer`).
    @ObservedObject private var toggles = AlarmToggleCoalescer.shared

    /// 다중 선택 삭제 — 길게 눌러 들어가고, 하나도 안 남으면 자동으로 빠져나온다.
    /// 안드로이드 `AlarmListScreen.kt:135-148`.
    @State private var selectedAlarmIDs: Set<String> = []

    /// ＋FAB 의 만들기 요청. 값이 바뀌면 `openCreateAlarm()` 을 탄다 —
    /// FAB 가 권한 확인을 건너뛰지 않게 하는 통로다.
    var createRequest: UUID?
    let openEditor: (AlarmEditorTarget) -> Void
    /// '내 목소리 녹음' 안내 카드를 눌렀다 — 목소리 탭으로 간다.
    var openVoices: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // 로컬 JSON 첫 로드 전의 빈 배열은 실제 빈 목록이 아니다. 안드로이드의
            // `alarmsLoaded` 와 같이 헤더·빈 상태를 모두 늦춰 거짓 화면 깜빡임을 막는다.
            if store.hasLoadedFromDisk {
                pinnedHeader

                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        // ⚠ **권한 배너를 두지 않는다**(2026-11-09 오너: 위 헤드라인이 "권한이 꺼져 있어 알람이 울리지 않아요." 라고
                        //   이미 말하는데 그 아래 "알람 권한이 없어 알람이 예약되지 않아요." 를 또 둘 필요가 없다). 고치는 길은 그
                        //   헤드라인이다 — 누르면 권한을 요청하거나 설정을 연다(`pinnedHeader`).
                        // 알람 권한 안내(만들기·켜기를 하려는데 권한이 없다)만 여기 남는다. 켜기·끄기·삭제의 **실패**는
                        // 위쪽 빨간 토스트다(`failureToast`).
                        if let displayedMessage {
                            Text(displayedMessage)
                                .font(.footnote)
                                .foregroundStyle(AlarmTalkTheme.textSecondary)
                                .padding(.horizontal, 4)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                                .onTapGesture { dismissDisplayedMessage() }
                                .accessibilityAddTraits(.isButton)
                                .accessibilityHint(String(localized: "탭하면 닫혀요"))
                        }
                        localAlarmSection
                        // 목록 **끝**의 배너 — 무료가 확인된 계정에만 그려진다(`BannerAdGate`, 스펙 ad-rewards §2-1). 고르는 중에는
                        // 그리지 않는다(안드로이드 `AlarmListScreen` 과 같다).
                        // '내 목소리 녹음' 안내 — 알람 행 뒤, 배너 앞. 고르는 중에는 그리지 않는다(배너와 같은 이유).
                        if !selectionMode {
                            VoicePreviewEntryCard(hasAnyAlarm: !visibleAlarms.isEmpty, onOpen: openVoices)
                        }
                        if !selectionMode {
                            ListEndBannerAd()
                        }
                    }
                    .padding(.horizontal, 20)
                    // 오른쪽 아래 ＋FAB 가 마지막 알람 행을 가리지 않게 아래를 더 비운다 — 안드로이드 알람 탭의 목록 아래 여백
                    // 96 과 같다(`AlarmListScreen` 의 `contentPadding`).
                    .padding(.bottom, 96)
                }
            }
        }
        // 위쪽 안내 자리는 로그인 화면과 같은 토스트다(`AuthToast.swift`) — 누르는 것을 막지 않고 몇 초 뒤 걷힌다.
        .authToast(message: failureToast, isError: true, onExpire: { failureToast = nil })
        .onChange(of: store.alarms.count) { _, _ in pruneSelection() }
        .onChange(of: createRequest) { _, new in
            guard new != nil else { return }
            Task { await openCreateAlarm() }
        }
        .preference(key: AlarmSelectionActiveKey.self, value: selectionMode)
    }

    /// 인라인 액션 메시지(alarmKit 유래). 알람을 서버로 올리지 않으므로(2026-10-29) 동기화 문구는 없다.
    private var displayedMessage: String? {
        actionMessage
    }

    /// 표시 중인 메시지를 닫는다.
    private func dismissDisplayedMessage() {
        actionMessage = nil
    }

    /// 목록 **밖에 고정**되는 헤더. 스크롤해도 '다음 알람까지' 가 남고, 무엇보다 목록을
    /// 내린 상태에서 선택 모드에 들어가도 [취소·삭제]에 닿을 수 있다.
    ///
    /// ⚠ **다시 `ScrollView` 안으로 넣지 말 것.** 넣으면 길게 눌러 선택 모드에 들어간
    /// 순간 삭제 바가 화면 위에 있어 스크롤을 되올려야 취소할 수 있다.
    ///
    /// 최소 높이를 두는 이유: 헤드라인과 선택 바의 높이가 달라, 고정하지 않으면 선택
    /// 모드에 드나들 때마다 목록 전체가 위아래로 튄다(안드로이드도 `heightIn(min = 48.dp)`).
    @ViewBuilder
    private var pinnedHeader: some View {
        Group {
            // 안드로이드 첫 탭과 같은 모양 — '알람' 라벨 대신 **상태 문구를 헤드라인으로**
            // 승격한다(제목 = 결론). 절대 시각은 바로 아래 카드에 이미 있다.
            // 선택 모드에선 **같은 자리를** [취소·삭제] 바가 대신한다. 상단 바를 새로
            // 다는 대신 헤드라인을 바꿔 끼운다 — 이 앱엔 상단 바가 하나도 없다.
            if selectionMode {
                AlarmSelectionBar(
                    count: selectedAlarmIDs.count,
                    onCancel: { selectedAlarmIDs = [] },
                    onDelete: {
                        let targets = visibleAlarms.filter { selectedAlarmIDs.contains($0.id) }
                        selectedAlarmIDs = []
                        Task { for alarm in targets { await deleteAlarm(alarm) } }
                    }
                )
            } else {
                // 만들기 액션은 **＋FAB 하나**다(MainTabsView). 헤드라인 옆에 버튼을 또 두면
                // 같은 일을 하는 진입점이 둘이 되고, 헤드라인('다음 알람까지 …')이 눌릴 자리를
                // 뺏겨 짧게 잘린다. 안드로이드도 FAB 하나뿐이다.
                if !alarmKit.alarmAuthorized && nextAlarmForHeadline != nil {
                    // 권한이 없어 울리지 않는다는 헤드라인 — **누르면 고치러 간다**(지운 권한 배너가 하던 일). 거부가 굳었으면
                    // 설정으로, 아니면 권한 요청으로(`openCreateAlarm` 과 같은 갈래).
                    Button {
                        if alarmKit.permissionRecoveryNeeded {
                            openAppSettings()
                        } else {
                            Task { await alarmKit.requestAuthorization() }
                        }
                    } label: {
                        NextAlarmHeadline(
                            nextAlarm: nextAlarmForHeadline,
                            hasAnyAlarm: !visibleAlarms.isEmpty,
                            alarmPermissionMissing: true
                        )
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(Text(String(localized: "알람 권한을 허용하러 가요")))
                } else {
                    NextAlarmHeadline(
                        nextAlarm: nextAlarmForHeadline,
                        hasAnyAlarm: !visibleAlarms.isEmpty,
                        alarmPermissionMissing: !alarmKit.alarmAuthorized
                    )
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 24)
        .padding(.bottom, 16)
    }

    @ViewBuilder
    private var localAlarmSection: some View {
        if visibleAlarms.isEmpty {
            emptyAlarmCard
                // 첫 경험 단계 — 빈 알람 목록을 봤다(한 실행에 한 번만 적힌다).
                .onAppear { FirstRunSignals.record("home_empty_shown", userID: auth.session?.user.id) }
        } else {
            // 각 알람을 독립 카드로 그리고 16pt 간격으로 쌓는다(Android LazyColumn
            // spacedBy 16 + 카드형 AlarmRow 미러). 바깥을 한 장의 카드로 묶지 않는다.
            VStack(alignment: .leading, spacing: 16) {
                ForEach(sortedAlarms) { alarm in
                    AlarmRow(
                        alarm: displayed(alarm),
                        voiceName: voiceName(for: alarm),
                        // 권한이 없어 어느 알람도 울리지 않는다 — 켜짐·꺼짐과 상관없이 스위치를 회색으로(2026-11-09 오너).
                        switchMuted: !alarmKit.alarmAuthorized,
                        selectionMode: selectionMode,
                        selected: selectedAlarmIDs.contains(alarm.id),
                        onEnterSelection: { selectedAlarmIDs = [alarm.id] },
                        onToggleSelected: {
                            if selectedAlarmIDs.contains(alarm.id) {
                                selectedAlarmIDs.remove(alarm.id)
                            } else {
                                selectedAlarmIDs.insert(alarm.id)
                            }
                        },
                        onTap: { openEditor(.edit(alarm.id)) },
                        onToggleEnabled: { enabled in
                            let id = alarm.id
                            toggles.toggle(
                                id: id,
                                to: enabled,
                                current: { store.record(id: id)?.enabled },
                                // 적용할 때 행을 **다시 읽는다** — 누른 순간의 사본에는 그 사이 적힌 예약 핸들이 없다.
                                apply: { want in
                                    guard let fresh = store.record(id: id) else { return }
                                    await setAlarm(fresh, enabled: want)
                                },
                                // 연타를 다 합쳐 반영한 뒤(스펙 alarm-editor.md §7) — 켬으로 끝났으면 그 알람이 언제 우는지
                                // 화면 아래에 잠깐 띄우고, 꺼졌으면 떠 있던 **그 알람의** 안내를 거둔다. 켜기가 실패해 되돌아갔으면
                                // (권한·지난 날짜·예약 실패) 행이 꺼져 있어 띄우지 않는다. 판정은 반영된 뒤의 행으로 프레젠터가
                                // 한다(`listToggleSettled`).
                                settled: { enabled in
                                    RingInNoticePresenter.shared.listToggleSettled(
                                        alarmID: id,
                                        enabled: enabled,
                                        row: store.record(id: id),
                                        alarmAuthorized: alarmKit.alarmAuthorized
                                    )
                                }
                            )
                        },
                        onDelete: {
                            Task { await deleteAlarm(alarm) }
                        }
                    )
                }
            }
        }
    }
    private var selectionMode: Bool { !selectedAlarmIDs.isEmpty }

    /// 목록에서 사라진 알람(삭제·동기화)은 선택에서도 뺀다 — 안 그러면 '3개 선택' 인데
    /// 실제로는 2개만 지워진다. 안드로이드 `AlarmListScreen.kt:140-142`.
    private func pruneSelection() {
        guard selectionMode else { return }
        let present = Set(visibleAlarms.map(\.id))
        let pruned = selectedAlarmIDs.intersection(present)
        if pruned != selectedAlarmIDs { selectedAlarmIDs = pruned }
    }

    /// 알람 행 둘째 줄에 붙일 목소리 이름. 관계 라벨(엄마·할머니)은 쓰지 않는다 — 저장된
    /// 한국어 그대로라 en·ja 화면에 「엄마」가 섞였다. 안드로이드도 이름만 쓴다(`alarmRowVoiceName`).
    private func voiceName(for alarm: LocalAlarmRecord) -> String? {
        guard let id = alarm.voiceProfileId, !id.isEmpty else { return nil }
        // ⚠ **옛 모양으로 잠긴 알람에는 목소리 이름을 보여주지 않는다.** 2026-09-29 전의 무료
        // 강등은 재생 방식만 알람음으로 바꾸고 `voiceProfileId` 는 남겼으므로, 이 게이트가 없으면
        // 행에 목소리 이름이 그대로 보이는데 실제로는 알람음이 울린다.
        // 지금의 잠금은 행을 **기본 목소리 알람**으로 고쳐 쓰므로(`DefaultVoiceSubstitute.locked`)
        // 그 기본 목소리 이름이 보여야 한다 — 보관본(`preLockVoice`)이 있으면 막지 않는다.
        guard alarm.preLockPlayMode == nil || alarm.preLockVoice != nil else { return nil }
        return alarmRowVoiceName(voiceProfileID: id, profiles: voiceStudio.profiles)
    }

    /// 빈 상태 카드 — 안드로이드 `ui/home/HomeCards.kt:28-91`.
    ///
    /// 좌우 2단(제목+보조문 / ＋버튼)이고 **카드 전체가 눌린다**.
    /// ⚠ "아직 알람이 없어요." 같은 **상황 라벨은 두지 않는다**(HomeCards.kt:53-54 가 못
    /// 박은 규칙). 빈 화면인 걸 이미 보고 있는 사람에게 비었다고 말하는 대신, 다음에 할
    /// 일과 그걸 하면 뭐가 좋은지를 말한다.
    private var emptyAlarmCard: some View {
        Button {
            Task { await openCreateAlarm() }
        } label: {
            // 글 ↔ ＋ 12 — 안드로이드 `EmptyAlarmHeroCard` 의 ＋ 앞 여백(start 12)과 같다.
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(String(localized: "첫 알람 만들기"))
                        .font(.pretendard(.bold, size: 24))
                        .foregroundStyle(theme.palette.onSurface)
                    Text(String(localized: "듣고 싶은 목소리가 깨워줘요."))
                        .font(theme.typography.bodyMedium)
                        .foregroundStyle(theme.palette.onSurfaceVariant)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Image(systemName: "plus")
                    .font(.system(size: 22, weight: .medium))
                    .foregroundStyle(theme.palette.onPrimary)
                    .frame(width: 40, height: 40)
                    .background(theme.palette.primary, in: Capsule())
            }
            .padding(20)
            .frame(maxWidth: .infinity)
            .background(
                theme.palette.surface,
                in: RoundedRectangle(cornerRadius: theme.shapes.large, style: .continuous)
            )
            // ⚠ **테두리를 빼지 말 것**(2026-08-17 지적). 이 카드만 테두리가 없어서,
            // 다크에서 배경과 표면의 대비가 1.0:1 인 구간에 놓이면 **카드가 통째로
            // 사라져 보인다.** 알람 행과 같은 선이다.
            .overlay(
                RoundedRectangle(cornerRadius: theme.shapes.large, style: .continuous)
                    .stroke(theme.palette.cardBorder, lineWidth: 1)
            )
        }
        // 누르면 살짝 준다 — 안드로이드 `EmptyAlarmHeroCard` 의 `wakerPressScale`(0.97)과 같다.
        .buttonStyle(PressScaleButtonStyle(scale: 0.97))
        .accessibilityLabel(String(localized: "첫 알람 만들기"))
    }

    /// 행에 그릴 알람 — 스위치를 누른 뒤 아직 적용하지 않았으면 누른 값으로 그린다(`AlarmToggleCoalescer.shown`).
    private func displayed(_ alarm: LocalAlarmRecord) -> LocalAlarmRecord {
        guard let shown = toggles.shown[alarm.id], shown != alarm.enabled else { return alarm }
        var copy = alarm
        copy.enabled = shown
        return copy
    }

    /// 헤드라인이 셀 '다음 알람' — 켜져 있는 것 중 가장 먼저 울릴 것.
    private var nextAlarmForHeadline: LocalAlarmRecord? {
        visibleAlarms.filter(\.enabled).min { $0.nextFireDate < $1.nextFireDate }
    }

    /// ⚠ **화면은 `store.alarms` 를 직접 보지 않는다.** 이 계정 것만 거른 목록을 쓴다
    /// (안드로이드 `AlarmDao` 의 소유자 조건과 같다) — 로그아웃 뒤 다른 계정으로 들어오면
    /// 앞 계정 알람이 그대로 보이던 자리다(2026-08-19).
    private var visibleAlarms: [LocalAlarmRecord] {
        store.alarms(visibleTo: auth.session?.user.id)
    }

    private var sortedAlarms: [LocalAlarmRecord] {
        visibleAlarms.sorted { lhs, rhs in
            if lhs.hour != rhs.hour { return lhs.hour < rhs.hour }
            if lhs.minute != rhs.minute { return lhs.minute < rhs.minute }
            return lhs.createdAtMillis < rhs.createdAtMillis
        }
    }

    @MainActor
    private func openCreateAlarm() async {
        // 첫 경험 단계 — 알람이 하나도 없는 계정이 '새 알람' 을 눌렀다(권한·관문에 막혀도 누른 것은 누른 것이다).
        if visibleAlarms.isEmpty {
            FirstRunSignals.record("first_alarm_started", userID: auth.session?.user.id)
        }
        alarmKit.refreshAuthorizationState()
        if !alarmKit.alarmAuthorized {
            // 굳은 거부에서는 프롬프트가 뜨지 않는다 — 그냥 return 하면 버튼이 무반응이다.
            if alarmKit.permissionRecoveryNeeded {
                actionMessage = AlarmKitViewModel.alarmRecoveryMessage
                openAppSettings()
                return
            }
            await alarmKit.requestAuthorization()
            alarmKit.refreshAuthorizationState()
            guard alarmKit.alarmAuthorized else {
                actionMessage = String(localized: "알람 권한을 허용해야 알람을 만들 수 있어요. \(AlarmKitViewModel.alarmDeniedConsequence)")
                return
            }
        }
        openEditor(.create())
    }

    @MainActor
    private func setAlarm(_ alarm: LocalAlarmRecord, enabled: Bool) async {
        if enabled {
            // 권한이 먼저다. 켠 다음에 확인하면 schedule 실패 뒤에도 `enabled=true` 가
            // 남아 **켜진 척하는 행**이 된다 — `markFailed` 는 state 만 바꾸고 enabled 는
            // 건드리지 않는다. iOS 는 그 알람이 정말 울리지 않으므로 최악의 실패다.
            alarmKit.refreshAuthorizationState()
            if !alarmKit.alarmAuthorized {
                await alarmKit.requestAuthorization()
                alarmKit.refreshAuthorizationState()
                guard alarmKit.alarmAuthorized else {
                    actionMessage = alarmKit.permissionRecoveryNeeded
                        ? AlarmKitViewModel.alarmRecoveryMessage
                        : String(localized: "알람 권한을 허용해야 알람을 켤 수 있어요. \(AlarmKitViewModel.alarmDeniedConsequence)")
                    return
                }
            }
            // ⚠ 공휴일 판정은 편집기와 같은 술어로 한다 — 기본값은 한국 고정 공휴일뿐이라, 공휴일 나라가 다른 사람
            // (지역의 나라)의 '공휴일에는 끄기' 알람이 남의 나라 공휴일을 건너뛰고 서버로 받은 임시공휴일은 못 본다
            // (`docs/spec/alarm-lifecycle.md` 「공휴일 국가는 지역의 나라다」, 안드로이드 `AlarmRepository.setEnabled`).
            store.setEnabled(id: alarm.id, enabled: true, isHoliday: holidayStore.holidayPredicate())
            guard let updated = store.record(id: alarm.id) else { return }
            let scheduled = await alarmKit.schedule(record: updated, store: store)
            if !scheduled {
                // 사용자가 **방금 켜려다** 실패한 것이므로 켜기 전 상태로 되돌린다.
                // (이미 켜져 있던 알람의 권한이 나중에 회수된 경우와는 다르다 — 그쪽은
                // 자동으로 끄지 않는다. 권한을 되돌려도 꺼진 채라 더 위험하다.)
                store.setEnabled(id: updated.id, enabled: false)
                store.markFailed(id: updated.id)
                // 문장은 안드로이드 `msg_alarm_toggle_failed` 그대로다(끝에 마침표 없음) — 켜기·끄기가 같은 한 문장이다.
                failureToast = String(localized: "알람 상태 변경에 실패했어요")
                return
            }
            actionMessage = nil
        } else {
            let canceled = await alarmKit.cancelScheduledAlarm(record: alarm)
            guard canceled else {
                store.markFailed(id: alarm.id)
                failureToast = String(localized: "알람 상태 변경에 실패했어요")
                return
            }
            store.setEnabled(id: alarm.id, enabled: false)
            actionMessage = nil
        }
    }

    /// 알람 삭제 실행. 스와이프 삭제 버튼·선택 모드의 [삭제]·VoiceOver 의 '삭제' 동작에서 곧바로 호출된다
    /// (Android 즉시 삭제 미러 — 별도 확인 다이얼로그 없음, 스와이프 제스처가 안전장치).
    ///
    /// 의도적 누락: 휴지통이 없어 양 플랫폼 모두 실행취소/스낵바를 제공하지 않는다. AlarmKit 예약과 음원 캐시가
    /// 즉시·비가역 삭제된다. 서버에는 알람 사본이 없다(2026-10-29) — 지울 서버 행도 없다.
    @MainActor
    private func deleteAlarm(_ alarm: LocalAlarmRecord) async {
        let deleted = await alarmKit.cancel(record: alarm, store: store)
        guard deleted else {
            // 안드로이드 `msg_alarm_delete_failed` 그대로다(끝에 마침표 없음).
            failureToast = String(localized: "알람 삭제에 실패했어요")
            return
        }
        // 지운 알람의 "N 후에 울려요." 가 떠 있으면 거둔다 — 남기면 없는 알람의 남은 시간을 말한다(§7). 여러 개 삭제도 이 길이다.
        RingInNoticePresenter.shared.withdraw(alarmID: alarm.id)
    }
}

#if DEBUG
#Preview("AlarmsListView (light)") {
    NavigationStack {
        ScrollView {
            AlarmsListView(openEditor: { _ in })
                .padding()
        }
    }
    .voiceAlarmPreviewEnvironment()
}

#Preview("AlarmsListView (dark)") {
    NavigationStack {
        ScrollView {
            AlarmsListView(openEditor: { _ in })
                .padding()
        }
    }
    .preferredColorScheme(.dark)
    .voiceAlarmPreviewEnvironment()
}
#endif
