import Foundation
import OSLog

/// `AuthViewModel` 이 의존하는 API 시그니처. 단위 테스트에서 mock 으로 주입하기 위해
/// protocol 로 분리한다. `AlarmTalkAPI` 가 conform.
/// MainActor 제약을 두지 않아 `AlarmTalkAPI` (non-isolated) 가 그대로 만족.
/// `Sendable` — MainActor 격리된 호출자가 async 컨텍스트로 self 인스턴스를 캡처할 때
/// race 경고를 피하기 위해. 실제 conformer 인 `AlarmTalkAPI` 는 `@unchecked Sendable`.
protocol AuthAPIProviding: AnyObject, Sendable {
    /// rolling refresh — 새 토큰을 함께 돌려준다(서버 재발급 실패 시 nil).
    func me(token: String) async throws -> (token: String?, user: AuthUser)
    func updateProfile(_ requestBody: UpdateProfileRequest, token: String) async throws -> UpdateProfileResponse
    func requestAccountDeletion(token: String) async throws -> AccountDeletionResponse
    func consentStatus(token: String) async throws -> ConsentStatusResponse
    func recordConsents(_ requestBody: RecordConsentsRequest, token: String) async throws -> RecordConsentsResponse
    func listConsents(token: String) async throws -> ConsentListResponse
    func logout(token: String) async throws
    /// 설치 식별자로 세션을 받는다(`POST /auth/install`) — 첫 실행·세션 만료·데이터 삭제 뒤.
    func installSession(installID: String) async throws -> InstallSessionResponse
    /// 옛 로그인 세션을 익명 계정으로 바꾼다(`POST /auth/install/adopt`) — 업데이트한 첫 실행.
    func adoptInstall(installID: String, token: String) async throws -> AuthSession
}

extension AlarmTalkAPI: AuthAPIProviding {}

@MainActor
final class AuthViewModel: ObservableObject {
    @Published private(set) var session: AuthSession?
    @Published var statusMessage: String? {
        didSet {
            // 새 메시지는 기본이 '안내' 다. 오류 경로는 대입 **직후**
            // `statusIsError = true` 로 표시한다(아래 `failStatus` 헬퍼).
            if statusMessage != oldValue { statusIsError = false }
        }
    }

    /// 지금 `statusMessage` 가 오류인가.
    ///
    /// 안내와 오류를 한 칸에 실으므로 색을 가를 표시가 따로 있어야 한다. 이 칸을 그리던 로그인 화면은 2026-12-30 에
    /// 없앴다 — 지금 사용자에게 보이는 실패는 그 동작의 자리(`actionError`)와 첫 화면(`sessionStartFailure`)이 그린다.
    @Published private(set) var statusIsError = false

    /// 로그인한 동안 실패한 동작 — 그 동작이 있는 자리에 **빨간 글자로** 이유를 그린다(2026-10-29 오너: 알림을 띄우지 않는다).
    /// `statusMessage` 를 그리는 화면은 없다(로그인 화면과 함께 지웠다) — 실패를 거기에만 적으면 아무도 못 보고, 사용자는
    /// 된 줄 안다(마케팅을 끈 줄 아는데 서버는 켜진 채 등). 같은 동작을 다시 시작하면 지운다.
    enum SignedInAction: Equatable {
        case accountDeletion, consent, sensitiveConsent, marketing, withdrawal
    }

    struct SignedInActionError: Equatable {
        let action: SignedInAction
        let message: String
    }

    @Published private(set) var actionError: SignedInActionError?

    /// 그 동작의 마지막 실패 이유. 없으면 nil.
    func actionErrorMessage(for action: SignedInAction) -> String? {
        actionError?.action == action ? actionError?.message : nil
    }

    /// 그 동작의 실패 표시를 내린다 — 다시 시작하거나 그 자리를 닫을 때.
    func clearActionError(_ action: SignedInAction) {
        if actionError?.action == action { actionError = nil }
    }

    private func failAction(_ action: SignedInAction, _ message: String?) {
        failStatus(message)
        actionError = message.map { SignedInActionError(action: action, message: $0) }
    }

    /// 오류 메시지를 세운다. `statusMessage` 에 직접 대입하면 안내로 처리된다.
    func failStatus(_ message: String?) {
        statusMessage = message
        statusIsError = message != nil
    }

    /// 진행 중인 **서버 쪽 로그아웃 뒷정리**. 로그인은 이게 끝난 뒤에 세션을 심는다.
    ///
    /// ⚠ 표시를 지우는 것으로는 **이미 날아간 요청을 취소하지 못한다**(Codex #699 P1).
    /// `/auth/logout` 은 계정 전체의 `token_epoch` 를 올리므로, 그 요청이 처리되는 동안
    /// 새 로그인이 끝나면 **방금 발급받은 세션이 무효가 된다.** 그래서 순서를 세운다.
    private var authServerMutation: Task<Void, Never>?

    /// 앞선 서버 뒷정리가 끝난 뒤에 실행한다.
    private func serializeAuthServerMutation(_ body: @escaping @MainActor () async -> Void) async {
        let previous = authServerMutation
        let current = Task { @MainActor in
            await previous?.value
            await body()
        }
        authServerMutation = current
        await current.value
    }

    /// 화면을 잠그고(`isBusy`) `body` 를 돈다. 이미 잠겨 있으면 돌지 않고 `whenBusy` 를 돌려준다 —
    /// 겹친 두 번째 탭은 버린다.
    private func withBusy<T>(else whenBusy: T, _ body: () async -> T) async -> T {
        guard !isBusy else { return whenBusy }
        isBusy = true
        defer { isBusy = false }
        return await body()
    }

    private func withBusy(_ body: () async -> Void) async {
        await withBusy(else: (), body)
    }

    @Published var isBusy = false
    /// 30일 유예 탈퇴 진행 중 여부. true 면 RootView 가 복구 화면으로 게이팅한다.
    /// `/auth/me` 응답의 `deletion_status == "pending_deletion"` 에서 설정된다.
    /// Android `MainViewModel.pendingDeletion`.
    @Published private(set) var pendingDeletion = false
    /// 복구 전 시작한 /auth/me가 늦게 pending 상태를 되쓰지 못하게 한다.
    private var accountRecoveryRevision: UInt = 0
    /// **필수** 약관 동의가 없어 앱을 못 쓰는 상태인지.
    /// `/user/consents/status` 의 `needs_consent`. Android `MainViewModel.needsConsent`.
    ///
    /// ⚠ 화면을 띄울지는 이 값이 아니라 `showConsentScreen` 으로 판단한다.
    @Published private(set) var needsConsent = false
    /// 서버가 계산해 준 '받을 게 있는가'(선택 유형만 재수집일 때도 true).
    @Published private(set) var consentNeedsCollection = false
    /// 이번 화면에서 받아야 하는 동의 유형. **화면은 이것만 그리고 제출도 이것만 한다.**
    @Published private(set) var consentCollect: [String] = []
    /// `consentCollect` 중 체크 없이 통과하는 유형(선택 동의).
    @Published private(set) var consentOptional: [String] = []
    /// `consentCollect` 중 이미 동의해 둔 유형 — 화면의 초기 체크 상태.
    @Published private(set) var consentPrechecked: [String] = []
    /// 목소리 등록 화면에서 인라인으로 다시 물어야 하는 민감 동의.
    @Published private(set) var consentSensitiveMissing: [String] = []
    /// 개정에 따른 재동의인지(이미 동의한 적 있는 계정). 문구가 달라야 한다.
    @Published private(set) var consentIsReconsent = false
    /// **이 계정의 동의 상태 응답을 실제로 받았는가.** 성공·실패 모두 true 다 —
    /// 못 물어본 것이 기능을 막을 이유는 아니다(네트워크 실패로 영영 false 면 영영 잠긴다).
    ///
    /// ⚠ 이게 없으면 응답 전 `consentSensitiveMissing` 이 빈 배열이라, 가입 때 생체정보를
    /// 거절한 사람에게 **등록 폼의 동의 체크박스가 안 그려진 채** 제출이 열려 403 을 맞는다
    /// (CLAUDE.md 「1회성 오버레이는 확인이 끝난 뒤에만 판단한다」와 같은 형태의 버그).
    /// 계정별 신호이므로 세션 정리에서 되돌린다.
    @Published private(set) var consentStatusChecked = false

    /// 계정 응답(`/auth/me`·로그인·가입)을 세션에 적을 때마다 하나씩 오른다 — **값이 같아도.**
    ///
    /// 계정 설정 받아 적기(`AlarmTalkApp` 의 `accountPromptSettingsKey`)의 축이다. 설정 값만 축으로 두면,
    /// 이 기기의 변경을 올리다 실패한 뒤 서버가 **같은 옛 값**을 다시 줄 때 다시 돌지 않아 밀린 변경이 앱을
    /// 다시 띄울 때까지 올라가지 않는다(Codex #837). 받아 적기는 멱등이라 몇 번 돌아도 된다.
    /// 안드로이드는 세션 저장소의 응답 순번(`AuthSession.accountAnswerSeq` → `accountSettingsReceipt`)이 같은 일을 한다.
    /// 설정 화면도 같은 축을 본다(`SettingsView.PromptObservation`).
    @Published private(set) var accountAnswerRevision = 0

    /// 계정 설정(지역·사주) 올리기가 **끝났을 때** 이미 떠 있던 계정 요청의 마지막 순번. 그 이하의 `/auth/me` 응답은
    /// 올리기 전의 설정을 읽었을 수 있어 **설정만** 지금 세션의 값을 지킨다(Codex #837) — 올리기가 끝나 '안 올라간
    /// 변경' 표시를 내린 뒤라, 그 옛 값을 쓰면 받아 적기가 방금 고른 지역을 되돌린다. 안드로이드
    /// `MainViewModel.promptSettingsAnswerFence`·`fencedAccountSettings` 와 같다.
    private var promptSettingsAnswerFence = 0

    /// 앞 올리기가 도는 사이(`isBusy`) 들어와 받지 못한 계정 설정 올리기가 있었다(Codex #837). 앞 올리기가 끝나면
    /// 밀린 표시를 보고 **한 번 더** 올린다(`retryPendingPromptSettings`) — 안 그러면 그 변경은 다음 계정 응답까지
    /// 기기에만 남는다(그 사이 확인 조회가 부르는 재시도도 같은 `isBusy` 에 막힌다). 안드로이드는 올리기 줄
    /// (`PromptSettingsUploadQueue`)이 같은 일을 한다.
    private var promptSettingsRetryPending = false

    /// **로그인 세션의 번호** — 세션이 끝나거나(`signOut`) 새로 시작될 때(`adoptSignedInSession`)만 오른다.
    ///
    /// 오래 걸린 요청이 응답을 적기 직전에 "내가 보낸 그 세션이 아직인가" 를 가른다(Codex #837 11차). 계정 id 로는
    /// 로그아웃 뒤 **같은 계정**으로 다시 들어온 것을 못 가르고, 토큰으로는 같은 세션 안의 rolling refresh 를 세션
    /// 전환으로 잘못 읽는다. 안드로이드 `AuthSessionStore.sessionGeneration` 과 같은 자리다.
    private var sessionRevision: UInt = 0

    /// **이 계정을 떠나기 시작했다**(명시적 로그아웃·탈퇴). 세션 번호를 곧바로 올려, 떠 있던 계정 설정 올리기의
    /// 응답이 떠나는 계정의 세션·기기 값에 다시 적히지 않게 한다(`updateProfile` 의 `requestSessionRevision`).
    /// ⚠ `signOut` 은 알람 정리를 기다린 **뒤에야** 불린다 — 거기서만 올리면 그 사이(최대 수 초) 도착한 응답이
    /// 통과한다. 안드로이드는 세션을 먼저 비우고(`clear` → 세대) 기기 값을 나중에 지워 같은 창이 없다.
    private func beginLeavingAccount() {
        sessionRevision &+= 1
    }

    /// 계정 요청 하나의 표 — `/auth/me`·로그인을 **보내기 직전에** 뜬다(`beginAccountRequest`).
    struct AccountRequest: Equatable {
        /// 보낸 순서. 늦게 도착한 옛 응답이 새 응답을 덮지 않게 한다.
        let seq: Int
    }

    /// 지금까지 뜬 계정 요청 표의 순번.
    private var accountRequestSeq = 0
    /// 세션에 반영한 가장 새 계정 응답의 순번 — 이보다 먼저 보낸 요청의 응답은 세션을 덮지 않는다.
    private var accountAnswerSeq = 0
    /// 마지막 로그아웃 때까지 뜬 표의 순번 — 이하의 표는 **끝난 로그인**의 요청이다.
    ///
    /// `accountAnswerSeq` 도 로그아웃에서 같은 값으로 앞지르지만, 그 값은 뒤의 응답이 반영될
    /// 때마다 올라가 '더 새 답이 있다' 와 '로그인이 끝났다' 를 가를 수 없다. 응답을 기다리는
    /// 사이 토큰이 바뀐 요청이 **같은 로그인 안의 토큰 회전**인지(`isTokenRolledWithinSignIn`)
    /// 가르는 근거라 따로 둔다.
    private var signedOutRequestSeq = 0

    /// `/auth/me`·로그인을 보내기 **직전에** 표를 뜬다. 보낸 순번을 응답까지 들고 간다.
    /// 세션 밖의 경로(`BillingViewModel` 의 `/auth/me`·결제 전 조회)도 이걸로 표를 받아
    /// `applyFreshPlan` 에 돌려준다 — 한 순번 위에서 누가 더 새 답인지 가른다.
    func beginAccountRequest() -> AccountRequest {
        accountRequestSeq &+= 1
        return AccountRequest(seq: accountRequestSeq)
    }

    /// 이 요청보다 **나중에 보낸** 요청의 응답이 이미 세션에 반영됐는가.
    private func isSuperseded(_ request: AccountRequest) -> Bool {
        request.seq <= accountAnswerSeq
    }

    /// 이 표의 plan 답이 **지금 세션의 짝이거나 그보다 새로운가** — 세션 밖에서 권한 스냅샷에 plan 을
    /// 쓰기 전에 본다(Codex #803). 더 나중에 보낸 요청의 답이 이미 반영됐으면 이 답은 옛 것이라, 세션은
    /// 거절했는데 스냅샷에만 옛 plan 이 남는다 — AlarmKit 예약·백그라운드 판정이 그 스냅샷을 읽어
    /// 결제자를 강등하거나 무료가 된 계정에 유료 목소리를 남긴다.
    /// ⚠ `isSuperseded` 와 경계가 다르다(`>=`): 방금 **자기 답**을 반영했으면 순번이 같아 여전히 최신이다.
    func isPlanAnswerCurrent(_ request: AccountRequest?) -> Bool {
        guard let request else { return true }
        return !isFromEndedSignIn(request) && request.seq >= accountAnswerSeq
    }

    /// 끝난 로그인(로그아웃 전)에 뜬 표인가(`signedOutRequestSeq`).
    private func isFromEndedSignIn(_ request: AccountRequest) -> Bool {
        request.seq <= signedOutRequestSeq
    }

    /// 성공한 계정 응답을 적는다 — 세션에 반영했으면 순번을 올린다. 더 새 답이 이미 반영돼 건너뛰었어도
    /// 응답이 왔다는 사실은 같아 `accountAnswerRevision` 은 오른다(계정 설정 받아 적기가 다시 돈다 — 멱등).
    ///
    /// ⚠ **plan 이 세션에 반영된 뒤에** 부른다.
    private func recordAccountAnswer(_ request: AccountRequest) {
        if request.seq > accountAnswerSeq { accountAnswerSeq = request.seq }
        accountAnswerRevision &+= 1
    }

    /// 동의 화면을 띄워야 하는가.
    ///
    /// ⚠ **`needsConsent` 만 보면 안 된다.** 선택 유형만 재수집하는 경우
    /// (`collect == ["marketing"]`) `needsConsent` 는 false 라 화면이 영영 안 뜬다.
    /// 반대로 이 값을 보지 않고 크롬(하단바·FAB)을 그리면 동의 화면 **아래에** 탭이 남아
    /// 수집이 끝나기 전에 다른 화면으로 샐 수 있다(Android Codex #660 과 같은 판단).
    var showConsentScreen: Bool {
        needsConsent || consentNeedsCollection || !consentCollect.isEmpty
    }

    /// **이 앱 버전이 화면에 그릴 수 있는** 동의 유형 전부.
    ///
    /// 서버가 새 유형을 먼저 추가하고 구버전 앱이 살아 있는 구간이 있다. 그때 화면이 그리지
    /// 못한 유형을 '체크됨' 으로 취급하면 **사용자가 본 적 없는 동의가 기록된다** — 동의
    /// 기록의 신뢰성이 통째로 무너지는 종류의 버그다. 모르는 유형은 제출에서 빼고,
    /// 그게 필수면 화면이 CTA 를 막는다.
    static let knownConsentTypes: Set<String> = [
        "terms", "privacy", "age14", "marketing", "voice_biometric", "overseas_transfer",
    ]

    /// status 응답을 못 받았을 때의 폴백(가입 필수 4종).
    static let signupRequiredConsentTypes = ["age14", "terms", "privacy", "overseas_transfer"]

