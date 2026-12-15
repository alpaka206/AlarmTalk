import SwiftUI

/// 「문구」 선택 화면 — 안드로이드 `ui/editor/AlarmRandomPromptSettings.kt` 의
/// `RandomPromptSettingsPane`.
///
/// ⚠ **인라인 토글 + 드롭다운으로 되돌리지 말 것.** iOS 는 '랜덤 문구 사용' 스위치와
/// `.menu` 픽커로 대신하고 있었는데, 그 구조에는 **'직접 입력' 이 들어갈 자리가 없다**
/// (스위치를 꺼야 나오는 숨은 상태가 된다). 안드로이드는 직접 입력을 목록의 한 항목으로
/// 두어 여섯 갈래가 같은 층위에 있다.
///
/// 규칙 셋(CLAUDE.md 「알람 편집기 기본값」):
/// 1. **이미 등록한 정보는 다시 묻지 않는다.** 지역·운세 사주·직접 입력 문구는
///    값이 **없을 때만** 고르는 순간 입력창이 뜬다. 있으면 선택만 되고, 고치는 길은
///    아래 상세 카드의 '변경하기' 하나다.
/// 2. **모달은 자기만 닫는다.** 확인해도 이 목록을 닫지 않는다 — 예전 안드로이드는
///    확인이 곧 저장이라 도시 하나 바꾸려다 화면 밖으로 튕겼다.
/// 3. **최종 반영은 이 화면의 저장 버튼 한 곳.**
struct MessageSettingsPane: View {
    @Environment(\.voiceAlarmTheme) private var theme

    /// 현재 값(직접 입력이면 `manual`).
    let initialContext: String
    let initialManualText: String
    /// 이번 달 직접 입력 여유 — limit > 0 이면 보여 준다(무료 3·플러스 30, 2026-10-26 부터 무료도).
    var manualRemaining: Int?
    var manualLimit: Int?
    /// 무료가 기본분을 다 쓰고 남은 광고 보상 — 있으면 '(0/3)' 대신 보상 수를 말한다(안드로이드 `editorp_random_manual_ad_credits` 짝).
    var manualAdCredits: Int? = nil
    /// 이번 달 직접 입력 문구를 새로 만들 길이 있는가(`AdRewardGate.canChangeManualText`). 없으면 직접 입력 창이 칸 대신 그 사실을
    /// 말한다 — '변경하기' 를 회색으로 죽이지 않는다(2026-11-22 오너 "못하는 건 직접 입력 창에서, 밖에서 보여 주지 말고").
    var manualCreationAvailable: Bool = true
    /// 무료가 한도를 다 썼을 때 직접 입력 창에 붙이는 '이용권 보기'(2026-12-15 오너). 유료는 살 것이 없어 nil — 그때는 '확인' 하나다.
    /// 안드로이드 `RandomPromptSettingsPane` 의 `onOpenPlus` 짝.
    var onOpenPlus: (() -> Void)? = nil
    /// 저장된 날씨·운세 값(없으면 고르는 순간 입력창을 띄운다).
    let savedWeatherCountry: String
    let savedWeatherCity: String
    let savedFortuneGender: String
    let savedFortuneBirthDate: String
    let savedFortuneBirthTime: String

    /// 이 목소리로 **실제로 고를 수 있는** 문구 종류(`Self.options` 의 id 부분집합).
    ///
    /// 등록(클론) 목소리는 다섯 종류가 모두 사전렌더되므로 전부 들어온다. 기본(시스템)
    /// 목소리는 서버에 구워 둔 스톡 클립이 있는 카테고리만 들어온다 — 시딩 중이면 그
    /// 종류만 잠깐 빠져 보이고, 다 구워지면 앱 수정 없이 나타난다.
    ///
    /// ⚠ **여기서 '무료라서' 빼지 않는다.** 2026-09-02 전에는 무료·기본 목소리에 아예 다른
    /// 화면(`FreeBucketSettingsPane`)을 보여 주며 목록을 날씨·약으로 잘랐는데, 그건 등급
    /// 정책이 아니라 **클립이 없다**는 사정이었다. 등급으로 가르는 행은 없다 — 무료도 직접 입력을 월 한도·광고
    /// 보상으로 쓴다(`docs/spec/ad-rewards.md`). 잠긴 '직접 입력' 행(`manualLocked`·`onManualLocked`)은 잠그는 호출이
    /// 없어 2026-11-23 에 지웠다(안드로이드 `RandomPromptSettingsPane` 과 같다).
    var availableContexts: [String] = MessageSettingsPane.allContextIDs

    let onSave: (MessageSettingsResult) -> Void

    /// 응원 테마의 **다양하게 / 이 문구로 고정**(스펙 voice-and-message §5-4). `cheerPhrases` 는 이 목소리·언어로
    /// 매니페스트에 있는 새 응원이다 — **비어 있으면 카드를 그리지 않는다**(준비되지 않은 문구를 보이지 않는다).
    /// 안드로이드 `RandomPromptSettingsPane` 의 같은 이름 인자 미러.
    var cheerMode: CheerMode = .vary
    var cheerPinnedContentId: String?
    var cheerPhrases: [CheerCandidate] = []
    /// 응원 설정**만** 바꾸고 나왔을 때. `onSave` 는 테마·준비된 음원을 비우므로(`applyMessageSettings`) 그 길로 보내지
    /// 않는다 — 모드만 바꿨는데 고른 응원 테마가 풀리면 안 된다.
    var onCheerSettingsChange: (CheerMode, String?) -> Void = { _, _ in }

