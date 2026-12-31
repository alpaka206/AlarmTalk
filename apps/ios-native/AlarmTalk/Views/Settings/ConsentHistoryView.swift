import SwiftUI

/// 「약관 및 개인정보 처리 동의」 — 동의 내역 화면.
///
/// 안드로이드 `ui/settings/ConsentHistoryScreen.kt` 를 그대로 옮긴 것.
/// ⚠ **이 화면이 없으면 음성 생체정보 동의를 철회할 경로가 앱에 하나도 없다.**
/// iOS 에는 통째로 빠져 있었다(설정에 약관·처리방침 웹 링크 두 개뿐).
///
/// 구성:
/// - 필수 동의 4종(약관·개인정보·만14세·국외이전) — 동의 **일자**만 보여주는 읽기 전용.
/// - 선택 동의 2종 — 음성 생체정보(**단방향 철회 액션**) + 마케팅(양방향 토글).
struct ConsentHistoryView: View {
    @Environment(\.voiceAlarmTheme) private var theme
    @EnvironmentObject private var auth: AuthViewModel
    @EnvironmentObject private var voiceStudio: VoiceStudioViewModel
    @EnvironmentObject private var alarmStore: LocalAlarmStore
    /// 버전 확인이 받아 온 서버의 날씨 원천 토큰(`AppVersionGate.weatherAttribution`) — 맨 아래 출처 줄을 그릴지 정한다.
    @EnvironmentObject private var versionGate: AppVersionGate

    let onOpenTerms: () -> Void
    let onOpenPrivacy: () -> Void