    /// 목소리/TTS 라우트가 그 자리에서 요구하는 민감 동의. 가입 게이트와 별개다.
    static let sensitiveConsentTypes: Set<String> = ["voice_biometric", "overseas_transfer"]

    /// 목소리를 만들려는 순간에 받아야 하는 민감 동의 요청.
    struct SensitiveConsentRequest: Identifiable, Equatable {
        let id = UUID()
        /// 이번에 받을 유형. 서버가 지목한 것만 담는다 — 이미 유효한 동의를 다시 묻지 않는다.
        var types: [String]
        /// 동의 직후 목소리 등록이 이어지는가. **문맥은 '무엇을 묻는가' 가 아니라 '동의 직후
        /// 무엇을 하는가' 로 정한다** — 묻는 항목으로 문맥을 파생하면, 국외 이전만 빠진
        /// 상태에서 TTS 문구가 떠서 사용자는 '문구 생성 동의' 인 줄 알고 눌렀는데 실제로는
        /// 녹음이 올라가고 클론이 만들어진다.
        var registeringVoice: Bool = false
    }

    /// 떠 있어야 하는 민감 동의 시트. nil 이면 없음.
    @Published var pendingSensitiveConsent: SensitiveConsentRequest?
    /// 마지막으로 **동의해서** 닫힌 시트 요청 — 등록 화면이 이어서 만들지를 이것으로 가른다(그냥 닫은 것과 구별).
    @Published private(set) var agreedSensitiveConsentRequestID: UUID?

    /// 동의 상태 조회의 **세대**. 늦게 도착한 앞선 응답이 최신 상태를 덮는 것을 막는다.
    ///
    /// ⚠ 계정만 보는 것으로는 부족하다(Codex #703 P2). 같은 계정에서 조회가 겹치는 경로가
    /// 실제로 있다 — 로그인 직후 조회와 전경 복귀 조회, 그리고 **동의 제출과 경합하는**
    /// 조회. 먼저 떠난 요청이 '아직 받을 게 있다' 를 읽고 뒤늦게 돌아오면, 이미 다 받은
    /// 상태를 덮어 **동의 화면이 다시 열리거나 이미 기록한 생체정보 동의를 또 묻는다.**
    private var consentStatusRevision = 0

    /// 지금 날아가고 있는 동의 상태 응답을 **전부 무효화**한다. 동의를 기록해 상태가 바뀐
    /// 직후에 부른다 — 그 전에 떠난 조회의 답은 이미 낡았다.
    private func invalidateInFlightConsentStatus(clearGateRequest: Bool = false) {
        consentStatusRevision &+= 1
        consentGateRefreshInFlight = nil
        if clearGateRequest {
            consentGatePendingUserID = nil
        } else if consentGatePendingUserID != nil {
            // 민감 동의 제출만으로 일반 동의 403이 해결되지는 않는다.
            Task { @MainActor in await checkConsentStatus() }
        }
    }

    /// 403 뒤 정확한 동의 목록을 묻는 조회가 떠 있는가 — 403 이 여러 요청에서 한꺼번에 와도 한 번만 묻는다.
    private var consentGateRefreshInFlight: (userID: String, id: UUID)?
    /// 요청 세대가 바뀌어도 성공 응답·일반 동의 제출·계정 종료 전까지 403 안내 책임을 유지한다.
    private var consentGatePendingUserID: String?


    /// 목소리 등록처럼 **곧 시작할 동작**이 요구하는 민감 동의를 선제적으로 받는다.
    ///
    /// ⚠ 이걸 두는 이유: 예전에는 `SensitiveConsentRequest` 를 만드는 곳이 403 핸들러
    /// 하나뿐이라 `registeringVoice` 가 **항상 false** 였다. 그래서 등록 화면의 인라인
    /// 체크박스가 덮지 않는 유형(예: 국외 이전)이 남아 있으면, 녹음을 다 올린 **뒤에야**
    /// 403 으로 시트가 뜨고 그 시트는 TTS 카피를 보여 줬다 — 사용자는 '문구 생성 동의' 인
    /// 줄 알고 누르는데 실제로는 목소리가 만들어진다. 안드로이드는 업로드 전에
    /// `pendingSensitiveConsent` 를 세운다(`MainViewModelVoiceActions.createVoiceProfiles`).
    ///
    /// 이미 유효한 동의는 서버 `sensitive_missing` 에서 빠지므로 여기 담기지 않는다 —
    /// **한 번 받은 동의를 다시 묻지 않는다**(`docs/spec/consent.md`).
    /// - Returns: 호출자가 **자기 동작을 그대로 이어서 해도 되는가**. false 면 멈춰야 한다 —
    ///   시트가 떴거나 업데이트 게이트로 보냈다는 뜻이다. 멈춘 동작을 나중에 이어받을지는
    ///   호출자가 정한다(`pendingSensitiveConsent` 가 떠 있으면 이어받을 수 있다).
    @discardableResult
    func requestSensitiveConsent(types: [String], registeringVoice: Bool) -> Bool {
        let wanted = types.filter { Self.sensitiveConsentTypes.contains($0) }
        // ⚠ **모르는 유형을 조용히 버리지 않는다**(Codex #703 P2). 이 앱으로 받을 방법이
        // 없는 동의를 그냥 지나가면, 호출자는 '시트를 띄웠다' 고 믿고 자기 동작을 멈추는데
        // 화면에는 아무것도 뜨지 않는다 — 등록 버튼을 눌러도 **아무 일도 일어나지 않는다.**
        // 받을 방법이 없다는 사실을 말해 주는 자리는 업데이트 안내다.
        if wanted.count != types.count {
            consentUnsupported = true
            return false
        }
        // 받을 것이 없으면 막지 않는다.
        guard !wanted.isEmpty else { return true }
        // 이미 시트가 떠 있으면 그것이 이 유형들을 덮는다 — 겹쳐 띄우지 않는다.
        guard pendingSensitiveConsent == nil else { return false }
        pendingSensitiveConsent = SensitiveConsentRequest(types: wanted, registeringVoice: registeringVoice)
        return false
    }
    /// 설정 화면의 마케팅(광고성 정보 수신) 동의 토글 상태. `loadMarketingConsent` 로 채운다.
    /// **nil = 아직 서버에서 못 읽음** — 그동안 스위치는 비활성이다. false 로 시작하면 동의한 사람에게
    /// '꺼짐' 을 그리고 눌리기까지 한다. Android `MainViewModel.marketingConsentAgreed`.
    @Published private(set) var marketingConsentAgreed: Bool?
    /// 마케팅 동의 쓰기가 도는 중. **화면이 아니라 뷰모델이 든다**: 화면 상태는 나갔다 들어오면 새로 만들어져, 앞 쓰기가 도는
    /// 중에 또 보낸 쓰기와 겹쳐 서버에 늦게 닿은 쪽이 이긴다. 스위치는 잠그지 않는다 — 그동안 누른 값은
    /// `pendingMarketingConsent` 에 두었다가 쓰기가 끝나면 이어 보낸다(안드로이드와 같다, 2026-10-29).
    @Published private(set) var marketingConsentWriteInFlight = false
    /// 쓰는 동안 마지막으로 누른 값 — 쓰기가 끝나면 서버 값과 다를 때만 이어 보낸다(`MarketingConsentNext`).
    private var pendingMarketingConsent: Bool?
    /// 마케팅 동의 조회 세대. 토글·계정 정리가 올려, 그 전에 떠난 조회의 답이 방금 누른 값을 덮지 못하게 한다.
    /// Android `MainViewModel.marketingConsentLoadGeneration`.
    private var marketingConsentGeneration = 0
    /// 마케팅 동의 상태 로드가 실패했는지. true 면 UI 가 재시도 안내를 노출할 수 있다.
    /// Android `MainViewModel.marketingConsentLoadFailed`.
    @Published private(set) var marketingConsentLoadFailed = false
    /// 서버가 이 빌드보다 새 법무 문서를 게시 중이라 동의를 기록할 수 없는 상태.
    /// true 면 UI 가 업데이트 안내로 게이팅한다. Android `MainViewModel.consentUnsupported`.
    @Published private(set) var consentUnsupported = false

    private let api: AuthAPIProviding
    /// 설치 식별자로 세션을 받지 못한 실패를 올리는 자리 — 기본은 `AlarmTalkLog.reportError`. 유닛 테스트는 Sentry 를 켜지
    /// 않으므로 이 자리를 주입해 무엇이 올라갔는지 본다(`UsageEventUploader.flush` 의 `reportFailure` 와 같은 모양).
    ///
    /// ⚠ **호출부에서 거르지 말 것.** 취소·일시적 네트워크·401 을 브레드크럼으로 내리는 판정은 그 함수 한 곳이다
    /// (`AlarmTalkLog.handledFailureCategory`, `docs/spec/error-codes.md` §3).
    private let reportFailure: (String, Error) -> Void
    private let accessSnapshotStore: AccessSnapshotStore
    /// 모든 API 요청이 401 을 받으면 `AlarmTalkAPI` 가 쏘는 세션 만료 알림의 옵저버 토큰 — 받으면 같은 설치 식별자로 조용히
    /// 세션을 다시 받는다(`recoverSession`). `addObserver(forName:object:queue:using:)` 가 돌려준 토큰이라 deinit 에서
    /// 명시 해제한다. `nonisolated(unsafe)` — init/deinit 밖에서 건드리지 않는다.
    private nonisolated(unsafe) var unauthorizedObserver: NSObjectProtocol?
    /// 데이터 라우트가 403 CONSENT_REQUIRED 를 받으면 `AlarmTalkAPI` 가 쏘는 알림의 옵저버.
    /// 세션은 유지하되 동의 화면으로 게이팅하기 위해 `needsConsent=true` 로 둔다.
    private nonisolated(unsafe) var consentRequiredObserver: NSObjectProtocol?
    private nonisolated(unsafe) var accountPendingDeletionObserver: NSObjectProtocol?
    /// 진행 중인 탈퇴 유예 떠나기(그 세션의 토큰과 작업) — 겹쳐 들어온 호출이 이 작업이 끝날 때까지 기다린다.
    private var pendingDeletionLeave: (token: String, task: Task<Void, Never>)?
    /// 진행 중인 세션 받기(첫 실행·데이터 삭제 뒤 — 세션이 없을 때). 겹쳐 들어온 호출은 이 작업을 기다린다(`ensureSession`).
    private var sessionStartTask: Task<Void, Never>?
    /// 진행 중인 세션 되찾기(그 401 을 받은 토큰과 작업). 연발 401 이 설치 요청을 여럿 띄우지 않게 한다(`recoverSession`).
    private var sessionRecovery: (token: String, task: Task<Void, Never>)?

    /// 세션이 없는데 받지 못했다 — 첫 화면이 이 문장과 '다시 시도' 를 그린다(`SessionStartView`). nil 이면 받는 중이거나 받았다.
    /// ⚠ **막다른 화면을 만들지 말 것.** 오프라인·서버 점검이면 이 값이 서고, 다시 시도가 같은 요청을 다시 보낸다.
    @Published private(set) var sessionStartFailure: String?
    /// 데이터 삭제 뒤 처음부터 다시 시작한다는 안내 — 첫 화면·동의 확인·동의 화면이 위쪽 토스트로 띄운다(`RootView`).
    /// `statusMessage` 와 따로 둔다: 그 값은 다른 실패도 적어서 동의 화면에 옛 문장이 뜰 수 있다.
    @Published var accountResetNotice: String?
    /// 세션을 받는 중 — 첫 화면의 '다시 시도' 버튼이 스피너를 그린다.
    @Published private(set) var isStartingSession = false

    init(
        api: AuthAPIProviding = AlarmTalkAPI.shared,
        accessSnapshotStore: AccessSnapshotStore = AccessSnapshotStore(),
        reportFailure: @escaping (String, Error) -> Void = { AlarmTalkLog.reportError($0, error: $1) }
    ) {
        self.api = api
        self.reportFailure = reportFailure
        self.accessSnapshotStore = accessSnapshotStore
        // ⚠ **읽기 전에** 판정한다 — 새로 깐 앱이 옛 키체인 세션을 물고 뜨지 않게.
        KeychainStore.clearSessionIfFreshInstall()
        session = KeychainStore.readSession()
        #if DEBUG
        // 화면 확인 모드(-UIPreviewSeed)에서는 여기서 바로 세션을 심는다. 뷰의 `.task`
        // 에서 심으면 게이트 판정과 경쟁해 어떤 실행에서는 랜딩이 그대로 남는다.
        if UIPreviewSeed.isEnabled {
            let seeded = UIPreviewSeed.makeSession()
            UIPreviewSeed.markGatesPassed(userID: seeded.user.id)
            session = seeded
            // 서버가 없으니 동의 확인이 60초 타임아웃까지 매달린다 — 화면 확인 모드에서는
            // 그 사이 로딩 게이트가 화면을 덮어 아무것도 못 본다.
            consentStatusChecked = true
            if let items = UIPreviewSeed.consentSheetItems {
                pendingSensitiveConsent = SensitiveConsentRequest(types: items, registeringVoice: true)
            }
        }
        #endif

        // 모든 API 요청 레이어가 401 을 받으면 같은 설치 식별자로 세션을 다시 받는다. `AlarmTalkAPI` 가
        // 디바운스(연발 401 → 1회) 후 알림을 쏘고, 여기서 main actor 로 받는다.
        unauthorizedObserver = NotificationCenter.default.addObserver(
            forName: AlarmTalkAPI.unauthorizedNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            let failedToken = note.userInfo?[AlarmTalkAPI.unauthorizedTokenKey] as? String
            Task { @MainActor [weak self] in
                self?.handleUnauthorized(failedToken: failedToken)
            }
        }

        // 어느 요청이든 403 ACCOUNT_PENDING_DELETION 이면(다른 기기의 탈퇴 신청) 그 세션이면 알람까지 끄고 떠난다.
        accountPendingDeletionObserver = NotificationCenter.default.addObserver(
            forName: AlarmTalkAPI.accountPendingDeletionNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let failedToken = note.userInfo?[AlarmTalkAPI.unauthorizedTokenKey] as? String else { return }
            Task { @MainActor [weak self] in
                await self?.leaveAccountForPendingDeletion(token: failedToken)
            }
        }

        // 데이터 라우트가 403 CONSENT_REQUIRED 를 받으면 동의 화면으로 게이팅한다.
        // 세션은 유지하므로 signOut 이 아니라 needsConsent 만 올린다(재기록 후 재시도).
        consentRequiredObserver = NotificationCenter.default.addObserver(
            forName: AlarmTalkAPI.consentRequiredNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            let consent = note.userInfo?[AlarmTalkAPI.consentRequiredTypeKey] as? String
            Task { @MainActor [weak self] in
                self?.handleConsentRequired(consent: consent)
            }
        }
    }

    deinit {
        // nonisolated deinit — main-actor isolated property 에는 접근하지 않는다.
        // 옵저버 토큰은 nonisolated(unsafe) 라 안전하게 읽을 수 있다.
        if let token = unauthorizedObserver {
            NotificationCenter.default.removeObserver(token)
        }
        if let token = consentRequiredObserver {
            NotificationCenter.default.removeObserver(token)
        }
        if let token = accountPendingDeletionObserver {
            NotificationCenter.default.removeObserver(token)
        }
    }

    var token: String? {
        session?.token
    }

    var isAuthenticated: Bool {
        session != nil
    }

    /// 키체인에 저장된 세션을 **네트워크 없이 즉시** 채택한다.
    ///
    /// ⚠ 백그라운드로 깨어난 실행(푸시·BGTask)에는 화면이 없어 `restoreSession()` 이 돌지
    /// 않는다. 그때 세션이 nil 이면 목록을 새로 받을 토큰이 없어 **푸시가 와도 아무 일도
    /// 안 일어난다**(2026-08-18 Codex #697 P1). 키체인 읽기는 동기라 launch 에서 부를 수 있다.
    func adoptStoredSessionIfNeeded() {
        guard session == nil, let saved = KeychainStore.readSession() else { return }
        session = saved
    }

    func absorbStoredSession(from previousToken: String) {
        guard let current = session, current.token == previousToken,
              !PendingSignOutStore.isPending(current.user.id),
              let stored = KeychainStore.readSession(), stored.user.id == current.user.id else { return }
        session = stored
    }

    /// 앱 시작의 세션 확정 — 로그인 화면이 없다(`docs/spec/session-and-auth.md` 「로그인 없음」).
    ///
    /// - 저장된 세션이 없다(새로 깐 앱·데이터 삭제 뒤) → 설치 식별자로 새 익명 계정을 받는다(`ensureSession`).
    /// - 저장된 세션이 이 설치에 붙어 있다 → 지금처럼 계정 확인(`refreshUser`)·동의 확인.
    /// - 저장된 세션이 **업데이트 전의 로그인 세션**이다 → 먼저 익명 계정으로 바꾼다(`adoptLegacySession`).
    ///
    /// ⚠ 동의 확인은 세션이 정해진 **뒤에** 한다 — 동의 화면은 `consentStatusChecked` 가 올 때까지 뜨지 않는다
    /// (`docs/spec/gates-and-overlays.md`).
    /// **유닛 테스트 호스트로 뜬 앱은 스스로 계정을 받지 않는다.** 테스트는 TEST_HOST 로 이 앱을 띄우는데, 그 앱이 시작하자마자
    /// `/auth/install` 을 부르면 테스트를 돌릴 때마다 dev 서버에 익명 계정이 하나씩 쌓인다(세션이 비어 있으니 매번 새 계정이다).
    /// 테스트는 `restoreSession`·`ensureSession` 을 직접 부르므로 이 판정은 앱의 자동 시작 자리에서만 본다.
    static var startsSessionAutomatically: Bool { !TestIsolation.isRunningUnitTests }