    /// 화면에 들어온 순간의 값 — 나갈 때 바뀐 게 있는지 판단하는 기준.
    @State private var openedWith: MessageSettingsResult?

    @State private var draftContext: String = "preset"
    @State private var draftCheerMode: CheerMode = .vary
    @State private var draftCheerPinned: String?
    @State private var draftManualText: String = ""
    /// 「직접 입력」 알럿 안에서만 쓰는 임시 값. '저장' 을 눌러야 `draftManualText` 로 간다.
    @State private var manualAlertDraft: String = ""
    @State private var manualAlertPlaceholder: String = String(localized: "알람에서 읽어 줄 문구")

    /// 알람 문구 길이 상한. 서버와 같은 값이어야 한다.
    /// 직접 입력 문구 상한. ⚠ 무료·기본목소리 화면(`AlarmEditorSheet` 의 직접 입력 알럿)도
    /// 같은 값을 쓴다 — 두 화면이 다른 상한을 갖지 않게 여기 한 곳에 둔다.
    static let manualTextMaxLength = 200

    /// 직접 입력 칸의 예문(2026-12-14) — 빈 칸에 하나를 흐리게 보여 무엇을 쳐야 할지 떠올리게 한다. 칸에 채우지는 않는다
    /// (채우면 그대로 저장돼 한 번을 쓴다). 안드로이드 `editor_manual_input_examples` 와 같은 문장이다.
    static var manualInputExamples: [String] {
        [
            String(localized: "일어나, 오늘도 힘내"),
            String(localized: "면접 잘 보고 와, 응원할게"),
            String(localized: "생일 축하해, 사랑해"),
            String(localized: "약 먹을 시간이야, 챙겨 먹어"),
            String(localized: "잘 잤어? 좋은 아침이야"),
        ]
    }

    /// 자리표시 글자 — 예문이 있으면 `index` 번째(돌려 가며)를 "예: …" 로, 없으면 예전 글자. 안드로이드 `manualInputPlaceholder` 짝.
    static func manualInputPlaceholder(index: Int, examples: [String] = manualInputExamples) -> String {
        let usable = examples.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        guard !usable.isEmpty else { return String(localized: "알람에서 읽어 줄 문구") }
        let picked = usable[((index % usable.count) + usable.count) % usable.count]
        return String(format: String(localized: "예: %@"), picked)
    }
    @State private var draftWeatherCountry: String = ""
    @State private var draftWeatherCity: String = ""
    @State private var draftFortuneGender: String = ""
    @State private var draftFortuneBirthDate: String = ""
    @State private var draftFortuneBirthTime: String = ""

    /// 「사주 정보」 시트 안에서만 쓰는 임시 값. '저장' 을 눌러야(셋이 다 찼을 때) `draftFortune*` 로 간다.
    /// ⚠ 아래 「직접 입력」 알럿과 **같은 이유**로 있다 — 직접 바인딩하면 취소가 취소가 아니다.
    @State private var fortuneSheetGender: String = ""
    @State private var fortuneSheetBirthDate: String = ""
    @State private var fortuneSheetBirthTime: String = ""
    /// 「사주 정보」 시트에서 '저장' 을 한 번 눌렀나 — 그 뒤로 빈 칸 제목이 빨갛게 "· 필수 입력" 을 단다(설정 화면의 같은 폼과 같다).
    @State private var fortuneSubmitted = false

    @State private var weatherDialogOpen = false
    @State private var fortuneDialogOpen = false
    @State private var manualDialogOpen = false
    /// 다이얼로그를 띄우기 **직전**의 문구 종류. 취소하면 여기로 되돌린다(`select(_:)` 주석).
    @State private var contextBeforeDialog: String?

    /// 안드로이드 `EditorMessageContexts`(`AlarmEditorControls.kt:480-487`) 순서 그대로.
    /// 요약 행(`MessageModeSummaryRow`)도 이 표에서 이름을 읽는다 — 표는 하나다.
    fileprivate static let options: [(id: String, label: String)] = [
        ("preset", String(localized: "기본 인사말")),
        // 기상 인사 — 기본 목소리 전용 스톡 클립(스펙 voice-and-message §5-4). 클론 목록에서는 뺀다(편집기의 `availableContexts`).
        ("wake", String(localized: "기상 인사")),
        ("wake_weather", String(localized: "날씨")),
        ("wake_fortune", String(localized: "운세")),
        ("cheer", String(localized: "응원")),
        ("medication", String(localized: "약")),
        (MessageSettingsResult.manualContext, String(localized: "직접 입력")),
    ]

    /// 목록에 둘 수 있는 모든 종류의 id — [availableContexts] 의 기본값.
    static let allContextIDs: [String] = options.map(\.id)