    @State private var records: [String: ConsentRecord] = [:]
    @State private var loadFailed = false
    @State private var reloadTick = 0
    @State private var withdrawConfirmOpen = false
    @State private var withdrawBusy = false
    /// 광고 개인정보 선택(UMP)을 다시 열 자리가 필요한가 — 규정 지역에서만(안드로이드 `ConsentHistoryScreen` 의 '광고' 카드).
    @State private var adPrivacyOptionsRequired = false
    /// 철회가 끝났다는 안내 — 화면 위쪽 토스트로 띄운다(안드로이드는 같은 때 앱 전체 스낵바 `msg_voice_consent_withdrawn`).
    /// 예전 iOS 는 이 문장을 `AuthViewModel.statusMessage` 에만 적었는데, 로그인한 동안에는 그 값을 그리는 곳이 없어
    /// 철회가 됐는지 화면이 말해 주지 않았다. 실패는 그대로 철회 행 아래 빨간 글자다(`docs/spec/consent.md`).
    @State private var withdrawnNotice: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if loadFailed {
                    Button {
                        reloadTick += 1
                    } label: {
                        Text(String(localized: "동의 내역을 불러오지 못했어요. 눌러서 다시 시도해 주세요."))
                            .font(theme.typography.bodyMedium)
                            .foregroundStyle(theme.palette.onSurfaceVariant)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 8)
                    }
                    .buttonStyle(.plain)
                }

                requiredSection
                overseasNotice
                optionalSection
                if adPrivacyOptionsRequired {
                    adsSection
                }
                weatherAttributionLine
            }
            // 네비게이션 바 아래 24 · 좌우 20 · 아래 12 — 안드로이드 `ConsentHistoryScreen` 의 상단바 아래 간격과 목록 여백이다.
            .padding(.horizontal, 20)
            .padding(.top, 24)
            .padding(.bottom, 12)
        }
        .homeGradientBackground()
        .authToast(message: withdrawnNotice, style: .success) { withdrawnNotice = nil }
        .navigationTitle(String(localized: "약관 및 개인정보 처리 동의"))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: reloadTick) { await load() }
        // 광고 개인정보 선택(UMP) — 규정이 있는 지역에서만 다시 열 자리를 둔다(`docs/spec/ad-rewards.md` §4).
        .task { adPrivacyOptionsRequired = await RewardedAds.shared.privacyOptionsRequired() }
        // iOS 에서는 시스템 알럿이 곧 표준이다 — 안드로이드의 `IosAlertDialog` 은
        // 그 시스템 알럿을 Compose 로 흉내 낸 것이므로, 여기서 커스텀 껍데기를 만들면
        // 오히려 원본에서 멀어진다.
        .alert(String(localized: "철회하면 등록한 목소리가 모두 삭제돼요"), isPresented: $withdrawConfirmOpen) {
            // 주행동 = 기본 액션(파란 채움) — 안드로이드 `ConsentHistoryScreen` 의 `emphasized = true` 짝(스펙 alarm-editor §4). `.cancel` 역할은 빼고 선언 순서로 자리를 맞춘다.
            Button(String(localized: "취소")) { }
                .keyboardShortcut(.defaultAction)
            Button(String(localized: "철회하고 삭제"), role: .destructive) {
                Task { await withdraw() }
            }
        } message: {
            Text(String(localized: "지금까지 만든 목소리와 녹음 원본, 생성된 음성 파일, 저장한 알람 문구가 즉시 삭제되고 되돌릴 수 없어요. 이 목소리로 울리던 알람은 기본 목소리로 바뀌어요. 다시 쓰려면 처음부터 새로 녹음해야 해요."))
        }
    }

    // MARK: - 섹션

    private var requiredSection: some View {
        ConsentSectionCard(title: String(localized: "필수 동의 내용")) {
            ConsentRow(label: "서비스 이용약관", record: records["terms"], onOpen: onOpenTerms)
            AlarmSettingDivider(leadingInset: 12, trailingInset: 12)
            ConsentRow(label: "개인정보 처리방침", record: records["privacy"], onOpen: onOpenPrivacy)
            AlarmSettingDivider(leadingInset: 12, trailingInset: 12)
            ConsentRow(label: "만 14세 이상 확인", record: records["age14"], onOpen: nil)
            AlarmSettingDivider(leadingInset: 12, trailingInset: 12)
            // 국외 이전은 서비스 이용에 필수라 철회 액션을 두지 않는다. 철회하면 등록
            // 데이터가 지워지는 데다 다음 실행에 동의 게이트로 앱이 잠긴다 — 30일 유예로
            // 되돌릴 수 있는 회원 탈퇴가 더 안전하고 정직한 경로라 그쪽으로 안내한다.
            ConsentRow(label: "음성 AI 국외 이전 동의", record: records["overseas_transfer"], onOpen: onOpenPrivacy)
        }
    }

    /// 날씨 정보 출처 — 화면 **맨 아래 한 줄**(2026-11-09 지역 시트에서 옮겼다 — 오너 "약관 및 개인정보 처리 동의 이런 데
    /// 넣으면 안 되는 거야?"). 원천과 가공해 쓴다는 사실은 기상법(출처 표시)과 気象庁 공공데이터 이용규약(가공 시 그 사실)이
    /// 요구하고, 둘 다 자리는 정하지 않는다. 안드로이드 `ConsentHistoryScreen` 의 `legal_weather_attribution` 과 같은 문장이다.
    /// ⚠ **서버가 그 원천을 쓴다고 말할 때만 그린다**(`WeatherAttribution.showsLine`) — 늘 그리면 원천 교체가 늦거나
    /// 되돌려진 동안 쓰지 않는 기관을 출처로 적는다(코덱스 #845). 그리는 자리는 앱 전체에 이 하나다.
    @ViewBuilder
    private var weatherAttributionLine: some View {
        if WeatherAttribution.showsLine(versionGate.weatherAttribution) {
            Text(String(localized: "날씨 정보: 기상청 · 気象庁 · 미국 기상청(NWS)의 예보를 바탕으로 AlarmTalk가 가공"))
                .font(theme.typography.bodySmall)
                .foregroundStyle(theme.palette.onSurfaceVariant)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 4)
        }
    }

    private var overseasNotice: some View {
        Text(String(localized: "국외 이전 동의는 서비스 이용에 반드시 필요해요. 철회하려면 설정에서 데이터 삭제를 진행해 주세요."))
            .font(theme.typography.bodySmall)
            .foregroundStyle(theme.palette.onSurfaceVariant)
            .padding(.horizontal, 4)
    }

    private var optionalSection: some View {
        ConsentSectionCard(title: String(localized: "선택 동의")) {
            // 음성 생체정보는 백엔드에서도 '선택'(FEATURE_CONSENT_TYPES)이다. 필수 섹션에
            // 두면 가입 화면의 '[선택]' 표기와 어긋나고, 이 동의를 이용 조건처럼 보이게 한다.
            ConsentRow(
                label: "음성 생체정보 처리 동의",
                record: records["voice_biometric"],
                onOpen: onOpenPrivacy,
                // 재동의는 이 화면이 아니라 목소리를 다시 등록할 때 받는다 — 그래서 토글이
                // 아니라 단방향 '철회' 액션이다(켜지지 않는 스위치는 버그로 보인다).
                onWithdraw: { withdrawConfirmOpen = true },
                // 철회가 도는 동안은 '동의 철회' 자리에 스피너 + '철회 중' — 알럿은 누르는 순간 닫혀(시스템 알럿) 진행을 보일
                // 자리가 이 행뿐이다. 예전에는 버튼이 사라지기만 해서 무엇이 도는지 말하지 않았다.
                withdrawing: withdrawBusy
            )
            if let message = auth.actionErrorMessage(for: .withdrawal) { inlineError(message) }
            AlarmSettingDivider(leadingInset: 12, trailingInset: 12)
            // 읽기 전용 이력이 아니라 실제로 켜고 끄는 토글 — 설정에 있던 마케팅 카드를
            // 이 법적 정보 화면으로 통합했다(안드로이드와 같은 위치).
            ConsentToggleRow(
                label: "광고성 정보 수신 동의",
                agreed: auth.marketingConsentAgreed,
                loadFailed: auth.marketingConsentLoadFailed,
                onRetry: { Task { await auth.loadMarketingConsent() } },
                onChange: { next in
                    Task { await auth.updateMarketingConsent(next) }
                }
            )
            // 실패는 알림이 아니라 그 스위치 아래 빨간 글자로 남긴다 — 화면을 나갔다 와도 보인다(다시 누르면 지운다).
            if let message = auth.actionErrorMessage(for: .marketing) { inlineError(message) }
        }
    }

    /// 실패한 동작의 이유 — 그 행 바로 아래에 빨간 글자로(2026-10-29 오너).
    private func inlineError(_ message: String) -> some View {
        Text(message)
            .font(theme.typography.bodySmall)
            .foregroundStyle(theme.palette.error)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.bottom, 10)
    }

    private var adsSection: some View {
        ConsentSectionCard(title: String(localized: "광고")) {
            ConsentRow(
                label: "광고 개인정보 설정",
                record: nil,
                onOpen: { Task { await RewardedAds.shared.presentPrivacyOptions() } },
                showStatus: false
            )
        }
    }

    // MARK: - 데이터

    private func load() async {
        loadFailed = false
        await auth.loadMarketingConsent()
        guard let token = auth.session?.token else { return }
        do {
            let response = try await AlarmTalkAPI.shared.listConsents(token: token)
            records = Dictionary(response.consents.map { ($0.consentType, $0) }) { _, last in last }
        } catch {
            loadFailed = true
        }
    }

    private func withdraw() async {
        withdrawBusy = true
        // 캐시를 넘겨야 철회한 목소리의 클립과 알람용으로 구워 둔 사운드 파일이 지워진다 — 안 넘기면 알람만 기본
        // 목소리로 바뀌고 파기해야 할 목소리 사본이 디스크에 남는다. 목소리 삭제(`VoiceProfileManagementPanel`)와 같다.
        let ok = await auth.withdrawVoiceBiometricConsent(
            voiceStudio: voiceStudio,
            alarmStore: alarmStore,
            audioCache: AudioCacheStore.shared
        )
        withdrawBusy = false
        // 성공했으면 기록을 다시 읽어 '미동의' 로 바뀐 것을 그 자리에서 보여준다.
        if ok {
            withdrawnNotice = AuthViewModel.voiceConsentWithdrawnMessage
            reloadTick += 1
        }
    }
}