    func restoreSession() async {
        // 화면 확인 모드는 init 이 심은 가짜 세션으로 서버 없이 돈다.
        if UIPreviewSeed.isEnabled { return }
        guard let saved = KeychainStore.readSession() else {
            await ensureSession()
            return
        }
        if session == nil { session = saved }
        if !InstallIdentity.isLinked(userID: saved.user.id) {
            await adoptLegacySession()
        }
        guard session != nil else {
            await ensureSession()
            return
        }
        await refreshUser()
        await checkConsentStatus()
    }

    /// **세션이 없으면 설치 식별자로 받는다** — 첫 실행·데이터 삭제 뒤의 유일한 입구다. 겹쳐 부르면 하나만 돈다.
    ///
    /// 첫 화면(`SessionStartView`)이 나타날 때·'다시 시도' 를 누를 때, 그리고 앱 시작(`restoreSession`)이 부른다. 실패하면
    /// `sessionStartFailure` 를 세운다 — 그 화면이 이유와 '다시 시도' 를 그린다(막다른 화면이 없다).
    func ensureSession() async {
        if let running = sessionStartTask {
            await running.value
            return
        }
        guard session == nil, !UIPreviewSeed.isEnabled else { return }
        let task = Task<Void, Never> { @MainActor in
            await self.performEnsureSession()
        }
        sessionStartTask = task
        isStartingSession = true
        await task.value
        sessionStartTask = nil
        isStartingSession = false
    }

    /// ⚠ 실패 문장은 다시 시도하는 동안에도 남긴다 — 지우면 '다시 시도' 를 누르는 순간 화면이 스피너로 바뀌었다가 같은 실패로
    /// 돌아와 깜박인다. 받으면 `adoptInstalledSession` 이 지운다.
    private func performEnsureSession() async {
        guard session == nil else { return }
        guard let installID = InstallIdentity.ensure() else {
            sessionStartFailure = Self.sessionStartFailedMessage
            return
        }
        let accountRequest = beginAccountRequest()
        do {
            let response = try await serializedInstallRequest { api in try await api.installSession(installID: installID) }
            // 기다리는 사이 다른 경로가 세션을 세웠으면(같은 요청의 다른 입구) 그 세션을 둔다.
            guard session == nil else { return }
            await adoptInstalledSession(
                response.session,
                created: response.created == true,
                accountRequest: accountRequest,
                method: "install",
                previousUserID: nil
            )
            await checkConsentStatus()
        } catch {
            guard session == nil else { return }
            reportFailure("Install session failed", error)
            sessionStartFailure = APIErrorMessages.message(for: error, fallback: Self.sessionStartFailedMessage)
        }
    }

    /// 세션을 받지 못했을 때의 기본 문장 — 안드로이드 `install_session_failed` 와 같다.
    static var sessionStartFailedMessage: String {
        String(localized: "시작하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.")
    }

    /// **업데이트 전의 로그인 세션을 익명 계정으로 바꾼다**(`POST /auth/install/adopt`). 계정 id·목소리·동의·한도는 그대로이고
    /// 서버가 로그인 정보와 애플·카카오 연결을 지운다. 성공하면 받은 토큰으로 세션을 갈아 끼운다(기기의 이메일도 함께 빠진다 —
    /// `AuthUser` 에 그 칸이 없다).
    ///
    /// - 409 `INSTALL_ALREADY_LINKED`·400 `INSTALL_ID_INVALID` → `/auth/install` 로 다시 받는다(400 이면 식별자를 새로 만든다).
    /// - 401(옛 토큰이 이미 죽었다) → 통신 계층이 알린 401 과 같은 되찾기(`recoverSession`)로 간다.
    /// - 네트워크·5xx → 옛 세션 그대로 쓴다(토큰은 아직 살아 있다). 다음 실행이 다시 바꾼다.
    private func adoptLegacySession() async {
        guard let legacy = session, let installID = InstallIdentity.ensure() else { return }
        let accountRequest = beginAccountRequest()
        do {
            let adopted = try await serializedInstallRequest { api in
                try await api.adoptInstall(installID: installID, token: legacy.token)
            }
            guard session?.token == legacy.token else { return }
            await adoptInstalledSession(
                adopted,
                created: false,
                accountRequest: accountRequest,
                method: "install_adopt",
                previousUserID: legacy.user.id
            )
        } catch let apiError as APIError {
            guard session?.token == legacy.token else { return }
            switch apiError {
            case .server(let status, _, let code)
                where (status == 409 && code == "INSTALL_ALREADY_LINKED") || (status == 400 && code == "INSTALL_ID_INVALID"):
                await recoverSession(from: legacy.token, resetInstallID: code == "INSTALL_ID_INVALID")
            case .server(let status, _, _) where status == 401:
                await recoverSession(from: legacy.token)
            default:
                reportFailure("Install adopt failed", apiError)
            }
        } catch {
            reportFailure("Install adopt failed", error)
        }
    }

    /// **세션을 잃었을 때 같은 설치 식별자로 조용히 다시 받는다**(401·`TOKEN_REVOKED`·`AUTH_USER_NOT_FOUND`). 화면은 그대로다.
    /// 계정이 파기됐으면 서버가 새 익명 계정을 주고 — 이 기기의 알람을 그 계정으로 옮긴 뒤 약관 동의부터 다시 받는다.
    ///
    /// ⚠ **그 토큰이 지금 세션의 것일 때만** 돈다 — 늦게 온 옛 토큰의 401 이 방금 받은 세션을 갈아 끼우지 않게(코덱스 #734 4차).
    /// 연발 401 은 토큰별로 하나로 모은다. 실패(오프라인·5xx)하면 죽은 세션을 그대로 둔다 — 다음 401·전경 복귀가 다시 시도한다.
    /// 세션을 비우면 첫 화면으로 튕기는데, 사용자가 할 수 있는 일이 없다.
    ///
    /// - Parameter resetInstallID: 서버가 식별자 형식을 거절했을 때(`INSTALL_ID_INVALID`)만 — 새 식별자로 받는다.
    func recoverSession(from failedToken: String, resetInstallID: Bool = false) async {
        guard let current = session, current.token == failedToken else { return }
        if UIPreviewSeed.isEnabled { return }
        if let running = sessionRecovery, running.token == failedToken {
            await running.task.value
            return
        }
        let task = Task<Void, Never> { @MainActor in
            await self.performRecoverSession(from: failedToken, resetInstallID: resetInstallID)
        }
        sessionRecovery = (failedToken, task)
        await task.value
        if sessionRecovery?.token == failedToken { sessionRecovery = nil }
    }

    private func performRecoverSession(from failedToken: String, resetInstallID: Bool) async {
        guard let previous = session, previous.token == failedToken else { return }
        if resetInstallID { InstallIdentity.reset() }
        guard let installID = InstallIdentity.ensure() else { return }
        let accountRequest = beginAccountRequest()
        do {
            let response = try await serializedInstallRequest { api in try await api.installSession(installID: installID) }
            guard session?.token == failedToken else { return }
            await adoptInstalledSession(
                response.session,
                created: response.created == true,
                accountRequest: accountRequest,
                method: "install",
                previousUserID: previous.user.id
            )
            await checkConsentStatus()
        } catch {
            reportFailure("Install session recovery failed", error)
        }
    }

    /// **구매 복원이 결제한 계정을 데려왔다**(`account_moved`) — 서버가 이 설치를 그 계정으로 옮기고 준 세션으로 갈아 끼운 뒤
    /// 화면을 다시 불러온다(계정 id 가 바뀌어 계정별 `.task` 가 다시 돈다). `SubscriptionManager.onAccountMoved` 가 부른다.
    ///
    /// - Parameter sentWith: 그 결제 확정을 보낸 토큰 — 그 사이 세션이 바뀌었으면 아무것도 하지 않는다.
    func adoptMovedAccount(_ moved: AuthSession, sentWith token: String) async {
        guard let previous = session, previous.token == token, moved.token != token else { return }
        let accountRequest = beginAccountRequest()
        await adoptInstalledSession(
            moved,
            created: false,
            accountRequest: accountRequest,
            method: "account_move",
            previousUserID: previous.user.id
        )
        await refreshUser()
        await checkConsentStatus()
    }

    /// 설치 요청(`/auth/install`·adopt)을 서버 쪽 뒷정리와 한 줄로 보낸다 — 끝내지 못한 옛 로그아웃의 `/auth/logout` 이 그 사이
    /// `token_epoch` 를 올려 방금 받은 토큰을 죽이지 않게(`authServerMutation` 주석).
    private func serializedInstallRequest<T>(
        _ body: @escaping @MainActor (AuthAPIProviding) async throws -> T
    ) async throws -> T {
        var outcome: Result<T, Error> = .failure(CancellationError())
        let api = self.api
        await serializeAuthServerMutation {
            do { outcome = .success(try await body(api)) } catch { outcome = .failure(error) }
        }
        return try outcome.get()
    }

    /// 동의 기록은 잠깐 끊긴 네트워크·서버 오류에 **두 번 더** 보낸다(2026-11-16 오너 "되도록 해줘야지"). 버튼은 그동안
    /// '처리 중…' 이다. 기록은 누적이라(유형·버전·동의 여부·시각) 앞 요청이 실제로는 들어갔어도 한 줄 더 남을 뿐이다.
    /// 4xx(버전 불일치·검증 실패·한도)는 다시 보내도 같은 답이라 곧바로 돌려준다. 세 번 다 실패해야 문장을 띄운다.
    /// Android `MainViewModelAuthActions.recordConsentsRetrying` 과 같다.
    private func recordConsentsRetrying(_ request: RecordConsentsRequest, token: String) async throws -> RecordConsentsResponse {
        var attempt = 0
        while true {
            do {
                return try await api.recordConsents(request, token: token)
            } catch {
                attempt += 1
                guard attempt < Self.consentSubmitAttempts, Self.isTransientConsentFailure(error) else { throw error }
                try await Task.sleep(nanoseconds: UInt64(attempt) * 1_000_000_000)
            }
        }
    }

    /// 첫 시도를 합쳐 세 번 보낸다(기다림 1초·2초).
    static let consentSubmitAttempts = 3

    /// 다시 보낼 만한 실패인가 — 응답이 없었거나(연결 끊김·시간 초과) 서버 오류(5xx). 4xx 는 같은 답이 다시 온다.
    nonisolated static func isTransientConsentFailure(_ error: Error) -> Bool {
        if let apiError = error as? APIError, case .server(let status, _, _) = apiError { return status >= 500 }
        return error is URLError
    }

    /// 세션을 메모리에 반영하고 Keychain 에도 남긴다.
    ///
    /// ⚠ **Keychain 쓰기 실패로 세션 반영을 통째로 버리지 말 것.** 예전에는
    /// `try KeychainStore.saveSession(...)` 이 던지면 그 아래 `session = nextSession`
    /// 이 실행되지 않아 **로그인·토큰 갱신 결과가 메모리에서도 사라졌다.**
    /// 특히 `refreshUser` 의 rolling refresh 가 이 경로라, 기기가 잠겨 있거나 Keychain 이
    /// 일시적으로 실패하는 순간마다 새 토큰이 버려졌다 — 그 상태가 이어지면 최초 발급
    /// 토큰이 90일 뒤 죽고 조용히 로그아웃된다(그게 rolling refresh 를 넣은 이유다).
    ///
    /// 저장에 실패하면 잃는 것은 **앱을 껐다 켰을 때의 자동 로그인**뿐이다. 그건
    /// 다시 로그인하면 되지만, 갱신 자체를 버리면 되돌릴 방법이 없다.
    private static let keychainLogger = Logger(
        subsystem: "com.alarmtalk.app",
        category: "AuthSessionPersistence"
    )

    /// 설치 식별자로 받은 세션을 확정한다 — 새 익명 계정·옛 로그인 계정 바꾸기·세션 되찾기·구매 복원의 계정 이동이 같은 순서를 쓴다.
    ///
    /// ⚠ **계정이 바뀌었으면 세션을 공개하기 전에 이 기기의 알람을 새 계정으로 옮긴다.** 로그인이 없으니 알람의 주인은 이 기기를
    /// 쓰는 사람 하나다 — 옮기지 않으면 소유자 필터가 알람을 감추고, 계정이 바뀐 직후의 정리(`cancelScheduledAlarmsNotOwnedBy`)가
    /// 예약을 내린다. 안드로이드 `AlarmRepository.transferAlarmOwnership` 의 짝이다.
    /// ⚠ **세션을 공개하기 전에 자동 만료 계정의 옛 행을 확정한다**(Codex #699 — 업데이트 전 버전이 남긴 `SessionExpiryStore`).
    /// ⚠ **그 계정의 미완 로그아웃은 무효다**(Codex #699 P1). 남겨 두면 뒷정리가 `/auth/logout` 으로 `token_epoch` 를 올려
    /// 방금 받은 세션까지 죽인다.
    /// - Parameter created: 이번에 익명 계정을 새로 만들었는가 — 동의 조회가 실패해도 가입 필수 동의를 받는다(받은 적이 없다).
    /// - Parameter method: `auth_result` 기록용 코드(`install`·`install_adopt`·`account_move`).
    /// - Parameter previousUserID: 바로 전 세션의 계정. 다르면 계정이 바뀐 것이다.
    private func adoptInstalledSession(
        _ nextSession: AuthSession,
        created: Bool,
        accountRequest: AccountRequest,
        method: String,
        previousUserID: String?
    ) async {
        PendingSignOutStore.clear(nextSession.user.id)
        if await claimAlarmsForExpiredOwnerBeforeSignIn() {
            SessionExpiryStore.clear()
        }
        if let previousUserID = previousUserID?.nilIfBlank, previousUserID != nextSession.user.id {
            await onAccountReplacedTransferAlarms(previousUserID, nextSession.user.id)
            // 앞 계정의 화면 상태(동의·마케팅·떠 있는 요청)를 새 계정에 남기지 않는다 — 세션은 지우지 않고 곧바로 갈아 끼운다.
            resetUserScopedState(message: nil)
        }
        InstallIdentity.markLinked(userID: nextSession.user.id)
        sessionStartFailure = nil
        // 새 세션이다 — 앞 세션에 보낸 요청의 응답은 이 세션에 적지 않는다(`sessionRevision`).
        sessionRevision &+= 1
        persistSession(nextSession)
        recordAccountAnswer(accountRequest)
        if created {
            // 새 계정은 동의한 적이 없다 — 동의 조회가 실패해도 가입 필수 동의로 화면을 연다(`checkConsentStatus` 의 실패 갈래).
            consentGatePendingUserID = nextSession.user.id
        }
        // 세션 결과(`docs/spec/usage-events.md` §7.1). 신규 계정은 동의 전이라 서버가 버린다.
        UsageEventQueue.shared.record(
            .authResult,
            props: UsageEventProps(outcome: .success, method: method),
            userID: nextSession.user.id
        )
    }

    /// 설치가 다른 계정의 세션을 받았을 때 이 기기의 알람을 그 계정으로 옮기는 훅(앞 계정, 새 계정). launch 에서 꽂는다
    /// (`PushAppDelegate`) — 저장소 로드를 기다리고, 못 기다렸으면 표시(`AlarmOwnerTransferStore`)를 남겨 로드 뒤에 옮긴다.
    var onAccountReplacedTransferAlarms: @MainActor (String, String) async -> Void = { _, _ in }

    /// 데이터 삭제·탈퇴 유예 계정 떠나기 뒤 이 기기의 알람을 **모두 지우는** 훅 — 예약은 그 전에 끊는다
    /// (`onLeaveAccountStopAlarms`). launch 에서 꽂는다. 안드로이드 `AlarmRepository.deleteAllAlarmsOnAccountReset` 의 짝.
    var onAccountResetDeleteAlarms: @MainActor () async -> Void = {}

    private func persistSession(_ nextSession: AuthSession) {
        let previous = session
        do {
            try KeychainStore.saveSession(nextSession)
        } catch {
            Self.keychainLogger.error("Failed to persist session to Keychain: \(String(describing: error), privacy: .public)")
        }
        session = nextSession
        recordPlanChangeIfNeeded(from: previous, to: nextSession)
    }