    /// 실제로 그릴 행. '직접 입력' 은 **언제나 남는다**.
    ///
    /// ⚠ **접지 않는다 — 전부 편다**(2026-11-09 오너). v1.3 W04 에서 운세·약을 '더 보기' 뒤로 접었다가 출시 전에
    /// 되돌렸다 — 다 펴도 다섯 줄이고, 접어 두면 있는 줄도 모른다. 안드로이드 `ui/editor/AlarmRandomPromptSettings.kt` 짝.
    private var visibleOptions: [(id: String, label: String)] {
        Self.options.filter {
            $0.id == MessageSettingsResult.manualContext || availableContexts.contains($0.id)
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    // 목록 카드 = 안드로이드 `SnoozeOptionSection` — 반경 18(`WakerPanelShape`), 좌우 여백은 행이 갖는다(14),
                    // 구분선은 글자 시작선(44)부터 카드 끝까지(2026-11-22 전 iOS 는 반경 22 · 카드 좌우 16 · 구분선 카드 안쪽 폭).
                    EditorCard(verticalPadding: 0, horizontalPadding: 0, cornerRadius: theme.shapes.medium) {
                        ForEach(Array(visibleOptions.enumerated()), id: \.element.id) { index, option in
                            if index > 0 { AlarmSettingDivider(leadingInset: RadioRow.textInset) }
                            RadioRow(label: rowLabel(option), selected: draftContext == option.id) {
                                select(option.id)
                            }
                        }
                    }

                    detailCard

                    cheerVarietyCard
                }
                .padding(.horizontal, 20)
                // 상단바 → 첫 카드 24 — 안드로이드 `WakerTopBar` 의 아래 간격(`WakerTopBarBottomGap`)과 같다(2026-11-22 전 16).
                .padding(.top, 24)
                .padding(.bottom, 16)
            }
            // ⚠ **입력창 밖을 눌러 키보드를 닫을 길을 둔다.** iOS 는 바깥 탭으로 키보드가
            // 자동으로 닫히지 않아서, 없으면 키보드가 화면 절반을 가린 채 버튼에 닿지 못한다
            // (2026-08-10 사용자 보고 — 편집기에는 이미 있었고 나머지 화면만 빠져 있었다).
            .scrollDismissesKeyboard(.interactively)

        }
        .homeGradientBackground()
        .navigationTitle(String(localized: "문구"))
        // ⚠ 부모(편집기)가 상단바를 숨기므로 여기서 명시적으로 켠다 —
        // 번지면 뒤로갈 길이 사라진다(`AlarmSettingsPanes.PaneScaffold` 주석 참조).
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            loadDraft()
            // 들어온 순간의 값. 나갈 때 이것과 다를 때만 반영한다(아래 `onDisappear`).
            openedWith = result
        }
        // ⚠ **[취소][저장] 바를 되살리지 말 것**(2026-08-15 지시 — 다른 상세 화면처럼
        // 위 뒤로가기 하나로 나간다). 반영은 화면을 나갈 때 한 번 한다.
        //
        // ⚠ **바뀐 게 없으면 반영하지 않는다.** `applyMessageSettings` 는 테마 선택
        // (`selectedBucketDraft`)과 준비된 음원을 함께 비우므로, 구경만 하고 나온 사람의
        // 테마 알람이 조용히 생성형으로 바뀐다.
        .onDisappear {
            guard let openedWith, result != openedWith else { return }
            if result.withoutCheerSettings == openedWith.withoutCheerSettings {
                onCheerSettingsChange(result.cheerMode, result.cheerPinnedContentId)
            } else {
                onSave(result)
            }
        }
        // ⚠ 확인해도 **이 목록은 닫지 않는다** — 도시 하나 바꾸려다 화면 밖으로 튕기면
        // 안 된다. 최종 반영은 이 화면의 저장 버튼 한 곳이다.
        //
        // ⚠ **설정 화면과 같은 컴포넌트를 쓴다**(2026-08-12 지시). 예전에는 여기만
        // 국가·도시를 나란히 받는 폼을 썼고 설정은 목록 바텀시트를 썼다 — **같은 값을
        // 고르는 화면이 앱 안에서 두 가지**였고, 한쪽을 고쳐도 다른 쪽은 그대로였다.
        // 지금은 둘 다 `WeatherRegionPickerSheet`(나라 → 지역, 직접 입력 없음)다.
        // 지역은 목록에서 **고르는 순간 확정**이라 중간 draft 가 필요 없다(고르지 않고 닫으면
        // 아무것도 쓰이지 않는다). 대신 고르지 않고 닫았으면 종류를 되돌린다.
        .bottomSheet(
            isPresented: $weatherDialogOpen,
            onDismiss: {
                weatherDialogOpen = false
                cancelContextSelection()
            }
        ) {
            WeatherRegionPickerSheet(
                current: WeatherRegions.region(country: draftWeatherCountry, city: draftWeatherCity),
                legacyLabel: WeatherRegions.unresolvedLegacyLabel(country: draftWeatherCountry, city: draftWeatherCity),
                onSelect: { region in
                    // 옛 앱이 읽는 표준 글자로 적는다 — 알람 행·요청의 지역 키는 이 글자에서 되짚힌다.
                    draftWeatherCountry = region.legacyCountry
                    draftWeatherCity = region.legacyCity
                    contextBeforeDialog = nil
                    weatherDialogOpen = false
                }
            )
        }
        // ⚠ **`$draftFortune*` 에 직접 바인딩하지 말 것.** 아래 「직접 입력」 알럿과 같은
        // 이유다 — 직접 바인딩하면 타이핑이 곧바로 화면 draft 에 반영돼 **취소가 취소가
        // 아니게 된다.** 시트 전용 상태에 받아 '저장' 에서만 대입한다.
        // (2026-08-18 전에는 여기만 직접 바인딩이었다. 스와이프로 닫아도 값이 남았다.)
        //
        // ⚠ **설정 화면의 운세 폼과 같은 껍데기다**(`formSheet` — 2026-11-22 두 앱 통일). 취소 · 제목 · 저장이 위에 있고,
        //   저장은 **언제나 눌린다** — 누르면 빈 칸 제목이 빨갛게 "· 필수 입력" 을 단다(안드로이드 `FortuneInfoDialog` 와 같다).
        //   처음부터 내용 높이만큼 연다. 예전에는 시스템 시트를 반쪽(.medium)으로 열고, 셋이 다 차기 전에는 '확인' 이 꺼져
        //   왜 못 누르는지 말하지 않았다.
        .formSheet(
            isPresented: $fortuneDialogOpen,
            title: String(localized: "운세 정보"),
            onCancel: {
                fortuneDialogOpen = false
                cancelContextSelection()
            },
            onSave: { saveFortuneSheet() }
        ) {
            FortunePromptInputFields(
                gender: $fortuneSheetGender,
                birthDate: $fortuneSheetBirthDate,
                birthTime: $fortuneSheetBirthTime,
                submitted: fortuneSubmitted
            )
        }
        // ⚠ **`$draftManualText` 에 직접 바인딩하지 말 것.** 그러면 타이핑이 곧바로
        // 화면 draft 에 반영돼 **'취소' 가 취소가 아니게 된다**(두 버튼 body 가 비어
        // 있어도 이미 값이 바뀐 뒤다). 알럿 전용 상태에 받아 '저장' 에서만 대입한다.
        .alert(String(localized: "직접 입력"), isPresented: $manualDialogOpen) {
            // ⚠ **이번 달 새로 만들 길이 없으면 칸 대신 그 사실을 이 창에서 말한다**(2026-11-22 오너 "못하는 건 직접 입력 창에서").
            // 확인은 닫기와 같다 — 목록에서 고르다 열렸으면 고르던 종류를 되돌린다. 안드로이드 `ManualMessageDialog` 와 같다.
            if !manualCreationAvailable {
                if let onOpenPlus {
                    // 무료 — 플러스를 권한다. 취소는 '닫기' 하나, 주행동이 '이용권 보기'(안드로이드 `ManualMessageDialog` 와 같다).
                    Button(String(localized: "닫기"), role: .cancel) { cancelContextSelection() }
                    Button(PaidGateCopy.viewPlans) {
                        cancelContextSelection()
                        onOpenPlus()
                    }
                    .keyboardShortcut(.defaultAction)
                } else {
                // 파란 채움 한 개 — 안드로이드 `IosAlertAction` 의 강조 버튼과 같은 모양(편집기의 다른 안내 알럿도 이렇게 띄운다).
                Button(String(localized: "확인")) { cancelContextSelection() }
                    .keyboardShortcut(.defaultAction)
                }
            } else {
            TextField(manualAlertPlaceholder, text: $manualAlertDraft)
            // 안드로이드 `AlarmRandomPromptSettings` 의 직접 입력 알럿과 같은 말('닫기').
            Button(String(localized: "닫기"), role: .cancel) { cancelContextSelection() }
            // 주행동 = 기본 액션(파란 채움) — 안드로이드 `AlarmRandomPromptSettings` 의 `emphasized = true` 짝(스펙 alarm-editor §4).
            Button(String(localized: "저장")) {
                // 새니타이즈·길이 상한은 여기서 건다 — 서버도 막지만, 앱이 1차
                // 방어선이라 제어문자·제로폭이 문구에 남으면 TTS 낭독이 망가진다.
                draftManualText = InputSanitizer.clamp(
                    InputSanitizer.sanitizeUserText(manualAlertDraft),
                    max: Self.manualTextMaxLength
                )
                contextBeforeDialog = nil
            }
            .keyboardShortcut(.defaultAction)
            .disabled(
                InputSanitizer.sanitizeUserText(manualAlertDraft)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                    .isEmpty
            )
            }
        } message: {
            // 횟수를 쓴다는 것을 **치기 전에** 한 줄로 말한다(2026-11-22 오너 — 폰 안 재사용·다시 받기 설명은 뺐다. 규칙은
            // `voice-and-message.md` §8). 안드로이드 `editor_manual_charge_notice`·`editor_error_manual_tts_quota` 와 같은 문장.
            Text(manualCreationAvailable
                 ? String(localized: "새로 쓰거나 고친 문구를 저장하면 1회를 써요.")
                 : (onOpenPlus != nil
                    ? String(localized: "이번 달 직접 입력 문구 만들기 횟수를 다 썼어요. 다음 달에 다시 채워져요. 플러스는 한 달에 30번 만들 수 있어요.")
                    : String(localized: "이번 달 직접 입력 문구 만들기 횟수를 다 썼어요. 다음 달에 다시 채워져요.")))
        }
        #if DEBUG
        // 화면 확인용 — `-UIPreviewEditorPane manual` 이면 직접 입력 창을 바로 연다(시뮬레이터에서 행을 누를 길이 없어서).
        .task { if UIPreviewSeed.editorPane == "manual" { contextBeforeDialog = nil; manualDialogOpen = true } }
        #endif
        .onChange(of: manualDialogOpen) { _, open in
            // 열 때만 현재 값으로 시드한다. 닫힐 때는 건드리지 않는다 —
            // '저장' 이 이미 반영했거나, '취소' 라 반영하지 않아야 한다.
            if open {
                manualAlertDraft = draftManualText
                // 빈 칸에 보일 예문은 창을 열 때 하나 고른다(떠 있는 동안 바꾸지 않는다).
                manualAlertPlaceholder = Self.manualInputPlaceholder(index: Int.random(in: 0..<Int.max))
            }
        }
    }

    // MARK: - 상세 카드

    // ⚠ **상세 카드에서 열 때는 되돌릴 것이 없다.** 이건 이미 고른 종류의 값을 **고치는**
    // 길이지 종류를 새로 고르는 것이 아니다 — 취소했다고 종류까지 바꾸면 안 된다.
    // 그래서 열기 전에 `contextBeforeDialog` 를 비운다(안드로이드 `onChange` 와 같은 규칙).
    @ViewBuilder
    private var detailCard: some View {
        switch draftContext {
        case "wake_weather":
            PromptDetailCard(
                title: String(localized: "지역"),
                value: weatherSummary,
                // 되짚지 못한 옛 값(직접 입력 시절의 글자)에만 — 고르게 강요하지는 않는다.
                note: WeatherRegions.isUnresolvedLegacy(country: draftWeatherCountry, city: draftWeatherCity)
                    ? String(localized: "목록에서 다시 골라 주세요")
                    : nil,
                onChange: {
                    contextBeforeDialog = nil
                    weatherDialogOpen = true
                }
            )
        case "wake_fortune":
            PromptDetailCard(
                title: String(localized: "운세 정보"),
                value: fortuneSummary,
                onChange: {
                    contextBeforeDialog = nil
                    openFortuneSheet()
                }
            )
        case MessageSettingsResult.manualContext:
            // ⚠ **문구를 반드시 함께 보여준다.** 생성형은 내용이 매번 새로 만들어져 틀릴
            // 일이 없지만 직접 입력은 글자가 그대로다 — 안 보이면 어제 문구를 물고 온
            // 새 알람을 알아챌 방법이 없다.
            // 문구가 비면 카드를 그리지 않는다 — 안드로이드 `RandomPromptSettingsPane` 과 같다(`isManual && draftManualText.isNotBlank()`).
            // 빈 직접 입력은 고르는 순간 입력창이 뜨고(`select(_:)`), 취소하면 종류가 되돌아가 이 자리에 오지 않는다.
            if !draftManualText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                PromptDetailCard(
                    // 제목은 '직접 입력 문구' — 안드로이드 `editorp_random_manual_title` 과 같은 말이다(2026-11-22 전 iOS 는 '문구').
                    title: String(localized: "직접 입력 문구"),
                    value: draftManualText,
                    // 언제나 눌린다 — 더 만들 길이 없으면 열린 창이 말한다(`manualCreationAvailable`).
                    onChange: {
                        contextBeforeDialog = nil
                        manualDialogOpen = true
                    }
                )
            }
        default:
            EmptyView()
        }
    }

    // MARK: - 응원 다양하게 / 고정

    /// 응원을 골랐고 고를 새 응원이 있을 때만 — 안드로이드 `RandomPromptSettingsPane` 의 응원 카드와 같은 모양이다.
    /// 없으면(공개 전·보충 전) 그리지 않는다. 그때 응원은 묶어 둔 옛 응원을 순서대로 돌린다.
    @ViewBuilder
    private var cheerVarietyCard: some View {
        if draftContext == RandomPromptContext.cheer.rawValue, !cheerPhrases.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                EditorSectionTitle(text: "응원 문구")
                // 위 목록 카드와 같은 껍데기(반경 18 · 행이 좌우 14 · 구분선은 글자 시작선부터).
                EditorCard(verticalPadding: 0, horizontalPadding: 0, cornerRadius: theme.shapes.medium) {
                    RadioRow(label: String(localized: "다양하게"), selected: draftCheerMode == .vary) {
                        draftCheerMode = .vary
                    }
                    AlarmSettingDivider(leadingInset: RadioRow.textInset)
                    RadioRow(label: String(localized: "이 문구로 고정"), selected: draftCheerMode == .pinned) {
                        draftCheerMode = .pinned
                        // 고정할 문구가 아직 없으면 첫 문구를 고른 채로 연다 — 빈 고정은 없다.
                        if !cheerPhrases.contains(where: { $0.contentId == draftCheerPinned }) {
                            draftCheerPinned = cheerPhrases.first?.contentId
                        }
                    }
                }
                Text(draftCheerMode == .pinned
                     ? String(localized: "고른 문구로만 울려요.")
                     : String(localized: "최근에 준비한 문구는 잠시 쉬고, 다른 응원으로 준비해요."))
                    .font(theme.typography.bodySmall)
                    .foregroundStyle(theme.palette.onSurfaceVariant)
                    .padding(.horizontal, 4)
                if draftCheerMode == .pinned {
                    EditorCard(verticalPadding: 0, horizontalPadding: 0, cornerRadius: theme.shapes.medium) {
                        ForEach(Array(cheerPhrases.enumerated()), id: \.element.id) { index, phrase in
                            if index > 0 { AlarmSettingDivider(leadingInset: RadioRow.textInset) }
                            RadioRow(label: phrase.text, selected: draftCheerPinned == phrase.contentId) {
                                draftCheerPinned = phrase.contentId
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: - 상태

    private func loadDraft() {
        draftContext = initialContext
        draftCheerMode = cheerMode
        draftCheerPinned = cheerPinnedContentId
        draftManualText = initialManualText
        draftWeatherCountry = savedWeatherCountry
        draftWeatherCity = savedWeatherCity
        draftFortuneGender = savedFortuneGender
        draftFortuneBirthDate = savedFortuneBirthDate
        draftFortuneBirthTime = savedFortuneBirthTime
    }

    /// 필요한 값이 아직 없어 **고르는 순간 물어야 하는** 종류인가.
    ///
    /// ⚠ **운세는 셋을 다 본다.** 예전에는 **생년월일 하나만** 보고 통과시켰는데, 설정 화면과
    /// 서버는 성별·생년월일·시간 셋을 다 본다(`FortunePromptInputFormat.isComplete` /
    /// 서버 `lib/dynamic-prompt-settings.ts` 의 `fortune_ready`). 그래서 생년월일만 채운
    /// 사람은 **저장은 되는데 울릴 때 운세 문구가 안 나왔다** — 사용자는 저장했다고 믿는다.
    /// 규칙을 새로 쓰지 말고 `isComplete` 를 그대로 가져다 쓴다.
    private func needsInput(for id: String) -> Bool {
        switch id {
        case "wake_weather":
            return draftWeatherCity.trimmingCharacters(in: .whitespaces).isEmpty
        case "wake_fortune":
            return !FortunePromptInputFormat.isComplete(
                gender: draftFortuneGender,
                birthDate: draftFortuneBirthDate,
                birthTime: draftFortuneBirthTime
            )
        case MessageSettingsResult.manualContext:
            return draftManualText.trimmingCharacters(in: .whitespaces).isEmpty
        default:
            return false
        }
    }

    /// ⚠ **미완성 종류는 선택되지 않는다**(2026-08-18. 안드로이드 `AlarmRandomPromptSettings`
    /// 의 `contextBeforeDialog` 와 같은 규칙).
    ///
    /// 그전에는 **먼저 고르고 나중에 물어서**, 다이얼로그를 취소하면 **값 없는 종류**가 선택된
    /// 채로 남았다. 이 화면은 나갈 때 자동 반영(`onDisappear`)이라 그대로 편집기에 실리고,
    /// 사용자는 고른 적 없는 미완성 상태로 저장을 시도하게 된다.
    private func select(_ id: String) {
        let previous = draftContext
        draftContext = id
        // 값이 **없을 때만** 고르는 순간 입력창을 띄운다. 이미 있으면 선택만 된다 —
        // 매번 물으면 이미 등록한 사람에게 같은 걸 또 묻는 화면이 된다.
        guard needsInput(for: id) else {
            contextBeforeDialog = nil
            return
        }
        // nil = 되돌릴 것이 없다(같은 종류를 다시 누른 경우, 또는 상세 카드 '변경하기').
        contextBeforeDialog = previous != id ? previous : nil
        switch id {
        case "wake_weather": weatherDialogOpen = true
        case "wake_fortune": openFortuneSheet()
        case MessageSettingsResult.manualContext: manualDialogOpen = true
        default: break
        }
    }

    /// 다이얼로그를 확인 없이 닫았을 때 — 그 종류를 고르기 전으로 되돌린다.
    private func cancelContextSelection() {
        if let previous = contextBeforeDialog { draftContext = previous }
        contextBeforeDialog = nil
    }

    /// 사주 시트를 연다. ⚠ **여는 자리는 전부 이걸 부른다** — 시드를 `.onChange(of:)` 에
    /// 맡기면 시트 content 가 만들어지는 시점과의 순서에 기대게 된다(알럿과 달리 시트는
    /// 표시 시점에 한 번 만들어진다). 여는 쪽에서 직접 채워 그 의존을 없앤다.
    private func openFortuneSheet() {
        fortuneSheetGender = draftFortuneGender
        fortuneSheetBirthDate = draftFortuneBirthDate
        fortuneSheetBirthTime = draftFortuneBirthTime
        fortuneSubmitted = false
        fortuneDialogOpen = true
    }

    /// 「사주 정보」 시트의 '저장'. 빈 칸이 있으면 **닫지 않고** 어느 칸이 비었는지 보여 준다(설정 화면 `saveFortuneDraft` 와 같다).
    ///
    /// ⚠ **셋을 다 본다** — 서버 `fortune_ready` 와 같은 선이다(`needsInput(for:)` 주석). 생년월일만 보면 저장은 되는데
    /// 울릴 때 운세 문구가 안 나온다.
    private func saveFortuneSheet() {
        fortuneSubmitted = true
        guard FortunePromptInputFormat.isComplete(
            gender: fortuneSheetGender,
            birthDate: fortuneSheetBirthDate,
            birthTime: fortuneSheetBirthTime
        ) else { return }
        draftFortuneGender = fortuneSheetGender
        draftFortuneBirthDate = fortuneSheetBirthDate
        draftFortuneBirthTime = fortuneSheetBirthTime
        contextBeforeDialog = nil
        fortuneDialogOpen = false
    }

    private func rowLabel(_ option: (id: String, label: String)) -> String {
        guard option.id == MessageSettingsResult.manualContext,
              let remaining = manualRemaining, let limit = manualLimit, limit > 0
        else { return option.label }
        // 무료가 기본분을 다 쓰고 광고 보상이 남았으면 '(0/3)' 대신 보상 수를 말한다 — "직접 입력 (광고 보상 1번)".
        if remaining <= 0, let credits = manualAdCredits, credits > 0 {
            return String(localized: "\(String(option.label)) (광고 보상 \(Int(credits))번)")
        }
        // 이번 달 남은 만들기 횟수 — 고르기 전에 몇 번 남았는지 먼저 보인다.
        return "\(option.label) (\(max(remaining, 0))/\(limit))"
    }

    /// ⚠ **지역 이름만 보인다 — 나라를 붙이지 말 것**(저장은 나라+도시 둘 다, 화면은 지역 이름).
    /// 여기만 "대한민국 · 서울" 이면 같은 값이 두 이름을 갖는다 — 설정 행
    /// (`SettingsView.weatherLocationLabel`)과 문구 요약도 `WeatherRegions.displayName` 하나를 쓴다.
    /// 빈 값은 "아직 고르지 않았어요" — 안드로이드 `editorp_random_weather_region_required` 와 같은 말이다(지역은 목록에서 고른다).
    private var weatherSummary: String {
        WeatherRegions.displayName(country: draftWeatherCountry, city: draftWeatherCity)
            ?? String(localized: "아직 고르지 않았어요")
    }

    /// "남성 · 1990-01-01 · 07:31~09:30" — **성별 · 날짜 · 시간** 순이고, **셋이 다 있을 때만** 요약한다. 하나라도 비면
    /// "아직 입력하지 않았어요" 다. 안드로이드 `fortuneInfoSummary`(같은 순서)와 그 호출부의 판정과 같다(2026-11-22 전 iOS 는
    /// 날짜 · 시간 · 성별 순이었고, 날짜만 있어도 요약했다 — 그 상태로는 운세가 울리지 않는데 다 넣은 것처럼 보였다).
    /// 완성 판정은 `needsInput(for:)` 와 같은 `isComplete` 다 — 요약과 입력창이 같은 선을 본다.
    private var fortuneSummary: String {
        guard FortunePromptInputFormat.isComplete(
            gender: draftFortuneGender,
            birthDate: draftFortuneBirthDate,
            birthTime: draftFortuneBirthTime
        ) else { return String(localized: "아직 입력하지 않았어요") }
        // ⚠ **`"male"` 과 비교하지 말 것 — 저장값은 `"남성"`/`"여성"` 이다.**
        // 그렇게 비교하던 시절에는 조건이 절대 참이 되지 않아 **남성을 고른 사람에게도
        // 요약이 "여성" 으로** 떴다. 값 계약의 단일 출처는 `FortunePromptInputFormat` 이고,
        // 정규화를 거치면 옛 표기("male"·"M"·"남" 등)도 올바르게 풀린다.
        return [
            FortunePromptInputFormat.displayLabel(FortunePromptInputFormat.normalizedGender(draftFortuneGender)),
            FortunePromptInputFormat.normalizedBirthDate(draftFortuneBirthDate),
            FortunePromptInputFormat.displayLabel(FortunePromptInputFormat.normalizedBirthTime(draftFortuneBirthTime)),
        ].joined(separator: " · ")
    }

    // ⚠ **`saveEnabled` 를 되살리지 말 것**(2026-08-18 삭제). 이 화면에는 [취소][저장] 바가
    // 없고 나갈 때 자동 반영이라(`onDisappear`) 막을 버튼 자체가 없었다 — 정의만 있고
    // 아무도 읽지 않는 죽은 코드였고, 그 사이 판정이 `select(_:)` 와 갈라져 있었다.
    // 미완성 상태를 막는 일은 이제 `needsInput(for:)` + `contextBeforeDialog` 롤백이 한다:
    // **애초에 미완성 종류가 선택되지 않으므로** 나중에 저장을 막을 일이 없다.
    // 완성도 판정이 필요하면 `needsInput(for:)` 를 쓸 것 — 두 벌로 만들지 말 것.

    private var result: MessageSettingsResult {
        MessageSettingsResult(
            context: draftContext,
            manualText: draftManualText,
            weatherCountry: draftWeatherCountry,
            weatherCity: draftWeatherCity,
            fortuneGender: draftFortuneGender,
            fortuneBirthDate: draftFortuneBirthDate,
            fortuneBirthTime: draftFortuneBirthTime,
            cheerMode: draftCheerMode,
            cheerPinnedContentId: draftCheerPinned
        )
    }
}

/// 문구 화면이 돌려주는 값 묶음.
struct MessageSettingsResult: Equatable {
    /// '직접 입력' 을 나타내는 컨텍스트 id. 안드로이드 `ManualMessageContext`.
    static let manualContext = "manual"

    var context: String
    var manualText: String
    var weatherCountry: String
    var weatherCity: String
    var fortuneGender: String
    var fortuneBirthDate: String
    var fortuneBirthTime: String
    /// 응원 테마의 다양하게 / 이 문구로 고정(스펙 voice-and-message §5-4). 응원이 아니면 그대로 되돌려 준다.
    var cheerMode: CheerMode = .vary
    var cheerPinnedContentId: String? = nil

    var isManual: Bool { context == Self.manualContext }

    /// 응원 설정을 뺀 나머지 — 그것만 바뀌었는지 가르는 데 쓴다(`MessageSettingsPane.onDisappear`).
    var withoutCheerSettings: MessageSettingsResult {
        var copy = self
        copy.cheerMode = .vary
        copy.cheerPinnedContentId = nil
        return copy
    }
}

/// 문구 요약 행 — 편집기 목소리 카드 안에 놓인다.
///
/// ⚠ **직접 입력일 때는 문구까지 보여준다.** 생성형은 내용이 매번 새로 만들어져 틀릴
/// 일이 없지만 직접 입력은 글자가 그대로다.
/// 편집기 본문의 '문구' 요약 행.
///
/// ⚠ **알람이 읽어 줄 문장을 여기 싣지 말 것**(2026-08-15 지시 "요약 행이고, 가져오는 건
/// 가져오는 거고, 왜 화면에 띄워야 하냐"). 이 행은 **무엇을 골랐는지**만 말한다 —
/// 문장은 문구 화면에서 본다. 예전에는 `"직접 입력 · <문장>"` 으로 붙였다.
/// 안드로이드 `VoiceAudioCard.MessageModeSummaryRow` 와 같은 규약이다.
struct MessageModeSummaryRow: View {
    let context: String
    /// 날씨를 골랐을 때 함께 보여줄 지역의 저장 글자(나라, 도시). 도시가 비면 종류 이름만 나온다.
    /// 나라도 받는 이유: 같은 글자라도 나라에 따라 되짚는 지역이 다르다(`WeatherRegions.resolveAlias`).
    var weatherCountry: String = ""
    var weatherCity: String = ""
    /// 아직 아무것도 정해지지 않았는가(고른 테마도 없고 문구도 없음).
    ///
    /// ⚠ **[context] 보다 먼저 본다.** 스톡 클립을 쓰는 목소리에서 클립이 아직 안 붙은
    /// 창에는 context 가 기본값으로 읽혀, 먼저 보지 않으면 아직 아무것도 못 골랐는데
    /// 행이 '기본 인사말' 이라고 단정한다.
    var nothingChosenYet: Bool = false
    let onTap: () -> Void

    @ObservedObject private var network = NetworkMonitor.shared

    private var summary: String {
        // ⚠ **오프라인이면 '준비 중' 이라고 속이지 않는다.** 비행기모드에서는 영원히 오지
        // 않을 것을 기다린다고 말하는 셈이다(안드로이드도 두 문구를 나눠 갖는다).
        if nothingChosenYet {
            return network.isOnline ? String(localized: "문구를 준비하고 있어요") : String(localized: "오프라인이라 문구를 불러오지 못했어요")
        }
        // 옛 이름 `love` 는 응원으로 읽는다(`RandomPromptContext.cheer` 주석). 모르는 값은 기본 인사말.
        let id = context == "love" ? RandomPromptContext.cheer.rawValue : context
        let label = MessageSettingsPane.options.first { $0.id == id }?.label ?? String(localized: "기본 인사말")
        // 날씨는 어느 지역 기준인지 함께 보여준다(예: "날씨 · 서울").
        if context == "wake_weather",
           let region = WeatherRegions.displayName(country: weatherCountry, city: weatherCity) {
            return "\(label) · \(region)"
        }
        return label
    }

    var body: some View {
        AlarmSettingRow(title: String(localized: "문구"), subtitle: summary, onTap: onTap)
    }
}