// MARK: - 조각

private struct ConsentSectionCard<Content: View>: View {
    @Environment(\.voiceAlarmTheme) private var theme
    let title: String
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title)
                .font(theme.typography.titleSmall)
                .fontWeight(.bold)
                .foregroundStyle(theme.palette.onSurface)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
            content()
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            theme.palette.surface,
            in: RoundedRectangle(cornerRadius: theme.shapes.vocaButton, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: theme.shapes.vocaButton, style: .continuous)
                .stroke(theme.palette.outlineVariant, lineWidth: 1)
        )
    }
}

private struct ConsentRow: View {
    @Environment(\.voiceAlarmTheme) private var theme
    let label: LocalizedStringKey
    let record: ConsentRecord?
    let onOpen: (() -> Void)?
    var onWithdraw: (() -> Void)?
    /// 철회를 보내는 중 — '동의 철회' 가 잠기고 스피너 + '철회 중' 이다(`BusyButtonLabel`).
    var withdrawing: Bool = false
    /// 날짜 칸을 그리는가 — 동의 기록이 아닌 행(광고 개인정보 설정)은 그리지 않는다.
    var showStatus: Bool = true

    private var statusText: String {
        guard let record else { return "—" }
        guard record.agreed else { return String(localized: "미동의") }
        return Self.formatConsentDate(record.agreedAt) ?? "—"
    }