    /// 앱이 본 플랜이 **같은 계정에서 실제로 바뀌었을 때만** 적는다(`entitlement_changed` —
    /// `docs/spec/usage-events.md` §7.1). 로그인·계정 전환은 바뀐 것이 아니다. 권한 출처(결제·체험·관리자 지급)는
    /// 서버가 받는 순간 찍는다 — 앱은 앞뒤 플랜만 싣는다. 모든 세션 쓰기가 이 함수를 지나므로 여기 한 곳이다.
    private func recordPlanChangeIfNeeded(from previous: AuthSession?, to next: AuthSession) {
        guard let previous, previous.user.id == next.user.id,
              previous.user.plan != next.user.plan else { return }
        UsageEventQueue.shared.record(
            .entitlementChanged,
            props: UsageEventProps(fromPlan: previous.user.plan, toPlan: next.user.plan),
            userID: next.user.id
        )
    }

    /// 다른 경로(`BillingViewModel.refreshAll`)가 `/auth/me` 에서 받은 **굴러온 토큰**을
    /// 세션에 반영한다(2026-09-01 리뷰).
    ///
    /// ⚠ **계정을 대조한다.** 배경 갱신은 비동기라 그 사이 로그아웃·계정 전환이 일어날 수
    /// 있는데, 그대로 쓰면 A 의 토큰이 B 의 세션에 박힌다.
    /// **프로필은 건드리지 않는다** — 전경에서 방금 바꾼 이름을 옛 값으로 되돌리지 않기 위해서다.
    func applyRolledToken(userID: String, from previous: String, to rolled: String) {
        // ⚠ **계정 id 만 보면 안 된다**(2026-09-01 리뷰). 같은 계정으로 로그아웃→재로그인하면
        // 토큰 세대가 바뀌는데, 그 사이 떠 있던 배경 `/auth/me` 응답은 **로그아웃 전 토큰으로
        // 인가된 것**이다 — id 만 보고 반영하면 방금 발급된 로그인 토큰을 옛 것으로 덮어
        // 이후 요청이 전부 401 이 된다. **굴러온 출처 토큰이 지금 것과 같을 때만** 갈아 끼운다.
        guard let current = session,
              current.user.id == userID,
              current.token == previous,
              current.token != rolled
        else { return }
        persistSession(AuthSession(token: rolled, user: current.user))
    }

    /// 배경 갱신이 받아 온 **지금 plan** 을 세션에 반영한다(2026-09-01 리뷰).
    ///
    /// ⚠ **plan 만 갈아 끼운다** — 프로필 전체를 덮으면 전경에서 방금 바꾼 계정 설정(지역·사주)이 되돌아간다.
    /// 계정을 대조해 남의 값이 박히지 않게 한다.
    ///
    /// - Parameter request: 그 응답을 보내기 **직전에** 뜬 표(`beginAccountRequest`). 있으면
    ///   세션의 다른 계정 응답과 순번으로 가른다 — 더 나중에 보낸 요청의 답이 이미 반영됐으면
    ///   이 값은 버린다(늦게 도착한 옛 plan 이 새 답을 덮지 않게).
    func applyFreshPlan(
        userID: String,
        from previous: String,
        plan: String,
        request: AccountRequest? = nil
    ) {
        // ⚠ **`applyRolledToken` 과 같은 에폭 가드가 필요하다**(2026-09-01 리뷰). 같은 계정으로
        // 로그아웃→재로그인하면 id 는 그대로라, 로그아웃 **전** 토큰으로 인가된 응답의 plan 이
        // 새 세션에 박힌다 — 옛 free 가 유료 게이트를 잠그거나 옛 유료가 무료 잠금을 막는다.
        guard let current = session,
              current.user.id == userID,
              current.token == previous
        else { return }
        applyAccountPlanAnswer(plan: plan, request: request)
    }

    /// 계정 응답의 **plan** 을 지금 세션에 반영하고 응답으로 적는다. 계정·토큰 대조는 부르는 쪽
    /// (`applyFreshPlan` 의 에폭 가드)이 끝냈다. 토큰만 구른 `refreshUser` 의 답은 여기가 아니라 프로필 칸까지
    /// 적는 `applyAccountAnswerOnRolledToken` 이다.
    ///
    /// - 끝난 로그인의 표면 아무것도 하지 않는다(`isFromEndedSignIn`).
    /// - 더 나중에 보낸 요청의 답이 이미 반영됐으면 **그 plan 을 지킨다** — 그래도 응답이 왔다는 사실은
    ///   같다(`recordAccountAnswer`).
    private func applyAccountPlanAnswer(plan: String, request: AccountRequest?) {
        guard let current = session else { return }
        if let request {
            guard !isFromEndedSignIn(request) else { return }
            guard !isSuperseded(request) else {
                recordAccountAnswer(request)
                return
            }
        }
        if current.user.plan != plan {
            var user = current.user
            user.plan = plan
            persistSession(AuthSession(token: current.token, user: user))
        }
        if let request { recordAccountAnswer(request) }
    }

    /// **토큰만 구른 같은 로그인**의 `/auth/me` 답(`isTokenRolledWithinSignIn`)을 지금 세션에 반영하고 응답으로
    /// 적는다. 토큰과 탈퇴 유예는 지금 세션 것 그대로다 — 지금 토큰은 이미 살아 있고, 탈퇴 복구는 토큰이 그대로인
    /// 갈래(`completeAccountRecovery`)만 마친다.
    ///
    /// - 더 나중에 보낸 요청의 답이 이미 반영됐으면 아무것도 쓰지 않는다 — 그래도 응답이 왔다는 사실은
    ///   같다(`applyAccountPlanAnswer` 와 같은 순번 가드).
    /// - 아니면 plan 과 함께 **프로필 칸(이름·계정 설정)도** 적는다(2026-10-05 리뷰). 서버는 `/auth/me`
    ///   마다 토큰을 굴리므로, 프로필 저장 뒤의 확인 조회(`updateProfile` → `refreshUser`)는 저장 **전에** 떠난 조회의
    ///   답이 먼저 와 토큰을 굴리면 언제나 이 갈래로 온다. 그 옛 답이 방금 저장한 이름을 되돌렸으므로, plan 만
    ///   적으면 확인 조회가 성공하고도 옛 값이 다음 `/auth/me` 까지 남는다. 안드로이드는 토큰이 아니라 세션 세대로
    ///   가르므로(`saveSessionIfAlive`) 같은 경우에 응답 전체를 반영한다. 계정 설정은 울타리를 따른다(`reconcileAccountAnswer`).
    private func applyAccountAnswerOnRolledToken(_ answer: AuthUser, request: AccountRequest) {
        guard let current = session else { return }
        guard !isSuperseded(request) else {
            recordAccountAnswer(request)
            return
        }
        var user = reconcileAccountAnswer(answer, request: request)
        user.deletionStatus = current.user.deletionStatus
        if user != current.user {
            persistSession(AuthSession(token: current.token, user: user))
        }
        recordAccountAnswer(request)
    }

    /// 응답을 기다리는 사이 **같은 로그인 안에서 이 계정의 토큰만 굴렀는가** — 다른 `/auth/me`(먼저 도착한 다른
    /// `refreshUser`·`BillingViewModel` 의 갱신·배경 갱신)가 새 토큰으로 갈아 끼웠다.
    ///
    /// 로그아웃(같은 계정 재로그인 포함)·계정 전환·탈퇴 철회 진행·취소면 false 다 — 그때의 답은
    /// 지금 세션의 것이 아니다. 로그아웃은 토큰이 아니라 표의 순번으로 가른다
    /// (`isFromEndedSignIn`) — 같은 계정 재로그인은 계정 id 도 같다.
    private func isTokenRolledWithinSignIn(
        sentWith token: String,
        userID: String?,
        request: AccountRequest,
        recoveryRevision: UInt
    ) -> Bool {
        guard !Task.isCancelled,
              accountRecoveryRevision == recoveryRevision,
              let current = session,
              current.token != token,
              let userID, current.user.id == userID
        else { return false }
        return !isFromEndedSignIn(request)
    }

    /// 세션이 끝난 것(401, 그리고 **파기된 계정의 404 `AUTH_USER_NOT_FOUND`**)만 세션 만료로
    /// 처리하고, 그 외는 세션을 유지한다(화면에 띄우지 않는다).
    /// `URLError`(네트워크 단절/타임아웃), 5xx, 4xx 기타 모두 세션 보존.
    func refreshUser() async {
        _ = await refreshUserApplyingToken()
    }

    private func refreshUserApplyingToken() async -> String? {
        guard let token else { return nil }
        // ⚠ **표는 보내기 전에 뜬다.** 순번이 보낸 순서여야 늦게 도착한 옛 답이 새 답을 덮지 않는다(`isSuperseded`).
        let accountRequest = beginAccountRequest()
        // 화면 확인 모드는 서버 없이 돈다 — 심어 둔 세션이 곧 받은 답이다(가짜 토큰이라 네트워크를 타면 401 이다).
        if UIPreviewSeed.isEnabled {
            recordAccountAnswer(accountRequest)
            return nil
        }
        let recoveryRevision = accountRecoveryRevision
        do {
            let (rolledToken, user) = try await api.me(token: token)
            var merged = user
            // **rolling refresh** — 서버가 준 새 토큰으로 갈아 끼운다. 이걸 빠뜨리면 최초
            // 발급 토큰이 90일 뒤 죽고, 조용히 로그아웃된 상태로 소유자 게이트에 걸려
            // 알람이 사라진다. 서버가 재발급에 실패하면 token 키가 빠져 오므로 그때는 유지.
            // ⚠ **그 사이 세션이 바뀌었으면 버린다**(코덱스 #730 4차). `MainActor` 라도
            //   `await` 를 건너 **재진입**한다 — 응답을 기다리는 동안 사용자가 로그아웃하거나
            //   다른 계정으로 로그인할 수 있고, 그때 이 쓰기가 그대로 나가면 **A 의 세션이
            //   되살아나거나 B 가 A 로 덮인다.** 바로 위 `applyRolledToken`·`applyFreshPlan`
            //   이 이미 같은 가드를 들고 있다 — 출처 토큰이 지금 것과 같을 때만 반영한다.
            guard !Task.isCancelled, session?.token == token,
                  session?.user.id == merged.id,
                  accountRecoveryRevision == recoveryRevision else {
                // ⚠ **이 계정의 토큰만 굴렀으면 답을 통째로 버리지 않는다**(2026-09-27 리뷰 3차).
                //   서버는 `/auth/me` 마다 새 토큰을 준다 — 세션 밖의 `/auth/me`(`BillingViewModel.refreshAll`)도,
                //   먼저 도착한 다른 `refreshUser` 도 그 사이 토큰을 굴린다. 그 사이 떠 있던 이 요청은 위 가드에
                //   걸린다. 답은 **지금 토큰 위에** 반영한다(순번 가드는 그대로 — 더 새 답이 반영됐으면 아무것도 쓰지
                //   않는다). plan 만이 아니라 프로필 칸도 적는다(2026-10-05 리뷰) — 프로필 저장 뒤의 확인 조회가 이
                //   갈래로 오기 때문이다(`applyAccountAnswerOnRolledToken`). 토큰·탈퇴 유예는 건드리지 않는다 — 지금
                //   세션의 토큰은 이미 살아 있다.
                if isTokenRolledWithinSignIn(
                    sentWith: token, userID: merged.id, request: accountRequest, recoveryRevision: recoveryRevision
                ) {
                    applyAccountAnswerOnRolledToken(merged, request: accountRequest)
                }
                return nil
            }
            // ⚠ **늦게 도착한 옛 응답이 새 응답의 plan 을 덮지 않는다**(2026-09-27 리뷰 2차). 전경 복귀·결제·
            //   푸시·배경 갱신이 저마다 `/auth/me` 를 부르므로 둘이 겹칠 수 있다 — 먼저 보낸 요청이 나중에 오면 방금
            //   반영한 plan 을 옛 값으로 되돌린다(결제한 사람이 다시 무료로 읽힌다).
            //   더 새 답이 이미 반영됐으면 **그 plan 은 지킨다.** 나머지(굴린 토큰·탈퇴
            //   유예)는 예전처럼 반영한다 — 응답 전체를 버리면 그 갱신까지 한 회차 잃는다.
            //   계정 설정 올리기가 끝나기 전에 보낸 요청이면 **설정만** 지금 세션의 값을 지킨다(`promptSettingsAnswerFence`).
            merged = reconcileAccountAnswer(merged, request: accountRequest)
            let wasPendingDeletion = pendingDeletion || session?.user.isPendingDeletion == true
            if wasPendingDeletion, merged.deletionStatus != "active", !merged.isPendingDeletion {
                throw APIError.invalidResponse
            }
            let nextToken = rolledToken?.nilIfBlank ?? token
            let nextSession = AuthSession(token: nextToken, user: merged)
            // ⚠ **여기서 `SessionExpiryStore.clear()` 를 하지 말 것.** 이건 rolling refresh 라
            // 로그인 확정이 아니다 — 로그아웃 직후 늦게 도착한 응답 하나가 표시를 지워
            // 떼어낸 알람이 되살아난다(안드로이드 `AuthSessionStore` 의 같은 경고).
            // ⚠ **탈퇴 유예면 이 기기에서 그 계정을 떠난다**(2026-10-15). 다시 로그인하면 서버가 탈퇴를 철회하므로
            //   (`docs/spec/session-and-auth.md` 「탈퇴 유예 — 다시 로그인하면 철회」) 유예 상태의 세션은 끝난 세션이다.
            //   예전에는 RootView 가 '회원 탈퇴가 진행 중이에요' 화면과 철회 버튼으로 게이팅했다 — 되살리지 말 것.
            //   ⚠ 자동 만료(`handleUnauthorized`)로 끊지 말 것 — 알람 예약이 남아 로그인 화면 뒤에서 운다(코덱스 #904).
            //   Android `checkAccountStatus` → `leaveAccountForPendingDeletion` 과 같다.
            if merged.isPendingDeletion {
                await leaveAccountForPendingDeletion(token: token)
                return nil
            }
            if wasPendingDeletion, merged.deletionStatus == "active" {
                guard await completeAccountRecovery(
                    userID: merged.id,
                    recoveredAnswer: (session: nextSession, request: accountRequest)
                ) else { return nil }
            } else {
                persistSession(nextSession)
                pendingDeletion = merged.isPendingDeletion
            }
            recordAccountAnswer(accountRequest)
            // 이 조회가 적용한 rolling token만 호출자에게 넘긴다. 외부 교체는 nil이다.
            return nextToken
        } catch let apiError as APIError {
            guard !Task.isCancelled, session?.token == token,
                  accountRecoveryRevision == recoveryRevision else {
                return nil
            }
            switch apiError {
            case .server(let status, _, let errorCode):
                // ⚠ **계정이 파기되면 이 라우트만 404 다**(2026-09-21 Sentry ALARMTALK-IOS-2).
                //   다른 라우트는 미들웨어가 401 로 돌려주지만(`middleware/auth.ts`),
                //   `auth.get('/me')`(`routes/auth.ts`)는 사용자 행이 없으면
                //   404 `AUTH_USER_NOT_FOUND` 를 낸다. 그래서 세션 건강검진만 그 갈래를 놓쳐
                //   **죽은 세션이 그대로 남고**, 사용자에게는 "서버에 일시적으로 연결할 수
                //   없어요" 만 반복해 뜬다 — 그동안 다른 요청은 401 을 쏟는다.
                //   서버를 401 로 바꾸는 쪽은 하지 않는다: 스토어에 나간 구버전 앱이 그
                //   상태코드로 분기하고 있을 수 있어, 이미 나간 계약을 고치는 셈이다
                //   (`docs/spec/error-codes.md` §2 「코드는 바꾸지 않는다」와 같은 취지).
                if status == 403, errorCode == "ACCOUNT_PENDING_DELETION" {
                    // 다른 기기에서 탈퇴를 신청해 끊긴 세션 — 서버는 401 이 아니라 이 코드로 답한다(`/auth/me`, 코덱스 #904).
                    guard session?.token == token else { return nil }
                    await leaveAccountForPendingDeletion(token: token)
                    return nil
                } else if status == 401 || (status == 404 && errorCode == "AUTH_USER_NOT_FOUND") {
                    // 세션을 잃었다 — 같은 설치 식별자로 조용히 다시 받는다(`recoverSession`). 계정이 파기됐으면 새 익명
                    // 계정이 온다. ⚠ **그 사이 세션이 바뀌었으면 아무것도 하지 않는다**(코덱스 #730 4차) — 401 은 이 요청에
                    // 쓴 옛 토큰이 죽었다는 뜻이다. 화면 확인 모드는 서버 없이 돌아 첫 /auth/me 가 401 이다 — 그대로 둔다.
                    guard session?.token == token else { return nil }
                    if !UIPreviewSeed.isEnabled {
                        await recoverSession(from: token)
                    }
                }
                // 그 밖의 403(권한 박탈)·5xx·4xx 는 세션을 유지한다.
            case .invalidResponse:
                break
            }
        } catch is URLError {
            // 네트워크 끊김, 타임아웃 등 — 세션 보존
        } catch {
            // 알 수 없는 에러 — 보수적으로 세션 보존
        }
        return nil
    }

    /// 계정 응답(`/auth/me`)의 사용자를 **지금 세션**에 맞춰 다듬는다 — 세션에 쓰기 **직전에** 부른다.
    ///
    /// - 더 나중에 보낸 요청의 답이 이미 반영됐으면(`isSuperseded`) plan 은 지금 세션의 것을 지킨다.
    /// - 계정 설정 올리기가 끝나기 전에 보낸 요청이면(`promptSettingsAnswerFence`) 설정만 지금 세션의 값을 지킨다.
    ///
    /// ⚠ **응답을 받은 뒤 또 기다리면 그 뒤에 다시 부른다**(2026-10-05). 탈퇴 복구는 푸시 준비를 기다린 뒤에야
    /// 저장하는데(`completeAccountRecovery`), 그 사이 더 새 답·올리기가 반영될 수 있다 — 기다리기 전에 다듬은 값을
    /// 그대로 저장하면 그 답을 되돌린다. 순번·울타리는 줄지 않으므로 두 번 불러도 결과가 어긋나지 않는다.
    private func reconcileAccountAnswer(_ user: AuthUser, request: AccountRequest) -> AuthUser {
        guard let current = session else { return user }
        var reconciled = user
        if isSuperseded(request) {
            reconciled.plan = current.user.plan
        }
        if request.seq <= promptSettingsAnswerFence {
            reconciled.dynamicPromptSettings = current.user.dynamicPromptSettings
        }
        return reconciled
    }

    /// 어떤 API 요청이든 401 을 받으면 호출 — 같은 설치 식별자로 조용히 세션을 다시 받는다(`recoverSession`).
    /// `AlarmTalkAPI` 의 401 알림 핸들러가 호출한다. 연발 401 은 토큰별 되찾기 하나로 모인다.
    /// 안드로이드 `MainViewModel.handleUnauthorized` 와 같은 자리다.
    private func handleUnauthorized(failedToken: String?) {
        guard let current = session, let failedToken, failedToken == current.token else { return }
        if let stored = KeychainStore.readSession(), stored.token != failedToken {
            absorbStoredSession(from: failedToken)
            // 저장된 세션으로 갈아 끼웠으면 끝이다. 못 갈아 끼웠으면(다른 계정의 저장본 등) 아래 되찾기로 간다.
            if session?.token != failedToken { return }
        }
        // ⚠ **그 401 이 지금 세션의 것일 때만 끊는다**(코덱스 #734 4차). A 의 요청이 날아가는
        //   사이 로그아웃하고 B 로 로그인하면, 뒤늦게 도착한 A 의 401 이 여기까지 와서
        //   **방금 만든 B 의 세션을 끊는다.** 호출부에서 막아도 이 중앙 처리기가 남는다.
        //   토큰이 없는 로그인 요청의 401 은 현재 세션의 만료 근거가 아니다.
        // UI 미리보기 모드는 서버 없이 화면만 보는 모드라 401 을 무시한다.
        if UIPreviewSeed.isEnabled { return }
        Task { @MainActor in await self.recoverSession(from: failedToken) }
    }

    /// 데이터 라우트가 403 CONSENT_REQUIRED 를 받았을 때. 세션은 유지한다(로그아웃하지 않음).
    ///
    /// 서버가 **민감 동의를 지목했으면**(`consent`) 가입 게이트가 아니라 그 동의만 받는
    /// 시트를 연다. 여기서 안내만 하고 끝내면, 가입 때 그 동의를 거절한 사람은 동의할
    /// 방법이 없어 같은 403 을 무한 반복한다 — `collect` 에도 안 담긴다(이미 '거절'로
    /// 답했으므로 서버는 다시 묻지 않는다).
    private func handleConsentRequired(consent: String?) {
        guard session != nil else { return }
        if let consent, Self.sensitiveConsentTypes.contains(consent) {
            if !consentSensitiveMissing.contains(consent) {
                consentSensitiveMissing.append(consent)
            }
            if pendingSensitiveConsent == nil {
                pendingSensitiveConsent = SensitiveConsentRequest(types: [consent])
            }
            return
        }
        guard consentCollect.isEmpty else {
            needsConsent = true
            return
        }
        // 무엇을 받아야 하는지 모르면 **서버에 묻고 그 목록만** 띄운다(2026-10-16, 코덱스 — 안드로이드
        // `refreshConsentCollectAfterGate` 와 같다). 서버가 재동의 기준을 올린 직후 앱을 켜 둔 사람은 진입 조회보다
        // 이 403 을 먼저 받는데, 가입 필수 전부로 폴백하면 처리방침 하나만 받으면 될 사람에게 약관·만 14세·국외
        // 이전까지 다시 묻는다.
        // ⚠ 조회가 실패했을 때만 가입 필수 전부로 연다. **무엇을 받아야 하는지 모르는 채로 게이트를 열지 않는다** —
        // collect 가 비면 화면에 항목이 하나도 안 그려지는데 '필수 다 체크됨' 으로 판정돼 버튼이 켜진다 → 사용자가
        // 보지도 않은 동의가 기록된다. 이 403 을 낸 미들웨어는 일반 3종만 보지만, 3종만 받고 닫으면 국외 이전이
        // 안 기록된 채 통과된다.
        guard let ownerUserID = session?.user.id else { return }
        consentGatePendingUserID = ownerUserID
        guard consentGateRefreshInFlight?.userID != ownerUserID else { return }
        let requestID = UUID()
        consentGateRefreshInFlight = (ownerUserID, requestID)
        Task { @MainActor in
            defer {
                if consentGateRefreshInFlight?.id == requestID { consentGateRefreshInFlight = nil }
            }
            await checkConsentStatus()
        }
    }

    /// 계정 설정(지역·사주)을 올린다. 닉네임은 2026-10-29 에 없앴다 — 이 요청은 이름을 싣지 않는다.
    func updateProfile(
        dynamicPromptSettings: DynamicPromptSettings? = nil
    ) async {
        guard let token else {
            statusMessage = String(localized: "잠시 후 다시 시도해 주세요.")
            return
        }
        guard !isBusy else {
            // ⚠ 계정 설정(지역·사주)은 버리지 않는다 — 앞 올리기가 끝난 뒤 밀린 표시를 보고 다시 올린다.
            if dynamicPromptSettings != nil { promptSettingsRetryPending = true }
            return
        }
        isBusy = true
        defer {
            isBusy = false
            if promptSettingsRetryPending {
                promptSettingsRetryPending = false
                Task { await self.retryPendingPromptSettings() }
            }
        }

        let requestUserID = session?.user.id
        // 보낸 세션 — 응답을 적기 전에 대조한다(`sessionRevision`).
        let requestSessionRevision = sessionRevision
        do {
            let response = try await api.updateProfile(
                UpdateProfileRequest(dynamicPromptSettings: dynamicPromptSettings),
                token: token
            )
            // ⚠ **세션을 갈아 끼우기(`refreshUser`) 전에** '아직 안 올라간 변경' 표시를 내린다 — 새 세션을
            // 받는 순간 `AlarmTalkApp` 이 계정 설정을 받아 적는데(`DynamicPromptPreferences.adoptAccount`),
            // 그때 표시가 남아 있으면 방금 올린 값을 한 번 더 올린다. 안드로이드 `updateDynamicPromptSettings` 와 같다.
            // ⚠ **보낸 세션이 그대로일 때만 받는다**(Codex #837 11차). 계정 id 만 보면 로그아웃 뒤 같은 계정으로 다시
            //   들어온 새 세션에 앞 세션의 응답이 적힌다 — 새 세션의 '안 올라간 변경' 표시를 내리고, 새 세션에 떠 있는
            //   조회를 울타리로 가리고, 옛 설정을 세션에 적는다. 세션이 바뀌었으면 확인 조회도 하지 않는다 — 새 세션은
            //   자기 로그인 응답으로 이미 받아 적었다. 안드로이드 `uploadDynamicPromptSettings` 의 세대 대조와 같다.
            guard sessionRevision == requestSessionRevision else { return }
            // ⚠ **바꾼 칸만, 응답을 기다린 뒤의 세션 위에 얹는다**(2026-10-05 — 안드로이드 `saveProfileEdit` 와 같은 규칙).
            //   요청 전에 잡은 사본을 저장하면 그 사이 반영된 plan·프로모(결제 전 조회·세션 밖 `/auth/me`)와 다른 칸을
            //   되돌린다 — 프로필 저장은 plan 답이 아니다.
            if let current = session, current.user.id == requestUserID {
                var updated = current
                if let dynamicPromptSettings {
                    // ⚠ **표시를 내리기 전에 울타리를 세운다**(Codex #837). 지금 떠 있는 `/auth/me` 는 올리기 **전의**
                    // 설정을 읽었을 수 있다 — 그 응답이 아래 확인 조회보다 늦게 오면 옛 설정으로 세션을 되돌리고, 표시가
                    // 없으니 받아 적기가 그 옛 값을 이 기기에 적는다. 울타리 이하의 응답은 설정만 지금 세션의 값을 지키고
                    // (`refreshUserApplyingToken`), 그 값이 올린 값이 되도록 세션에도 곧바로 적는다(표시를 내린 뒤).
                    promptSettingsAnswerFence = accountRequestSeq
                    DynamicPromptPreferences.markPushed(userID: current.user.id, pushed: dynamicPromptSettings)
                    updated.user.dynamicPromptSettings = response.dynamicPromptSettings ?? dynamicPromptSettings
                }
                persistSession(updated)
            }
            // 확인 조회 — 저장 **전에** 떠나 옛 이름을 읽은 `/auth/me` 가 늦게 와도 바로잡는다. 확인 조회가 먼저
            // 오면 그 옛 답은 확인 조회가 굴린 토큰에 걸려 밀린 답이 되고(아무것도 쓰지 않는다), 옛 답이 먼저 와 토큰을
            // 굴렸으면 확인 조회의 답이 토큰만 구른 갈래에서 프로필 칸까지 다시 적는다(`applyAccountAnswerOnRolledToken`).
            await refreshUser()
        } catch {
            // 끝난 세션의 실패를 새 세션에 띄우지 않는다(위 `requestSessionRevision`).
            guard sessionRevision == requestSessionRevision else { return }
            failStatus(userFacingErrorMessage(error, fallback: String(localized: "프로필을 저장하지 못했어요")))
        }
    }

    /// 앞 올리기가 도는 사이 받지 못한 계정 설정을 다시 올린다 — **지금의** 밀린 표시와 기기 값으로 정한다
    /// (밀린 묶음은 이 기기 값, 나머지는 세션의 서버 값 — `DynamicPromptPreferences.adoptAccount`). 밀린 것이 없으면
    /// (앞 올리기가 같은 값을 이미 올렸다) 아무것도 하지 않는다.
    private func retryPendingPromptSettings() async {
        guard let session, DynamicPromptPreferences.hasUnsyncedChange(userID: session.user.id) else { return }
        let settings: DynamicPromptSettings
        if let server = session.user.dynamicPromptSettings {
            guard case .localPending(let local, _) = DynamicPromptPreferences.adoptAccount(
                userID: session.user.id,
                server: server
            ) else { return }
            settings = local
        } else {
            settings = DynamicPromptPreferences.load(userID: session.user.id).toSettings()
        }
        await updateProfile(dynamicPromptSettings: settings)
    }

    /// **데이터 삭제 신청**(서버의 30일 유예 탈퇴) — 성공하면 이 기기의 알람·데이터·세션·설치 식별자를 지우고 처음 실행처럼
    /// 다시 시작한다(`docs/spec/session-and-auth.md` 「세션을 잃었을 때 · 데이터 삭제」). 로그인이 없으니 철회할 길이 없다 —
    /// 서버가 그 계정의 설치 행을 지워 남은 식별자로 되살아나지도 않는다. 안드로이드 `MainViewModel.requestAccountDeletion` 과 같은 자리다.
    func requestAccountDeletion() async {
        guard let token else {
            failAction(.accountDeletion, APIErrorMessages.temporaryFailure)
            return
        }
        // ⚠ **말없이 돌아가지 않는다**(2026-10-29 두 앱 비교). 확인 알럿은 누르는 순간 이미 닫혔다 — 여기서 그냥 돌아가면
        //   탈퇴를 누른 사람에게 아무 일도 일어나지 않는다. 안드로이드는 같은 때 확인 창을 연 채 버튼만 잠근다.
        guard !isBusy else {
            failAction(.accountDeletion, String(localized: "잠시 후 다시 시도해 주세요."))
            return
        }
        clearActionError(.accountDeletion)
        isBusy = true
        defer { isBusy = false }

        // 복구 표시를 남긴다 — 아래 알람 끄기는 저장소가 로드 전이면 조용히 물러서는데, 그때 되짚을 근거가 있어야
        // 탈퇴한 계정의 알람이 예약된 채 남지 않는다(다음 실행이 마저 한다 — `PendingSignOutStore`).
        // ⚠ **푸시 등록은 서버가 지운다**(2026-10-15). 탈퇴 신청이 같은 트랜잭션에서 `token_epoch` 를 올리고 그 계정의
        // `push_tokens` 를 지운다(user.ts) — 그 뒤 이 토큰으로 `/push/unregister` 를 보내면 401 이라, 실패로 남아
        // 다음 실행마다 다시 시도했다(코덱스 #904). 기기 쪽 등록 기록만 비운다.
        do {
            _ = try await api.requestAccountDeletion(token: token)
            // ⚠ **정리는 '이미 유예' 403 의 떠나기와 같은 작업 하나로 한다**(코덱스 #904). 신청이 성공하는 사이 다른
            //   요청(또는 서버가 보낸 탈퇴 신청 푸시가 부른 조회)이 403 을 받으면 그 떠나기가 함께 돈다 — 따로 정리하면
            //   먼저 끝난 쪽이 세션을 비우고 화면 잠금을 풀어, 새로 받은 세션의 알람에 다른 쪽이 닿는다.
            //   표시(`PendingSignOutStore`)는 그 작업이 요청 성공 뒤에 남긴다. 서버가 세션을 이미 끊었으니 폐기하지 않는다.
            await leaveAccountForPendingDeletion(
                token: token,
                message: String(localized: "데이터를 삭제했어요. 처음부터 새로 시작해요."),
                confirmedDeletion: true
            )
        } catch {
            // ⚠ **이미 탈퇴 유예면 실패가 아니다**(코덱스 #904) — 다른 기기가 먼저 신청했다. 통신 계층이 같은 403 을
            //   알려 `leaveAccountForPendingDeletion` 이 알람까지 끄고 떠난다 — 여기서 '실패' 를 띄우지 않고, 그 떠나기를 기다린다.
            if let apiError = error as? APIError, apiError.isAccountPendingDeletion {
                await leaveAccountForPendingDeletion(token: token)
                return
            }
            failAction(.accountDeletion, userFacingErrorMessage(error, fallback: String(localized: "데이터 삭제에 실패했어요")))
        }
    }

    /// **탈퇴(데이터 삭제)를 신청한 계정을 이 기기에서 떠난다** — 데이터 삭제 신청의 성공 갈래와 403 `ACCOUNT_PENDING_DELETION`
    /// 이 같은 길을 쓴다(`docs/spec/session-and-auth.md` 「세션을 잃었을 때 · 데이터 삭제」). 서버는 탈퇴 신청 때 그 계정의 설치
    /// 행을 떼므로, **같은 설치 식별자**로 `POST /auth/install` 을 부르면 답이 갈래를 정한다:
    ///
    /// - `created: true` → 진짜 탈퇴였다. 알람을 모두 끄고 지우고 계정 설정을 지운 뒤, 이 새 계정으로 처음 실행처럼 시작한다
    ///   (약관 동의부터).
    /// - `created: false` → 다른 기기의 구매 복원이 이 설치를 결제한 계정으로 옮겼는데 그 응답을 놓쳤다. 세션만 갈아 끼우고
    ///   그대로 이어 간다(알람은 새 주인으로 옮긴다).
    /// - 받지 못했다(오프라인·5xx) → 403 갈래면 지금 세션을 그대로 두고 다음 403·진입에서 다시 한다(옮긴 계정일지 모르는데
    ///   지울 수는 없다). 사용자가 방금 신청한 삭제면 진짜 탈퇴가 확실하니 지우고 첫 화면(`SessionStartView`)이 다시 받는다.
    ///
    /// 설치 식별자는 지우지 않는다 — 앱을 지웠다 깔 때만 새로 만든다(`KeychainStore.clearSessionIfFreshInstall`).
    /// 안드로이드 `ui/main/InstallSession.kt` 의 `leaveAccountAndStartFresh` 와 같은 자리다.
    ///
    /// ⚠ **자동 만료처럼 세션만 되찾지 말 것**(코덱스 #904) — `created: true` 인데 알람을 두면 떠난 계정의 예약이 새 계정 뒤에 남는다.
    /// - Parameter confirmedDeletion: 이 기기에서 방금 삭제 신청이 성공했는가(`requestAccountDeletion`).
    private func leaveAccountForPendingDeletion(
        token: String,
        message: String = String(localized: "데이터 삭제를 신청한 계정이라 처음부터 새로 시작해요."),
        confirmedDeletion: Bool = false
    ) async {
        guard session?.token == token else { return }
        if UIPreviewSeed.isEnabled { return }
        // ⚠ **여러 번 들어오면 한 번만 하고, 나중에 온 쪽은 그 정리가 끝날 때까지 기다린다**(코덱스 #904). 탈퇴 신청이
        //   '이미 유예' 를 받으면 통신 계층의 알림과 신청의 catch 가 함께 들어온다 — 나중 쪽이 곧바로 돌아가면 신청 흐름이
        //   `isBusy` 를 먼저 풀어, 알람 정리를 기다리는 사이 로그아웃·재로그인이 끼어든다.
        if let running = pendingDeletionLeave, running.token == token {
            await running.task.value
            return
        }
        let task = Task<Void, Never> { @MainActor in
            await self.performLeaveAccountForPendingDeletion(
                token: token, message: message, confirmedDeletion: confirmedDeletion
            )
        }
        pendingDeletionLeave = (token, task)
        await task.value
        if pendingDeletionLeave?.token == token { pendingDeletionLeave = nil }
    }