    var body: some View {
        let row = HStack(spacing: 12) {
            // ⚠ **동의 날짜는 이름 아래 줄이다**(2026-11-09) — 오른쪽에 날짜·'동의 철회'·화살표를 다 두면 이름이 눌려
            // 두 줄로 감겼다. 안드로이드 `ConsentHistoryScreen` 의 `ConsentRow` 와 같다.
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .font(theme.typography.bodyLarge)
                    .fontWeight(.semibold)
                    .foregroundStyle(theme.palette.onSurface)
                if showStatus {
                    Text(statusText)
                        .font(theme.typography.bodySmall)
                        .foregroundStyle(theme.palette.onSurfaceVariant)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            // 철회는 동의한 상태에서만 뜻이 있다.
            if let onWithdraw, record?.agreed == true {
                Button(action: onWithdraw) {
                    BusyButtonLabel(
                        title: Text(String(localized: "동의 철회")),
                        busyTitle: Text("철회 중"),
                        busy: withdrawing,
                        spinnerTint: theme.palette.error
                    )
                    .font(theme.typography.bodyMedium)
                    .fontWeight(.semibold)
                    .foregroundStyle(theme.palette.error)
                    // 안드로이드 `ConsentRow` 의 철회 글자와 같은 4 여백 — 누르는 자리를 글자보다 조금 넓힌다.
                    .padding(4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(withdrawing)
            }

            if onOpen != nil {
                // 설정·더보기와 같은 꺾쇠 칸(20)이다(`SettingsChevron`).
                SettingsChevron()
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(minHeight: 52)
        // ⚠ **`.contentShape` 가 없으면 글자만 눌린다** — `minHeight 52` 로 생긴 여유와
        // 좌우 여백이 죽는다. `AlarmRow` 에서 같은 증상을 실측으로 확인했다(2026-08-11).
        .contentShape(Rectangle())

        if let onOpen {
            // ⚠ **`Button` 으로 감싸지 말 것 — 안에 '동의 철회' 버튼이 들어 있다.**
            // 중첩 `Button` 은 바깥이 탭을 가져가 **안쪽이 안 눌린다.** 그러면 철회를
            // 눌러도 개인정보 처리방침만 열린다 — 그 액션은 ElevenLabs 보이스와 R2 원본을
            // 지우는 **유일한 진입점**이라, 안 눌리면 사용자가 철회할 방법이 없다.
            // (철회 자체는 확인 알럿을 거치므로 눌리게 만드는 것이 위험을 늘리지 않는다.)
            row.onTapGesture(perform: onOpen)
        } else {
            row
        }
    }

    /// "2026-07-06 04:12:33"(UTC) → "26. 07. 06." (KST 보정, 안드로이드와 같은 표기)
    static func formatConsentDate(_ value: String?) -> String? {
        guard let date = ServerTimestamp.parse(value) else { return nil }
        return date.formatted(consentDateStyle)
    }

    /// 위 표기의 서식 — 한 번만 만든다(예전에는 행을 그릴 때마다 `DateFormatter` 를 새로 만들었다).
    private static let consentDateStyle = Date.VerbatimFormatStyle(
        format: "\(year: .twoDigits). \(month: .twoDigits). \(day: .twoDigits).",
        locale: Locale(identifier: "en_US_POSIX"),
        timeZone: TimeZone(identifier: "Asia/Seoul") ?? .gmt,
        calendar: Calendar(identifier: .gregorian)
    )
}

/// 동의 이력 행과 같은 레이아웃이되, 우측이 날짜·화살표 대신 스위치다(선택 동의 켜고 끄기).
private struct ConsentToggleRow: View {
    @Environment(\.voiceAlarmTheme) private var theme
    let label: LocalizedStringKey
    /// nil = 아직 못 읽음. **false 로 뭉뚱그리지 말 것** — 안 읽힌 값을 '거절' 로 그리면
    /// 동의해 둔 사람에게 꺼진 스위치를 보여주게 된다.
    let agreed: Bool?
    let loadFailed: Bool
    let onRetry: () -> Void
    let onChange: (Bool) -> Void

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .font(theme.typography.bodyLarge)
                    .fontWeight(.semibold)
                    .foregroundStyle(theme.palette.onSurface)
                // 값을 못 읽었으면 'off' 로 오인되지 않게 스위치 대신 다시 시도 줄을 보여준다 — **이름 아래**다
                // (2026-11-09, 오른쪽에 두면 이름이 눌려 두 줄로 감겼다).
                if loadFailed && agreed == nil {
                    Button(String(localized: "불러오지 못했어요 · 다시 시도"), action: onRetry)
                        .font(theme.typography.bodySmall)
                        .buttonStyle(.plain)
                        .foregroundStyle(theme.palette.onSurfaceVariant)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if !(loadFailed && agreed == nil) {
                Toggle("", isOn: Binding(get: { agreed == true }, set: onChange))
                    .labelsHidden()
                    .alarmTalkSwitch()
                    // 로드 전(nil)엔 비활성. 쓰는 동안에도 누를 수 있다 — 마지막 값을 뷰모델이 이어 보낸다(`MarketingConsentNext`).
                    .disabled(agreed == nil)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(minHeight: 52)
    }
}