    private func performLeaveAccountForPendingDeletion(token: String, message: String, confirmedDeletion: Bool) async {
        guard let departing = session, departing.token == token else { return }
        // ⚠ **정리하는 동안 화면을 잠근다**(`isBusy`, 코덱스 #904). 기다리는 사이 세션이 바뀌면 아래 정리가 **새 세션**에 닿는다.
        isBusy = true
        defer { isBusy = false }
        /// 기다린 뒤마다 다시 본다 — 그 세션이 아직 이 세션인가. 아니면 그 자리에서 멈춘다(이미 한 정리는 떠나는 계정의 것).
        func stillThisSession() -> Bool { session?.token == token }

        // 1) 같은 설치 식별자로 세션을 받는다 — 답의 `created` 가 진짜 탈퇴인지 계정 이동인지 가른다.
        let accountRequest = beginAccountRequest()
        var next: InstallSessionResponse?
        if let installID = InstallIdentity.ensure() {
            do {
                next = try await serializedInstallRequest { api in try await api.installSession(installID: installID) }
            } catch {
                reportFailure("Install session after pending deletion failed", error)
            }
        }
        guard stillThisSession() else { return }
        if let next, next.created != true {
            // 계정이 옮겨졌다(구매 복원) — 지우지 않고 갈아 끼운다.
            await adoptInstalledSession(
                next.session,
                created: false,
                accountRequest: accountRequest,
                method: "account_move",
                previousUserID: departing.user.id
            )
            await refreshUser()
            await checkConsentStatus()
            return
        }
        // 받지 못했고 이 기기에서 신청한 삭제도 아니다 — 옮긴 계정일 수 있으니 지우지 않고 다음에 다시 한다.
        guard next != nil || confirmedDeletion else { return }

        // 2) 진짜 탈퇴다 — 알람을 끄고 지우고 계정 설정을 지운다.
        let currentUserID = departing.user.id.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank
        PendingSignOutStore.mark(currentUserID)
        await onServerRemovedPushRegistration()
        guard stillThisSession() else { return }
        beginLeavingAccount()
        if let currentUserID {
            accessSnapshotStore.clear(userID: currentUserID)
            clearAccountPreferences(currentUserID)
        }
        _ = await onSessionEndClaimAlarms(currentUserID)
        guard stillThisSession() else { return }
        let cleaned = await onLeaveAccountStopAlarms(currentUserID)
        // ⚠ **기다린 뒤 그 세션이 아직 이 세션인지 다시 본다**(코덱스 #904). 알람 정리를 기다리는 사이 세션이 바뀌었으면,
        //   여기서 끊는 것은 **새 세션**이다. 떠나는 계정의 알람은 이미 껐으니 그대로 둔다.
        guard stillThisSession() else {
            if cleaned { PendingSignOutStore.clear(currentUserID) }
            return
        }
        // 예약을 끊은 뒤에만 행을 지운다(끊지 못한 예약이 남으면 행이 있어야 다음 실행이 마저 끈다).
        if cleaned { await onAccountResetDeleteAlarms() }
        guard stillThisSession() else { return }
        signOut(revokeOnServer: false)
        accountResetNotice = message
        if let currentUserID { clearAccountPreferences(currentUserID) }
        // 사용자가 끝낸 계정이다 — 자동 만료 표시를 남기지 않는다(그 표시가 있으면 떼어낸 알람이 되살아난다).
        SessionExpiryStore.clear()
        if cleaned { PendingSignOutStore.clear(currentUserID) }

        // 3) 받아 둔 새 계정으로 처음 실행처럼 시작한다 — 알람은 옮기지 않는다(방금 지웠다). 못 받았으면 첫 화면이 받는다.
        guard let next, session == nil else { return }
        await adoptInstalledSession(
            next.session,
            created: true,
            accountRequest: beginAccountRequest(),
            method: "install",
            previousUserID: nil
        )
        await checkConsentStatus()
    }

    /// 저장된 유예 세션이 `active` 로 돌아온 것을 확인했을 때의 복구 후처리(`refreshUser`).
    ///
    /// 2026-10-15 부터 철회 버튼은 없다(서버 경로도 2026-10-16 에 지웠다) — 다시 로그인하면 서버가 철회하고, 유예 세션은
    /// `refreshUser` 가 끊는다. 이 함수가 남은 것은 1.2.13 이하에서 유예 화면에 머물던 세션이 올라왔는데 그 사이 다른
    /// 기기에서 다시 로그인해 철회된 경우다(저장된 pending → active).
    ///
    /// ⚠ **저장할 세션은 준비를 기다린 뒤에 만든다**(2026-10-05). 기다리기 전에 잡은 세션(또는 그때 다듬은 `/auth/me`
    /// 답)을 그대로 저장하면, 준비를 기다리는 사이 반영된 plan·프로모(결제 전 조회·세션 밖 `/auth/me` 처럼 토큰을
    /// 굴리지 않고 plan 을 쓰는 답)를 다음 조회까지 옛 값으로 되돌린다(드문 경로 — 복구 화면에서 준비를 기다리는 사이에만
    /// 열린다). 탈퇴 상태만 바꾸고 나머지는 **그때의** 세션 것이다. `/auth/me` 로 복구를 확인한 경로(`recoveredAnswer`)는
    /// 그 답을 기다린 뒤 다시 다듬는다(`reconcileAccountAnswer`). 안드로이드에는 대응이 없다 — 유예 세션은
    /// 끊고 다시 로그인시킨다(`checkAccountStatus`).
    private func completeAccountRecovery(
        userID: String,
        recoveredAnswer: (session: AuthSession, request: AccountRequest)? = nil
    ) async -> Bool {
        guard let userID = userID.nilIfBlank,
              let current = session, current.user.id == userID else { return false }
        let recoveryRevision = accountRecoveryRevision
        // 큐 앞의 네트워크 요청 때문에 준비가 지연돼도 저장된 pending은 남는다.
        // 앱이 이 await에서 중단되면 다음 실행의 pending→active 조회가 다시 준비한다.
        await prepareAccountRecovery(userID)
        guard !Task.isCancelled, let latest = session, latest.user.id == userID, latest.token == current.token,
              accountRecoveryRevision == recoveryRevision else { return false }
        var recovered = latest
        if let recoveredAnswer {
            recovered = recoveredAnswer.session
            recovered.user = reconcileAccountAnswer(recoveredAnswer.session.user, request: recoveredAnswer.request)
        }
        recovered.user.deletionStatus = "active"
        accountRecoveryRevision &+= 1
        // active 저장보다 먼저 지운다. 반대 순서에서 중단되면 다음 실행이 복구된
        // 계정의 알람을 끄고 로그아웃한다. 여기서 중단되면 저장된 pending으로 복구를
        // 재시도할 수 있다. 다른 계정의 표시와 정리용 토큰은 지우지 않는다.
        PendingSignOutStore.clear(userID)
        persistSession(recovered)
        pendingDeletion = false
        // user id는 그대로라 세션 task가 다시 돌지 않는다. 확인 경로와 무관하게 재등록한다.
        onAccountRecovered(userID)
        return true
    }

    /// 로컬 active 확정 전에 영속 푸시 무효화가 끝날 때까지 기다린다. launch에서 연결한다.
    var prepareAccountRecovery: @MainActor (String) async -> Void = { _ in }

    /// launch에서 연결한다. 테스트에서는 실제 APNs 대신 복구 성공 경계를 관찰한다.
    var onAccountRecovered: (String) -> Void = { _ in }

    /// 로그인 후 필수 약관 동의 여부를 서버에 확인한다. 미동의면 `needsConsent=true` 로
    /// 두어 RootView 가 동의 화면을 띄운다. 403으로 동의 누락이 확인되지 않은 조회 실패는 진입을 막지 않는다.
    /// Android `MainViewModel.checkConsentStatus()`.
    func checkConsentStatus() async {
        guard let token else { return }
        // 응답이 오는 사이에 계정이 바뀔 수 있다 — 남의 동의 상태를 지금 사용자에게 씌우면
        // 받은 적 없는 동의를 받은 것으로 읽는다(안드로이드 `checkConsentStatus` 의
        // `if (authSession?.user?.id != userId) return@launch` 미러).
        let ownerUserID = session?.user.id
        consentStatusRevision &+= 1
        let revision = consentStatusRevision
        do {
            let status = try await api.consentStatus(token: token)
            guard session?.user.id == ownerUserID, revision == consentStatusRevision else { return }
            // 이 앱 버전이 그릴 수 있는 유형만 남긴다. 서버가 새 유형을 먼저 추가한 구간에서
            // **보여주지 않은 동의를 기록하는 것**을 막는다(그 유형이 필수면 화면이 CTA 를 막는다).
            consentGatePendingUserID = nil
            consentGateRefreshInFlight = nil
            let known = status.collect.filter { Self.knownConsentTypes.contains($0) }
            // ⚠ **모르는 유형은 필수/선택으로 갈라 다르게 다룬다**(안드로이드 미러).
            //  - 모르는 **필수** 유형: 이 앱으로는 받을 방법이 없다. 동의 화면 대신 업데이트
            //    차단 화면으로 보낸다. 안 그러면 항목 0개짜리 화면이 뜨고, CTA 를 누르면
            //    제출 폴백이 **본 적 없는 동의를 기록**한다.
            //  - 모르는 **선택** 유형: 버리고 지나간다. 없어도 서비스가 성립한다.
            consentUnsupported = status.collect.contains {
                !Self.knownConsentTypes.contains($0) && !status.optional.contains($0)
            }
            needsConsent = status.needsConsent
            // ⚠ **그릴 것이 하나도 없으면 화면을 띄우지 않는다.** 서버 플래그를 날것으로 받으면
            // 앱이 모르는 선택 유형 하나 때문에 **빈 동의 화면이 콜드 스타트마다** 뜬다 —
            // 이미 다 동의한 사람에게 다시 묻는 셈이다(「한 번 받은 동의는 다시 묻지 않는다」).
            consentNeedsCollection = status.needsCollection && !known.isEmpty
            consentCollect = known
            consentOptional = status.optional
            consentPrechecked = status.prechecked
            consentSensitiveMissing = status.sensitiveMissing
            consentIsReconsent = status.hasPriorConsent
            // 서버가 게시 중인 문서 버전. 409 를 만났을 때 "업데이트하면 풀리는가" 판단에 쓴다.
            serverPolicyVersionHint = status.policyVersion
            consentStatusChecked = true
            // 더 받을 게 없으면 이 기기에 '완료' 를 적어 둔다 — 다음 콜드 스타트에서
            // 로딩 게이트를 즉시 통과시키기 위해서다. 받을 게 남았으면 적지 않는다.
            //
            // ⚠ **판정은 필터링한 뒤 값으로 한다**(Codex #703 P2). 서버 플래그를 그대로 보면,
            // 앱이 모르는 **선택** 유형 하나 때문에 위에서 '그릴 것 없음' 으로 결론 내리고도
            // 완료를 적지 않아 **콜드 스타트마다 로딩 게이트가 응답을 기다린다** — 느리거나
            // 끊긴 네트워크에서는 타임아웃까지 앉아 있게 된다.
            if !needsConsent && !consentNeedsCollection {
                ConsentCompletionStore().markCompleted(
                    userID: session?.user.id,
                    policyVersion: Self.currentPolicyVersion
                )
            }
        } catch {
            guard session?.user.id == ownerUserID, revision == consentStatusRevision else { return }
            // 403 뒤의 목록 조회 책임은 겹친 최신 조회에도 이어진다. 아직 서버 답을 적용하지 못했다면
            // 필수 목록으로 폴백하고, 이미 받아 둔 목록도 실패로 지우지 않는다(안드로이드와 같다).
            if consentGatePendingUserID == ownerUserID {
                needsConsent = true
                if consentCollect.isEmpty { consentCollect = Self.signupRequiredConsentTypes }
            } else if consentCollect.isEmpty {
                needsConsent = false
                consentNeedsCollection = false
            }
            consentStatusChecked = true
        }
    }

    /// 동의 항목마다 동봉하는 정책 버전. **손으로 관리하지 않는다** —
    /// 빌드 시 `docs/legal` 에서 뽑은 값(`scripts/generate-legal-version.sh`)을 그대로 쓴다.
    ///
    /// 예전에는 "3" 이 리터럴로 박혀 있어 문서가 4·5 로 올라가는 동안 그대로 남아 있었다.
    /// (서버는 항목별 version 을 받기만 하고 무시하므로 기록이 깨지진 않았지만, 기록에
    ///  남는 값이 사실과 달랐다. 요청 단위 `document_version` 은 서버가 실제로 검증한다.)
    static var currentPolicyVersion: String { LegalPolicy.bundledVersion }

    /// 동의 기록 요청을 만든다.
    ///
    /// ⚠ **`collect` 에 든 유형만 담는다.** 예전에는 6종을 항상 보냈는데, 그러면 재동의
    /// 화면에서 묻지도 않은 marketing 이 화면 초기값(false)으로 제출돼 **기존 마케팅 동의가
    /// 조용히 철회된다.**
    ///
    /// - 필수 유형은 화면을 통과한 시점에 이미 체크됐으므로 `true`.
    /// - 선택 유형은 사용자가 실제로 체크한 것만 `true`.
    /// - 구버전 서버(`optional` 없음) 폴백은 **화면과 같은 기준**이어야 한다 — 여기만 다르면
    ///   화면에서 선택으로 그린 항목이 제출에서 필수로 둔갑해 동의로 기록된다.
    static func makeConsentsRequest(
        collect: [String],
        optional: [String],
        agreedOptional: Set<String>,
        version: String = currentPolicyVersion
    ) -> RecordConsentsRequest {
        let optionalTypes = Set(optional.isEmpty ? ["marketing"] : optional)
        let types = collect.filter { knownConsentTypes.contains($0) }
        return RecordConsentsRequest(consents: types.map { type in
            ConsentItemRequest(
                type: type,
                agreed: !optionalTypes.contains(type) || agreedOptional.contains(type),
                version: version
            )
        })
    }

    /// 동의 기록이 '문서 버전 불일치' 로 거부됐을 때의 처리. 처리했으면 true.
    ///
    /// Android `handleConsentVersionMismatch` 와 같은 판단이다:
    ///  - **서버가 앞서면**(문서가 개정됐는데 이 빌드가 옛 본문을 싣고 있으면) 사용자가 할 수
    ///    있는 일은 업데이트뿐이다 → 업데이트 게이트로 보낸다.
    ///  - **이 빌드가 앞서면**(백엔드 배포가 아직 안 끝난 구간) 업데이트해도 안 풀린다.
    ///    그때 "업데이트하세요" 라고 하면 거짓말이므로 일반 실패 메시지만 낸다.
    private func handleConsentVersionMismatch(_ error: Error, action: SignedInAction) -> Bool {
        // ⚠ **두 버전 코드만 본다**(2026-10-29 두 앱 비교 — 안드로이드 `ui/main/MainViewModelAuthActions.kt` 의 같은 판정 짝). 예전에는 409 면
        //   무엇이든 버전 불일치로 읽어, 다른 409 가 '업데이트 필요' 차단 화면으로 갔다.
        guard case let APIError.server(_, _, errorCode) = error else { return false }
        let isVersionError =
            errorCode == "POLICY_VERSION_MISMATCH"
            || errorCode == "DOCUMENT_VERSION_REQUIRED"
        guard isVersionError else { return false }

        // 서버가 게시 중인 버전을 알 수 없으면(구 응답 등) 보수적으로 업데이트 게이트.
        let bundled = Int(LegalPolicy.bundledVersion)
        let server = serverPolicyVersionHint.flatMap(Int.init)
        if let server, let bundled, server <= bundled {
            // 그 동작 자리에 빨간 글자로 말한다 — `statusMessage` 는 로그인한 동안 아무도 그리지 않는다.
            failAction(action, String(localized: "동의 기록에 실패했어요. 다시 시도해 주세요"))
            return true
        }
        consentUnsupported = true
        return true
    }

    /// 마지막 `GET /user/consents/status` 가 알려 준 서버의 게시 버전. 위 판별에만 쓴다.
    private var serverPolicyVersionHint: String?

    /// 동의 화면 제출. 성공 시 `needsConsent` 를 내려 정상 진입. Android `MainViewModel.submitConsents()`.
    func submitConsents(agreedOptional: Set<String>) async {
        guard let token else {
            statusMessage = String(localized: "잠시 후 다시 시도해 주세요.")
            return
        }
        clearActionError(.consent)
        guard !isBusy else { return }
        // 이 요청을 시작한 계정. 응답이 오는 사이 401 로 세션이 끊기고 다른 계정이 로그인해도
        // 이 continuation 은 살아 있다 — 앞 계정의 성공으로 뒤 계정의 동의 상태를 비우면
        // 뒤 계정이 받아야 할 재수집·민감 동의를 건너뛴다.
        let ownerUserID = session?.user.id
        // collect 가 비어 있는 건 status 응답을 못 받은 경우다 — 그때만 가입 필수로 폴백한다.
        let collect = consentCollect.isEmpty ? Self.signupRequiredConsentTypes : consentCollect
        let request = Self.makeConsentsRequest(
            collect: collect,
            optional: consentOptional,
            agreedOptional: agreedOptional
        )
        guard !request.consents.isEmpty else {
            // 이 앱이 그릴 수 있는 유형이 하나도 없다 = 서버가 앞서 있다. 업데이트가 답이다.
            statusMessage = String(localized: "앱을 업데이트해야 동의를 진행할 수 있어요.")
            return
        }
        isBusy = true
        defer { isBusy = false }

        do {
            _ = try await recordConsentsRetrying(request, token: token)
            // 화면 상태는 **현재 세션이 그대로일 때만** 건드린다(위 ownerUserID 주석).
            guard session?.user.id == ownerUserID else { return }
            // 상태가 방금 바뀌었다 — 그 전에 떠난 조회의 답은 낡았으므로 버린다.
            invalidateInFlightConsentStatus(clearGateRequest: true)
            needsConsent = false
            // 방금 받은 유형은 더 받을 게 없다. 비우지 않으면 showConsentScreen 이 계속 true 라
            // 화면이 닫히지 않는다.
            consentCollect = []
            consentOptional = []
            consentPrechecked = []
            consentNeedsCollection = false
            // 방금 **동의로** 기록한 민감 유형은 서버 상태와 맞춘다 — 안 지우면 목소리 등록
            // 화면이 이미 받은 동의를 또 묻는다. 거절한 유형은 그대로 남아 그때 다시 묻는다.
            consentSensitiveMissing = consentSensitiveMissing.filter { !agreedOptional.contains($0) }
            // 마케팅을 이 화면에서 결정했으면 설정 토글도 함께 맞춘다. 안 맞추면 방금
            // 동의했는데 더보기 > 설정의 토글이 이전 값 그대로 '거부' 로 보인다.
            if collect.contains("marketing") {
                marketingConsentAgreed = agreedOptional.contains("marketing")
            }
            statusMessage = String(localized: "동의가 완료됐어요")
        } catch {
            if handleConsentVersionMismatch(error, action: .consent) { return }
            failAction(.consent, userFacingErrorMessage(error, fallback: String(localized: "동의 기록에 실패했어요. 다시 시도해 주세요")))
        }
    }

    /// 시트의 '동의' — 빠진 법정 동의를 서버에 기록한 뒤 시트를 닫는다. 기록이 실패하면 시트를 남겨 다시 누를 수 있게 한다.
    /// 안드로이드 `submitVoiceConsents` 와 같은 순서다.
    ///
    /// ⚠ **시트는 맨 마지막에 내린다.** 등록 화면은 시트가 내려가는 순간 '이 요청에 동의했는가' 를 보고 이어 만든다 —
    /// 기록 도중에 시트를 내리면 그 순간에는 동의 표식이 아직 없어 이어받기가 취소된다.
    func agreeToPendingSensitiveConsent() async {
        guard let request = pendingSensitiveConsent else { return }
        guard await recordSensitiveConsents(types: request.types) else { return }
        // 기록하는 동안 다른 시트로 바뀌었거나(로그아웃 등) 닫혔으면 그 시트의 동의로 적지 않는다.
        guard pendingSensitiveConsent?.id == request.id else { return }
        agreedSensitiveConsentRequestID = request.id
        pendingSensitiveConsent = nil
    }

    /// 민감 동의를 서버에 기록하고 빠진 목록에서 지운다 — 시트는 건드리지 않는다(내리는 쪽이 정한다).
    /// 시트가 물어본 유형만 `agreed: true` 로 기록한다. 성공하면 `consentSensitiveMissing` 에서 그 유형을 지운다 —
    /// 안 지우면 목소리 등록 화면이 이미 받은 동의를 또 묻는다.
    private func recordSensitiveConsents(types: [String]) async -> Bool {
        guard let token else {
            statusMessage = String(localized: "잠시 후 다시 시도해 주세요.")
            return false
        }
        clearActionError(.sensitiveConsent)
        let ownerUserID = session?.user.id
        let recordable = types.filter { Self.knownConsentTypes.contains($0) }
        guard !recordable.isEmpty else {
            statusMessage = String(localized: "앱을 업데이트해야 동의를 진행할 수 있어요.")
            return false
        }
        return await withBusy(else: false) {
            let version = Self.currentPolicyVersion
            let request = RecordConsentsRequest(
                consents: recordable.map { ConsentItemRequest(type: $0, agreed: true, version: version) }
            )
            do {
                _ = try await recordConsentsRetrying(request, token: token)
                guard session?.user.id == ownerUserID else { return false }
                // 위 `submitConsents` 와 같은 이유 — 진행 중인 조회의 답이 이 결과를 덮지 않게 한다.
                invalidateInFlightConsentStatus()
                consentSensitiveMissing.removeAll { recordable.contains($0) }
                return true
            } catch {
                if handleConsentVersionMismatch(error, action: .sensitiveConsent) { return false }
                failAction(.sensitiveConsent, userFacingErrorMessage(error, fallback: String(localized: "동의 기록에 실패했어요. 다시 시도해 주세요")))
                return false
            }
        }
    }

    // MARK: - 마케팅(광고성 정보 수신) 동의

    /// 설정 화면 진입 시 현재 마케팅 동의 상태를 서버에서 읽어 토글에 반영한다.
    /// `GET /user/consents` 는 유형별 최신값을 돌려주므로 marketing 의 agreed 를 그대로 쓴다.
    /// 실패해도 앱을 막지 않고 `marketingConsentLoadFailed` 로만 표시한다.
    /// Android `MainViewModel.loadMarketingConsent`.
    func loadMarketingConsent() async {
        guard let token, let ownerUserID = session?.user.id else { return }
        // 쓰는 동안에는 읽지 않는다 — 그 쓰기의 결과가 곧 최신값이고, 쓰기보다 먼저 서버에 닿은 조회의 답이
        // 뒤늦게 오면 방금 누른 값을 덮는다.
        guard !marketingConsentWriteInFlight else { return }
        // 직전 서버 확인값으로 곧바로 그린다 — 조회 답을 기다리는 동안 스위치가 비어 있지 않게(안드로이드 `MarketingConsentCache`).
        if marketingConsentAgreed == nil {
            marketingConsentAgreed = MarketingConsentCache().read(userID: ownerUserID)
        }
        let generation = marketingConsentGeneration
        marketingConsentLoadFailed = false
        do {
            let response = try await api.listConsents(token: token)
            // 기다리는 사이 토글했거나 계정이 바뀌었으면 이 답은 낡았다.
            guard session?.user.id == ownerUserID, generation == marketingConsentGeneration else { return }
            let agreed = response.consents.first { $0.consentType == "marketing" }?.agreed ?? false
            marketingConsentAgreed = agreed
            MarketingConsentCache().write(userID: ownerUserID, agreed: agreed)
        } catch {
            guard session?.user.id == ownerUserID, generation == marketingConsentGeneration else { return }
            marketingConsentLoadFailed = true
        }
    }

    /// 설정의 '광고성 정보 수신' 토글 변경. marketing 동의를 현재 정책 버전으로 재기록한다
    /// (누적 저장, 최신값이 현재 상태). 낙관적으로 즉시 반영하고, 실패하면 서버 값으로
    /// 되돌린다. Android `MainViewModel.updateMarketingConsent`.
    ///
    /// ⚠ **쓰는 동안에도 스위치를 누르게 둔다**(2026-10-29 두 앱 비교 — 예전 iOS 는 잠갔다). 그동안 누른 값은 화면에 곧바로
    /// 그리고, 쓰기가 끝나면 서버 값과 다를 때만 이어 보낸다 — 쓰기는 언제나 한 번에 하나다(`MarketingConsentNext`).
    func updateMarketingConsent(_ agreed: Bool) async {
        guard token != nil, session?.user.id != nil else {
            statusMessage = String(localized: "잠시 후 다시 시도해 주세요.")
            return
        }
        clearActionError(.marketing)
        if marketingConsentWriteInFlight {
            marketingConsentAgreed = agreed
            pendingMarketingConsent = agreed
            return
        }
        // 쓰기가 없을 때 스위치는 서버가 확인해 준 값이다(조회·캐시·직전 쓰기의 결과) — 실패하면 여기로 돌아간다.
        await sendMarketingConsent(agreed, rollbackTo: marketingConsentAgreed)
    }

    private func sendMarketingConsent(_ agreed: Bool, rollbackTo: Bool?) async {
        guard let token, let ownerUserID = session?.user.id else { return }
        // 토글로 정한 값이 우선이다 — 떠 있던 조회의 답이 덮지 못하게 세대를 올린다.
        marketingConsentGeneration &+= 1
        let generation = marketingConsentGeneration
        marketingConsentAgreed = agreed
        marketingConsentWriteInFlight = true
        var failure: Error?
        do {
            _ = try await api.recordConsents(
                RecordConsentsRequest(consents: [
                    ConsentItemRequest(type: "marketing", agreed: agreed, version: Self.currentPolicyVersion),
                ]),
                token: token
            )
        } catch {
            failure = error
        }
        // 기다리는 사이 계정이 바뀌었으면 화면은 새 계정의 것이다 — 건드리지 않는다(잠금은 계정 정리가 푼다).
        guard session?.user.id == ownerUserID, generation == marketingConsentGeneration else { return }
        marketingConsentWriteInFlight = false
        // 확정된 값을 기억한다 — 이어 보내기 **전에** 적어, 이어 보낸 쓰기가 실패해도 캐시는 서버 값을 가리킨다.
        if failure == nil { MarketingConsentCache().write(userID: ownerUserID, agreed: agreed) }
        let queued = pendingMarketingConsent
        pendingMarketingConsent = nil
        switch MarketingConsentNext.after(sent: agreed, rollbackTo: rollbackTo, succeeded: failure == nil, queued: queued) {
        case let .send(next, serverValue):
            await sendMarketingConsent(next, rollbackTo: serverValue)
        case let .settle(shown, failed):
            marketingConsentAgreed = shown
            // ⚠ **성공 토스트를 되살리지 말 것**(안드로이드와 같은 조치, 2026-08-11). 스위치가 이미 결과를 보여준다 — 실패만 알린다.
            guard failed, let failure else { return }
            if handleConsentVersionMismatch(failure, action: .marketing) { return }
            failAction(.marketing, userFacingErrorMessage(failure, fallback: String(localized: "수신 설정 변경에 실패했어요. 다시 시도해 주세요")))
        }
    }

    // MARK: - 음성 생체정보 동의 철회

    /// 철회가 끝났다는 안내 — 동의 내역 화면이 위쪽 토스트로 띄운다(안드로이드 `msg_voice_consent_withdrawn` 과 같은 문장).
    nonisolated static var voiceConsentWithdrawnMessage: String {
        String(localized: "음성 생체정보 동의를 철회했어요. 등록한 목소리가 삭제됐어요.")
    }

    /// 철회가 안 됐다는 기본 문장 — 철회 행 아래 빨간 글자다(안드로이드 `msg_voice_consent_withdraw_failed` 와 같은 문장).
    nonisolated static var voiceConsentWithdrawFailedMessage: String {
        String(localized: "동의 철회에 실패했어요. 다시 시도해 주세요.")
    }

    /// 동의 내역 화면의 '동의 철회'. 등록한 목소리·녹음 원본·생성 음성이 서버에서
    /// 영구 삭제되고, 그 목소리로 울리던 알람은 기본 목소리(미나)로 바뀐다.
    ///
    /// ⚠ **철회로 사라질 목소리 id 를 POST 전에 서버에서 확정한다.** 화면 상태만 믿으면
    /// 프리로드가 아직 안 끝났거나 실패했을 때 대상이 0개가 되어, 철회한 목소리가 그
    /// 기기에서 계속 울린다. 확정하지 못하면 **철회를 시작하지 않는다** — 아직 아무것도
    /// 지우지 않은 상태라 재시도가 안전하고, 지운 뒤 실패하면 되돌릴 방법이 없다.
    ///
    /// 반환값은 성공 여부다(호출부가 기록을 다시 읽을지 판단한다).
    @discardableResult
    func withdrawVoiceBiometricConsent(
        voiceStudio: VoiceStudioViewModel?,
        alarmStore: LocalAlarmStore?,
        audioCache: AudioCacheStore?
    ) async -> Bool {
        guard let token else {
            statusMessage = String(localized: "잠시 후 다시 시도해 주세요.")
            return false
        }
        clearActionError(.withdrawal)
        let userID = session?.user.id

        let revokedVoiceIDs: [String]
        do {
            let profiles = try await AlarmTalkAPI.shared.listVoiceProfiles(token: token)
            // 시스템(기본) 목소리는 내 생체정보가 아니라 철회와 무관하다.
            revokedVoiceIDs = profiles.filter { $0.isSystem != true }.map(\.id).filter { !$0.isEmpty }
        } catch {
            failAction(.withdrawal, userFacingErrorMessage(error, fallback: Self.voiceConsentWithdrawFailedMessage))
            return false
        }

        do {
            _ = try await api.recordConsents(
                RecordConsentsRequest(consents: [
                    ConsentItemRequest(type: "voice_biometric", agreed: false, version: Self.currentPolicyVersion),
                ]),
                token: token
            )
        } catch {
            if handleConsentVersionMismatch(error, action: .withdrawal) { return false }
            failAction(.withdrawal, userFacingErrorMessage(error, fallback: Self.voiceConsentWithdrawFailedMessage))
            return false
        }

        // 1) 서버가 지웠다고 확인해 준 것부터 **세션 가드보다 먼저** 로컬에서 끊는다.
        if let alarmStore {
            voiceStudio?.degradeAlarms(
                usingVoiceProfileIDs: revokedVoiceIDs,
                alarmStore: alarmStore,
                audioCache: audioCache
            )
        }
        // 2) 여기부터는 **이 계정 화면의 상태**라 세션이 바뀌었으면 건드리지 않는다.
        guard session?.user.id == userID else { return true }
        if !consentSensitiveMissing.contains("voice_biometric") {
            consentSensitiveMissing.append("voice_biometric")
        }
        // 화면 안내는 동의 내역 화면의 위쪽 토스트가 한다(`voiceConsentWithdrawnMessage`) — 여기 값은 로그인한 동안 그리는 곳이 없다.
        statusMessage = Self.voiceConsentWithdrawnMessage
        // 3) 서버가 방금 지운 내 목소리를 목록에서도 걷는다 — 안드로이드는 같은 자리에서 목록을 다시 받는다
        //    (`ui/main/MainViewModelAuthActions.kt`). 예전 iOS 는 푸시나 다음 진입 갱신(60초 창이면 건너뛴다)까지 지운 목소리를
        //    그대로 보여 줬다(2026-10-29 두 앱 비교). 진행 중인 갱신에 막히지 않게 `force` 로 받는다.
        await voiceStudio?.refresh(session: session, force: true)
        return true
    }

    /// 업데이트 전 버전이 끝내지 못한 로그아웃·탈퇴 신청 때 이 기기의 푸시 토큰을 서버에서 지우는 훅.
    /// `AlarmTalkApp` 이 `PushNotificationCoordinator` 를 꽂는다 — 여기서 코디네이터를
    /// 직접 들면 순환 참조가 된다(코디네이터의 `onVoiceChanged` 와 같은 방식).
    var onSignOutUnregisterPush: (String, String?, @escaping @Sendable () -> Bool) async -> Bool = { _, _, _ in true }
    /// 서버가 이 계정의 푸시 등록을 이미 지웠을 때(탈퇴 신청 — user.ts) 또는 지웠을 수 있을 때(자동 만료) 기기 쪽 등록
    /// 기록만 비운다 — 다음 등록이 서버에 다시 올리게. launch 에서 `PushNotificationCoordinator.clearRegistrationCache` 로 꽂는다.
    var onServerRemovedPushRegistration: @MainActor () async -> Void = {}

    /// 로그아웃·탈퇴 때 **이 기기의 OS 알람 예약을 끊는** 훅.
    ///
    /// ⚠ 계정을 떠났는데 알람이 울리면 안 된다 — 로그아웃 상태에서는 알람 화면에 들어갈 수 없어
    /// 끌 방법도 없다(`stopAllScheduledAlarms` 주석).
    ///
    /// 예약을 끊고 **떠나는 계정의 행은 `enabled = false` 로 둔다**(2026-08-19 지시).
    /// 인자로 그 계정을 넘기는 이유가 여기 있다 — 남의 계정 행까지 끄면 자동 401 로
    /// 세션만 잃은 사람의 알람이 영영 꺼진다(`stopAllScheduledAlarms` 주석).
    ///
    /// ⚠ **자동 401 에서는 부르지 않는다.** 토큰이 낡은 것뿐인데 내일 아침 알람을
    /// 조용히 없애면 안 된다 — `signOut(revokeOnServer:)` 이 아니라 명시적 경로에서만 건다.
    /// - Returns: 뒷정리가 **실제로 끝났는가**. 저장소가 로드되지 않아 물러선 경우 `false` —
    ///   그때 복구 표시를 지우면 되짚을 근거가 사라진다(Codex #699 P1).
    var onLeaveAccountStopAlarms: (String?) async -> Bool = { _ in true }

    /// **세션이 끝나기 직전에 소유자 미기록 알람에 그 계정을 새기는** 훅.
    ///
    /// ⚠ 자동 401 과 명시적 로그아웃 **양쪽에서** 부른다. 세션이 끝난 뒤에는 그 행들이
    /// 누구 것이었는지 알 길이 없고, 그러면 다음 계정이 그것들을 자기 것으로 오인한다
    /// (`LocalAlarmStore.claimUnownedAlarms` 주석). 안드로이드도 로그아웃 경로에서
    /// `claimUnownedAlarmsFor` 로 같은 일을 한다.
    /// - Returns: **실제로 새겼는가.** 저장소가 로드되지 않아 물러선 경우 `false` —
    ///   그때 만료 표시를 지우면 그 계정의 옛 행이 누구 것인지 알 길이 사라진다(Codex #699 P1).
    var onSessionEndClaimAlarms: (String?) async -> Bool = { _ in true }

    /// **끊긴 로그아웃을 이어서 끝낸다.** 다음 실행이 `PendingSignOutStore` 표시를 보고 부른다.
    ///
    /// ⚠ 로컬 세션만 지우면 부족하다(Codex #699 P2). 원래 태스크가 들고 있던 **서버 쪽
    /// 뒷정리가 함께 사라졌기 때문이다** — 기기 토큰이 그 계정에 묶인 채라 **로그아웃한
    /// 사용자에게 그 계정의 알림이 계속 오고**, 서버 토큰도 유효한 채 남는다.
    /// 그래서 여기서 순서대로 마저 한다: 푸시 해제 → 토큰 폐기 → 로컬 세션 정리.
    /// (순서가 뒤바뀌면 폐기가 먼저 `token_epoch` 를 올려 해제가 401 로 죽는다.)
    /// **서버 쪽 뒷정리만** 마저 한다. 로컬 세션은 건드리지 않는다.
    ///
    /// ⚠ 끊긴 로그아웃을 이어서 끝내려는데 **그 사이 다른 계정이 로그인해 있는** 경우가 있다.
    /// 그때 `finishInterruptedSignOut()` 을 부르면 **지금 쓰고 있는 사람을 로그아웃시킨다.**
    /// 서버 쪽(떠난 계정의 푸시 바인딩·토큰)만 정리하고 물러선다.
    /// 로그인 확정 **전에** 자동 만료 계정의 소유자 미기록 행을 그 계정으로 새긴다.
    ///
    /// 저장소 로드를 기다린 뒤 새기므로, 콜드 스타트에서 로드보다 로그인이 빨라도 놓치지 않는다.
    /// 새길 것이 없으면 아무 일도 하지 않는다.
    /// - Returns: 표시를 내려도 되는가(새길 것이 없었거나, 실제로 새겼다).
    private func claimAlarmsForExpiredOwnerBeforeSignIn() async -> Bool {
        guard let expired = SessionExpiryStore.expiredOwnerUserId else { return true }
        return await onSessionEndClaimAlarms(expired)
    }

    func finishInterruptedServerCleanupOnly(for userId: String?) async {
        await serializeAuthServerMutation { [weak self] in await self?.runInterruptedServerCleanup(for: userId) }
    }

    private func runInterruptedServerCleanup(for userId: String?) async {
        let cleaned = await Self.runServerSignOutCleanup(
            token: PendingSignOutStore.serverCleanupToken(for: userId),
            ownerUserId: userId,
            unregister: onSignOutUnregisterPush,
            api: api,
            stillNeeded: { PendingSignOutStore.isPending(userId) }
        )
        if cleaned { PendingSignOutStore.clear(userId) }
    }

    func finishInterruptedSignOut(for userId: String?) async {
        await serializeAuthServerMutation { [weak self] in await self?.runInterruptedSignOut(for: userId) }
    }

    private func runInterruptedSignOut(for userId: String?) async {
        // ⚠ **그 계정의 토큰만 쓴다**(Codex #699 P1). 예전에는 `session?.token` 을 먼저 봤는데,
        // 이 뒷정리가 도는 사이에 **다른 계정이 로그인해 있을 수 있다** — 그러면 지금 쓰는
        // 사람의 토큰으로 푸시를 떼고 폐기하고, 이어지는 `signOut` 이 그 사람을 로그아웃시킨다.
        // 살아 있는 세션 토큰은 **그 세션이 바로 그 계정일 때만** 쓴다.
        let sameAccount = session?.user.id.nilIfBlank == userId?.nilIfBlank
        let revokeToken = PendingSignOutStore.serverCleanupToken(for: userId)
            ?? (sameAccount ? session?.token.nilIfBlank : nil)
        let cleaned = await Self.runServerSignOutCleanup(
            token: revokeToken,
            ownerUserId: userId,
            unregister: onSignOutUnregisterPush,
            api: api,
            stillNeeded: { PendingSignOutStore.isPending(userId) }
        )
        // ⚠ **철회됐는지 다시 본다**(Codex #699 P1). 위 서버 왕복이 도는 사이에 그 사용자가
        // 탈퇴를 철회할 수 있는데, 그때 세션 id 는 **그대로**라 계정 비교만으로는 못 걸러진다.
        // 그대로 나아가면 **방금 계정을 되살린 사람을 로그아웃시킨다.**
        guard PendingSignOutStore.isPending(userId) else { return }
        // ⚠ **그 계정이 아직 활성일 때만 세션을 비운다.** await 사이에 다른 계정의 세션을 받았으면 그 세션을 끊게 된다.
        // 세션이 비면 첫 화면이 같은 설치 식별자로 다시 받는다(서버가 탈퇴 계정의 설치 행을 뗐으면 새 계정이 온다).
        if let current = session, current.user.id.nilIfBlank == userId?.nilIfBlank {
            signOut(revokeOnServer: false)
        }
        if cleaned { PendingSignOutStore.clear(userId) }
    }

    /// 서버 쪽 로그아웃 뒷정리 — **푸시 해제 → 토큰 폐기** 순서.
    ///
    /// - Returns: 둘 다 끝났는가. ⚠ **실패를 성공으로 보고하지 말 것**(Codex #699 P2).
    ///   호출부는 이 값으로 복구 표시를 내릴지 정한다 — 오프라인이나 5xx 에서 표시를
    ///   지우면 **다음 실행이 재시도할 근거를 잃고**, 기기는 떠난 계정에 묶인 채 알림을
    ///   계속 받는다.
    ///
    /// 401 은 **성공으로 본다** — 그 토큰은 이미 폐기됐다는 뜻이라, 실패로 치면 지울 수도
    /// 없는 것을 영원히 재시도하게 된다.
    /// - Parameter stillNeeded: **각 서버 호출 직전에** 다시 묻는다. 그 사이에 사용자가
    ///   탈퇴를 철회하면 그 계정은 **되살아난 상태**인데, 그대로 `/auth/logout` 을 부르면
    ///   `token_epoch` 가 올라가 **방금 되살린 세션이 죽는다**(Codex #699 P1).
    ///   로컬 `signOut` 만 막는 것으로는 늦다 — 서버 쪽은 이미 벌어진 뒤다.
    static func runServerSignOutCleanup(
        token: String?,
        ownerUserId: String?,
        unregister: (String, String?, @escaping @Sendable () -> Bool) async -> Bool,
        api: AuthAPIProviding,
        stillNeeded: @escaping @Sendable () -> Bool = { true }
    ) async -> Bool {
        guard let token = token?.nilIfBlank else { return true }
        guard stillNeeded() else { return false }
        let unregistered = await unregister(token, ownerUserId, stillNeeded)
        // ⚠ **해제가 실패했으면 토큰을 폐기하지 말 것**(Codex #699 P2). 폐기는 `token_epoch`
        // 를 올려 그 토큰을 죽인다 — 다음 실행이 재시도하려 해도 **401 이 영원히** 돌아오고,
        // 떠난 계정의 푸시 바인딩은 그대로 남는다. 재시도할 수 있게 토큰을 살려 둔다.
        guard unregistered else { return false }
        // ⚠ 해제가 도는 사이에 철회됐을 수 있다 — 폐기는 되돌릴 수 없다.
        guard stillNeeded() else { return false }
        do {
            try await api.logout(token: token)
            return true
        } catch {
            // 401 은 이미 폐기됐다는 뜻이라 성공으로 본다 — 아니면 지울 수도 없는 것을
            // 영원히 재시도하게 된다.
            // 403 `ACCOUNT_PENDING_DELETION` 도 같다: 유예 계정은 백엔드가 폐기를 **허용하지
            // 않으므로**(탈퇴 철회·푸시 해제만 통과) 실패로 치면 재시도가 영원히 돈다.
            // 그 상태에서 토큰이 살아 있는 것은 **의도된 것**이다 — 그래야 탈퇴를 철회한다.
            let apiError = error as? APIError
            return apiError?.isUnauthorized == true || apiError?.isAccountPendingDeletion == true
        }
    }

    /// 계정을 떠날 때(명시적 로그아웃·탈퇴) 그 계정의 **취향**을 지운다 — 마지막에 쓴 목소리,
    /// 문구 종류·테마·직접 입력 문구, 문구 설정, 받았던 알람을 내 목소리로 올릴 차례(`ReceivedAlarmPromotionStore`).
    ///
    /// ⚠ **목소리 교체 표식(`VoiceReplacementMarkerStore`)은 지우지 않는다.**
    /// 취향은 계정과 함께 떠나도 되지만 그 표식은 **남아 있는 로컬 알람의 안전
    /// 기준**이다 — 로그아웃은 알람을 끄기만 하고 지우지 않으므로, 지우면 그 사이의
    /// 교체를 다시 로그인한 기기가 '처음 봤다' 로 읽어 영영 강등하지 않는다.
    private func clearAccountPreferences(_ userID: String?) {
        DefaultVoicePreferenceStore().clear(userID: userID)
        DynamicPromptPreferenceStore().clear(userID: userID)
        DynamicPromptPreferences.clear(userID: userID)
        ReceivedAlarmPromotionStore().clear(userID: userID)
    }

    /// **세션을 비운다.** 로그아웃 버튼은 없다(2026-12-30) — 지금 부르는 곳은 데이터 삭제·탈퇴 유예 떠나기와, 업데이트 전
    /// 버전이 끝내지 못한 로그아웃 뒷정리(`finishInterruptedSignOut`)뿐이다. 세션이 비면 첫 화면이 설치 식별자로 세션을 받는다.
    ///
    /// - Parameter revokeOnServer: 서버 토큰 폐기(`/auth/logout`)를 **여기서** 할지. 계정을 떠나는 경로는 `false` 로
    ///   부른다 — 푸시 토큰 해제를 먼저 끝내야 하는데, 여기서 폐기를 띄우면 그 둘이 경주해 해제가 401 로 죽는다.
    func signOut(message: String? = nil, revokeOnServer: Bool = true) {
        // ⚠ **자동으로 끊긴 계정을 남긴다**(Codex #699 P1). 비로그인 상태에서 어떤 알람을
        // 되살려도 되는지 가르는 유일한 근거다 — 자동 401 과 명시적 로그아웃은 둘 다
        // 세션이 비지만 알람에 대한 기대가 정반대다(`SessionExpiryStore`).
        // 명시적 로그아웃·탈퇴는 `revokeOnServer: false` 로 들어오거나 곧바로 `clear()` 한다.
        if revokeOnServer {
            SessionExpiryStore.markSessionExpired(userId: session?.user.id)
            // ⚠ **자동 만료면 이 기기의 푸시 등록 확인도 내린다**(코덱스 #904). 끊긴 이유가 탈퇴 신청이었으면 서버가 그
            //   계정의 푸시 행을 이미 지웠다 — 그 사이 다른 기기가 다시 로그인해 철회했으면 이 기기는 유예 코드 대신
            //   `TOKEN_REVOKED` 를 받는다. 확인을 남겨 두면 같은 실행에서 같은 계정으로 다시 로그인해도 등록을 건너뛰어
            //   플랜·목소리 변경 푸시를 놓친다. 내리면 다음 로그인이 한 번 더 올릴 뿐이다. 등록·해제와 같은 줄에 태운다
            //   (`PushNotificationCoordinator.invalidateRegistration`) — 이 함수는 동기라 기다리지는 않는다.
            let invalidate = onServerRemovedPushRegistration
            Task { await invalidate() }
        }
        // ⚠ **세션을 비우기 전에** 소유자를 새긴다 — 뒤에 하면 누구 것인지 알 수 없다.
        //
        // 여기(자동 401)는 동기 경로라 기다릴 수 없다. 콜드 스타트 중이면 저장소가 아직
        // 로드 전이라 이 시도가 **빈 배열을 새기고 끝난다** — 그래서 위에서 남긴
        // `SessionExpiryStore` 를 근거로 **로드가 끝난 뒤 다시 시도**한다(`AlarmTalkApp`).
        let claimingUserID = session?.user.id
        Task { await onSessionEndClaimAlarms(claimingUserID) }
        // W2: 로컬 세션을 지우기 전에 서버 토큰을 폐기(token_epoch 상향)한다.
        // best-effort — 네트워크 실패/만료 토큰이어도 로그아웃은 그대로 진행한다.
        // 이미 폐기/만료된 토큰으로 호출되는 경로(401 핸들러 등)에서도 안전하다.
        if revokeOnServer, let revokeToken = session?.token.nilIfBlank {
            let api = self.api
            Task.detached {
                try? await api.logout(token: revokeToken)
            }
        }
        KeychainStore.deleteSession()
        session = nil
        resetUserScopedState(message: message)
    }

    /// 계정에 딸린 화면 상태를 처음으로 되돌린다 — 세션을 비울 때(`signOut`)와 설치가 **다른 계정**의 세션을 받았을 때
    /// (`adoptInstalledSession`) 같은 목록을 쓴다. 안드로이드 `clearUserScopedRemoteState` 와 같다.
    private func resetUserScopedState(message: String?) {
        // 세션이 끝났다(또는 바뀌었다) — 떠 있던 요청의 응답은 다음 세션에 적지 않는다(`sessionRevision`).
        sessionRevision &+= 1
        invalidateInFlightConsentStatus(clearGateRequest: true)
        pendingDeletion = false
        needsConsent = false
        // 동의 수집 상태도 계정별이다 — 앞 계정의 '받을 게 없음' 이 새 계정에 새면
        // 새 계정이 받아야 할 재수집·민감 동의를 건너뛴다.
        consentNeedsCollection = false
        consentCollect = []
        consentOptional = []
        consentPrechecked = []
        consentSensitiveMissing = []
        // 떠 있던 민감 동의 시트도 앞 계정의 것이다 — 남기면 다음 계정이 게이트를 지나는 순간 자기가 부르지 않은 시트를
        // 보고, 이미 준 동의를 또 기록한다(안드로이드 `clearUserScopedRemoteState` 의 `pendingSensitiveConsent`).
        pendingSensitiveConsent = nil
        actionError = nil
        consentIsReconsent = false
        consentStatusChecked = false
        // 떠 있던 계정 요청의 응답은 앞 계정의 것이라 순번을 앞질러 버린다 — 그 옛 plan 이 새 계정의
        // 세션에 적히지 않게.
        accountAnswerSeq = accountRequestSeq
        // 지금까지 뜬 표는 전부 끝난 로그인의 것이다 — 같은 계정으로 다시 로그인해도 그 응답을
        // '토큰만 구른 같은 로그인' 으로 읽지 않는다(`isTokenRolledWithinSignIn`).
        signedOutRequestSeq = accountRequestSeq
        // 사용자 범위 상태 초기화 — 계정 전환 시 옛 사용자 값이 새지 않게 한다.
        // Android `clearUserScopedRemoteState` 와 동등.
        marketingConsentAgreed = nil
        // 떠 있던 조회·쓰기의 답은 앞 계정의 것이다 — 세대를 올려 버리고, 쓰기 잠금도 푼다.
        marketingConsentGeneration &+= 1
        marketingConsentWriteInFlight = false
        // 앞 계정에서 쓰는 중에 누른 값이 남으면 다음 계정의 첫 쓰기가 끝날 때 그 계정으로 나간다.
        pendingMarketingConsent = nil
        marketingConsentLoadFailed = false
        statusMessage = message
    }



    // MARK: - Testing support
    //
    // 단위 테스트가 Keychain 을 거치지 않고 session 을 직접 채우기 위한 internal 진입점.
    // 운영 코드(production)는 이 메서드를 호출하지 않는다. `@testable import AlarmTalk`
    // 에서만 접근 가능하도록 internal 가시성을 유지.
    func _setSessionForTesting(_ value: AuthSession?) {
        session = value
    }
}
