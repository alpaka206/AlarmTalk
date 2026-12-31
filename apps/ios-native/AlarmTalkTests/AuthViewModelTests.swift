import Combine
import Foundation
import XCTest
@testable import AlarmTalk

/// `AuthViewModel` — 세션 분기(로그인 없음, 2026-12-30 — `docs/spec/session-and-auth.md` 「로그인 없음」).
///
/// 검증 대상
///   1. `refreshUser` 의 status code 별 분기
///      - 401 → 같은 설치 식별자로 세션을 되찾는다(`recoverSession`)
///      - 403 → 세션 유지 / 403 `ACCOUNT_PENDING_DELETION` → 설치 요청의 `created` 로 탈퇴·계정 이동을 가른다
///      - 5xx → 세션 유지
///      - URLError(네트워크 단절) → 세션 유지
///      - APIError.invalidResponse → 세션 유지
///   2. 첫 실행·옛 로그인 세션 바꾸기(`ensureSession`·`restoreSession`)
@MainActor
final class AuthViewModelTests: XCTestCase {

    /// 마케팅 동의 캐시(`MarketingConsentCache`)는 앱 기본 저장소에 산다 — 앞 테스트가 적은 값이 다음 테스트의 첫 그림이 되지 않게
    /// 매번 비운다.
    override func setUp() {
        super.setUp()
        UserDefaults.standard.removeObject(forKey: "marketing_consent_cache.user_id")
        UserDefaults.standard.removeObject(forKey: "marketing_consent_cache.agreed")
    }

    func testBackgroundRenewalPublishesTheStoredTokenToMemory() async throws {
        PendingSignOutStore.removeAll()
        let api = MockAuthAPI()
        let original = makeEmailSession()
        var refreshedUser = original.user
        refreshedUser.plan = "personal"
        api.meResult = .success(refreshedUser)
        api.meRolledToken = "rolled-token"
        let model = AuthViewModel(api: api)
        model._setSessionForTesting(original)
        try KeychainStore.saveSession(original)
        addTeardownBlock { KeychainStore.deleteSession() }

        await BackgroundSyncTask.renewSessionTokenIfNeeded(api: api, auth: model)

        XCTAssertEqual(model.session?.token, "rolled-token")
        XCTAssertEqual(model.session?.token, KeychainStore.readSession()?.token)
        XCTAssertEqual(model.session?.user.plan, "personal")
    }

    /// 배경 갱신이 받은 plan 은 세션과 **예약 게이트가 읽는 권한 스냅샷**에 함께 적힌다 — 세션에만 적으면 예약·울림
    /// 게이트가 옛 등급으로 돈다(`EntitlementWriter.renewSession`).
    func testBackgroundRenewalWritesPlanToAccessSnapshot() async throws {
        PendingSignOutStore.removeAll()
        let api = MockAuthAPI()
        let original = makeEmailSession()
        var refreshedUser = original.user
        refreshedUser.plan = "plus"
        api.meResult = .success(refreshedUser)
        api.meRolledToken = "rolled-token"
        let model = AuthViewModel(api: api)
        model._setSessionForTesting(original)
        try KeychainStore.saveSession(original)
        addTeardownBlock {
            KeychainStore.deleteSession()
            AccessSnapshotStore().clear(userID: original.user.id)
        }

        await BackgroundSyncTask.renewSessionTokenIfNeeded(api: api, auth: model)

        XCTAssertEqual(model.session?.user.plan, "plus")
        XCTAssertEqual(KeychainStore.readSession()?.user.plan, "plus")
        XCTAssertEqual(AccessSnapshotStore().read(userID: original.user.id).userPlan, "plus")
    }

    /// **계정 응답마다 받아 적기를 다시 깨운다 — 값이 같아도**(Codex #837). 이 기기의 지역 변경을 올리다
    /// 실패하면 서버는 다음 `/auth/me` 에 **같은 옛 값**을 준다. 받아 적기(`AlarmTalkApp` 의
    /// `accountPromptSettingsKey`)가 값만 보면 그때 다시 돌지 않아 밀린 변경이 앱을 다시 띄울 때까지 안 올라간다.
    /// 실패한 조회는 응답이 아니다 — 깨우지 않는다(다시 올리기가 헛돌지 않게).
    func testAccountAnswerRevisionAdvancesOnEveryAnswerEvenWhenSettingsAreUnchanged() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        addTeardownBlock { KeychainStore.deleteSession() }
        let before = vm.accountAnswerRevision

        api.meResult = .success(session.user)
        await vm.refreshUser()
        let afterFirst = vm.accountAnswerRevision
        XCTAssertGreaterThan(afterFirst, before)

        // 같은 옛 값이 또 온다.
        await vm.refreshUser()
        XCTAssertGreaterThan(vm.accountAnswerRevision, afterFirst)
        XCTAssertEqual(vm.session?.user.dynamicPromptSettings, session.user.dynamicPromptSettings)

        // 오프라인 — 응답이 아니다.
        let beforeFailure = vm.accountAnswerRevision
        api.meResult = .failureRaw(URLError(.notConnectedToInternet))
        await vm.refreshUser()
        XCTAssertEqual(vm.accountAnswerRevision, beforeFailure)
    }

    /// **계정 설정을 올리기 전에 떠난 `/auth/me` 는 설정을 되돌리지 않는다**(Codex #837). 그 요청은 올리기 전의
    /// 설정(서울)을 읽었는데, 올리기(도쿄)가 끝나 '안 올라간 변경' 표시를 내린 **뒤에** 도착한다. 그대로 쓰면 세션이
    /// 서울로 돌아가고 받아 적기가 그 옛 값을 기기에 적는다. 울타리(`promptSettingsAnswerFence`) 이하의 응답은
    /// 설정만 지금 세션의 값을 지킨다 — plan 등 나머지는 그대로 반영된다.
    func testAccountAnswerSentBeforePromptSettingsUploadDoesNotRevertSettings() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        var session = makeEmailSession()
        let seoul = DynamicPromptSettings(
            weather: DynamicPromptWeatherSettings(country: "대한민국", city: "서울", region: "kr-seoul")
        )
        let tokyo = DynamicPromptSettings(
            weather: DynamicPromptWeatherSettings(country: "일본", city: "도쿄", region: "jp-tokyo")
        )
        session.user.dynamicPromptSettings = seoul
        vm._setSessionForTesting(session)
        addTeardownBlock { KeychainStore.deleteSession() }

        // 앞서 떠난 조회는 올리기 전의 서울을 읽었다.
        api.meResult = .success(session.user)
        api.beforeMeResponse = {
            api.beforeMeResponse = nil
            // 그 사이 도쿄를 올리고, 올리기 뒤의 확인 조회는 도쿄를 받는다.
            var fresh = session.user
            fresh.dynamicPromptSettings = tokyo
            api.meResult = .success(fresh)
            await vm.updateProfile(dynamicPromptSettings: tokyo)
            XCTAssertEqual(vm.session?.user.dynamicPromptSettings?.weather.region, "jp-tokyo")
        }
        await vm.refreshUser()

        XCTAssertEqual(api.updateProfileCallCount, 1)
        XCTAssertEqual(
            vm.session?.user.dynamicPromptSettings?.weather.region, "jp-tokyo",
            "올리기 전에 떠난 조회가 서울로 되돌렸다"
        )
    }

    /// **앞 올리기가 도는 사이 고친 계정 설정도 결국 올라간다**(Codex #837). 두 번째 `updateProfile` 은 `isBusy` 에
    /// 막히는데, 예전에는 그대로 버려져 그 변경(사주)이 다음 계정 응답까지 기기에만 남았다. 앞 올리기가 끝나면 밀린
    /// 표시를 보고 한 번 더 올린다 — 밀린 묶음은 이 기기 값, 나머지는 서버 값이다.
    func testPromptSettingsEditedDuringABusyUploadIsUploadedAfterward() async throws {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let session = makeEmailSession()
        let userID = session.user.id
        vm._setSessionForTesting(session)
        addTeardownBlock {
            KeychainStore.deleteSession()
            DynamicPromptPreferences.clear(userID: userID)
        }
        let tokyoRegion = try XCTUnwrap(WeatherRegions.byKey("jp-tokyo"))
        var tokyo = DynamicPromptPreferences()
        tokyo.weatherCountry = tokyoRegion.legacyCountry
        tokyo.weatherCity = tokyoRegion.legacyCity
        XCTAssertTrue(tokyo.saveLocalEdit(userID: userID))
        // 서버는 도쿄 올리기를 받아 확인 조회에 도쿄를 준다.
        var confirmed = session.user
        confirmed.dynamicPromptSettings = tokyo.toSettings()
        api.meResult = .success(confirmed)
        let retrySent = expectation(description: "밀린 설정의 두 번째 요청")
        let retryFinished = expectation(description: "두 번째 요청의 응답 처리 완료")
        let held = HeldMeResponses(arrivals: [2: retrySent])
        defer { held.release(2) }
        api.beforeUpdateProfileResponse = {
            guard api.updateProfileCallCount == 2 else { return }
            await held.hold(2)
            var latest = session.user
            latest.dynamicPromptSettings = api.lastUpdateProfileRequest?.dynamicPromptSettings
            api.meResult = .success(latest)
        }
        api.beforeMeResponse = {
            api.beforeMeResponse = nil
            // 확인 조회가 떠 있는 사이 사주를 고쳤다 — 이 올리기는 `isBusy` 에 막힌다.
            var edited = DynamicPromptPreferences.load(userID: userID)
            edited.fortuneGender = "여성"
            edited.fortuneBirthDate = "1990-01-01"
            edited.fortuneBirthTime = "07:31~09:30"
            edited.saveLocalEdit(userID: userID)
            await vm.updateProfile(dynamicPromptSettings: edited.toSettings())
        }

        await vm.updateProfile(dynamicPromptSettings: tokyo.toSettings())
        await fulfillment(of: [retrySent], timeout: 5)

        XCTAssertEqual(api.updateProfileCallCount, 2, "막힌 사주 변경을 다시 올리지 않았다")
        let resent = try XCTUnwrap(api.lastUpdateProfileRequest?.dynamicPromptSettings)
        XCTAssertEqual(resent.fortune.birthDate, "1990-01-01")
        XCTAssertEqual(resent.weather.region, "jp-tokyo")
        XCTAssertTrue(DynamicPromptPreferences.hasUnsyncedChange(userID: userID), "응답 전에는 미전송 표시를 지우지 않는다")

        // 요청 횟수는 시작할 때 오른다. 완료로 읽으면 느린 러너에서 markPushed 전에 검사하게 된다.
        // 응답을 풀어 준 뒤 확인 조회까지 마치고 isBusy가 내려갈 때를 기다린다.
        let completion = vm.$isBusy.dropFirst().filter { !$0 }.first().sink { _ in
            retryFinished.fulfill()
        }
        defer { completion.cancel() }
        held.release(2)
        await fulfillment(of: [retryFinished], timeout: 5)
        XCTAssertFalse(DynamicPromptPreferences.hasUnsyncedChange(userID: userID))
    }

    /// 회귀(Codex #837 11차): **설정 화면은 같은 내용의 `/auth/me` 도 새 응답으로 보고 기기 값을 다시 읽는다.** 값만
    /// 관찰하면 앞서 키체인 받아 적기가 실패했다가 같은 내용의 다음 응답에서 성공해도 화면이 옛 스냅샷에 남고, 그
    /// 스냅샷에서 다른 묶음을 고치면 옛 값 전체가 올라간다. 화면이 쓰는 관찰 함수(`SettingsView.observation(of:)`)를
    /// 실제 뷰모델로 돌린다.
    func testSettingsScreenObservationChangesOnEveryAccountAnswerEvenWithSameSettings() async throws {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        var user = makeEmailSession().user
        let seoul = try XCTUnwrap(WeatherRegions.canonicalLabels(key: "kr-seoul"))
        user.dynamicPromptSettings = DynamicPromptSettings(
            weather: DynamicPromptWeatherSettings(country: seoul.country, city: seoul.city, region: "kr-seoul")
        )
        vm._setSessionForTesting(AuthSession(token: "test-jwt", user: user))
        addTeardownBlock { KeychainStore.deleteSession() }
        api.meResult = .success(user)

        await vm.refreshUser()
        let first = SettingsView.observation(of: vm)
        await vm.refreshUser()
        let second = SettingsView.observation(of: vm)

        XCTAssertEqual(first.settings, second.settings, "전제: 두 응답의 계정 설정은 같다")
        XCTAssertNotEqual(first, second, "같은 내용의 응답에 설정 화면이 다시 읽지 않는다")
    }

    /// 회귀(Codex #837 11차): **로그아웃 전에 보낸 설정 PATCH 의 응답은, 같은 계정으로 다시 로그인한 새 세션에 적지 않는다.**
    /// 계정 id 만 보면 통과한다 — 그러면 앞 세션의 응답이 새 세션의 설정을 옛 값으로 덮고(받아 적기가 그 옛 값을 기기에
    /// 적는다), 새 세션에 떠 있는 조회를 울타리로 가리고, 확인 조회까지 한다. 세션 번호(`sessionRevision`)로 가른다 —
    /// 안드로이드 `uploadDynamicPromptSettings` 의 세대 대조와 같다.
    func testPromptSettingsAcknowledgementFromEndedSessionIsDroppedAfterSameAccountRelogin() async throws {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let session = makeEmailSession()
        let userID = session.user.id
        vm._setSessionForTesting(session)
        addTeardownBlock {
            KeychainStore.deleteSession()
            DynamicPromptPreferences.clear(userID: userID)
        }
        let seoulRegion = try XCTUnwrap(WeatherRegions.byKey("kr-seoul"))
        var seoul = DynamicPromptPreferences()
        seoul.weatherCountry = seoulRegion.legacyCountry
        seoul.weatherCity = seoulRegion.legacyCity
        XCTAssertTrue(seoul.saveLocalEdit(userID: userID))
        let tokyoRegion = try XCTUnwrap(WeatherRegions.byKey("jp-tokyo"))
        var tokyo = DynamicPromptPreferences()
        tokyo.weatherCountry = tokyoRegion.legacyCountry
        tokyo.weatherCity = tokyoRegion.legacyCity
        // 새 세션의 로그인 응답이 실은 계정 설정(도쿄).
        var reloggedUser = session.user
        reloggedUser.dynamicPromptSettings = tokyo.toSettings()
        // 확인 조회는 실패한다(오프라인) — 앞 세션의 응답이 적힌 옛 설정을 아무도 되돌리지 않는 경우다.
        api.meResult = .failureRaw(URLError(.notConnectedToInternet))
        api.beforeUpdateProfileResponse = {
            api.beforeUpdateProfileResponse = nil
            // PATCH(서울)가 떠 있는 사이 로그아웃했다가 같은 계정으로 다시 들어왔다.
            vm.signOut(revokeOnServer: false)
            vm._setSessionForTesting(AuthSession(token: "relogin-jwt", user: reloggedUser))
        }
        let answersBefore = vm.accountAnswerRevision

        await vm.updateProfile(dynamicPromptSettings: seoul.toSettings())

        XCTAssertEqual(api.updateProfileCallCount, 1)
        XCTAssertEqual(
            vm.session?.user.dynamicPromptSettings?.weather.region, "jp-tokyo",
            "앞 세션의 응답이 새 세션의 설정을 옛 값으로 덮었다"
        )
        XCTAssertEqual(vm.session?.token, "relogin-jwt")
        XCTAssertEqual(api.meCallCount, 0, "끝난 세션의 응답으로 확인 조회를 했다")
        XCTAssertEqual(vm.accountAnswerRevision, answersBefore, "끝난 세션의 응답이 계정 응답으로 적혔다")
        XCTAssertNil(vm.statusMessage)
    }

    /// 데이터 삭제는 옛 받은 알람의 승격 기록(`ReceivedAlarmPromotionStore`)도 지운다 — 떠난 계정의 알람을
    /// 나중에 다른 계정의 회차가 그 계정의 목소리로 올리지 않게(`docs/spec/plan-gates.md` 「커플·가족 이용권 — 폐지」).
    func testAccountDeletionClearsReceivedAlarmPromotionRecord() async throws {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let session = makeEmailSession()
        let userID = session.user.id
        vm._setSessionForTesting(session)
        let promotions = ReceivedAlarmPromotionStore()
        addTeardownBlock {
            KeychainStore.deleteSession()
            promotions.clear(userID: userID)
            PendingSignOutStore.clear(userID)
        }
        promotions.add(["converted"], ownerUserID: userID)
        promotions.add(["unowned-converted"], ownerUserID: nil)

        await vm.requestAccountDeletion()

        XCTAssertNil(vm.session)
        XCTAssertTrue(promotions.pendingIDs(for: userID).isEmpty, "떠난 계정의 승격 기록이 남았다")
    }

    /// 회귀(2026-09-27 리뷰 2차): **먼저 보낸 요청의 응답이 늦게 오면 방금 반영한 새 답의 plan 을 덮지 않는다.** 결제 직후
    /// 갱신이 plan 을 올렸는데, 그보다 먼저 떠난 전경 복귀의 `/auth/me` 가 뒤늦게 옛 free 를 되살리면 결제한 사람이 무료로
    /// 읽힌다.
    func testOlderAccountResponseDoesNotOverwriteNewerSessionPlan() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        addTeardownBlock { KeychainStore.deleteSession() }

        var paidUser = session.user
        paidUser.plan = "plus"
        let paid = paidUser
        // 첫 요청(옛 답 — free)이 떠 있는 사이 두 번째 요청(새 답 — 결제로 plus)이 먼저 끝난다.
        api.meResult = .success(session.user)
        api.meRolledToken = "rolled-by-older"
        api.beforeMeResponse = {
            api.beforeMeResponse = nil
            api.meResult = .success(paid)
            api.meRolledToken = nil
            await vm.refreshUser()
        }
        await vm.refreshUser()

        XCTAssertEqual(api.meCallCount, 2)
        XCTAssertEqual(vm.session?.user.plan, "plus", "늦게 도착한 옛 답이 새 답을 덮었다")
        XCTAssertEqual(
            vm.session?.token, "rolled-by-older",
            "지키는 것은 plan 뿐이다 — 옛 답이 굴린 토큰까지 버리면 rolling refresh 가 한 회차 빠진다"
        )
    }

    /// 세션 밖의 `/auth/me`·결제 전 조회(`applyFreshPlan`)도 **같은 순번** 위에서 가른다.
    func testFreshPlanFromOlderRequestIsDropped() throws {
        let vm = AuthViewModel(api: MockAuthAPI())
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        addTeardownBlock { KeychainStore.deleteSession() }

        let older = vm.beginAccountRequest()
        let newer = vm.beginAccountRequest()
        vm.applyFreshPlan(userID: session.user.id, from: session.token, plan: "plus", request: newer)
        vm.applyFreshPlan(userID: session.user.id, from: session.token, plan: "free", request: older)
        XCTAssertEqual(vm.session?.user.plan, "plus", "먼저 보낸 요청의 답은 버린다")
        // 권한 스냅샷도 같은 순번으로 가른다(Codex #803) — 반영한 자기 답은 여전히 최신, 옛 답은 아니다.
        XCTAssertTrue(vm.isPlanAnswerCurrent(newer), "방금 반영한 자기 답은 최신이다(경계 `>=`)")
        XCTAssertFalse(vm.isPlanAnswerCurrent(older), "세션이 거절한 옛 답을 스냅샷에 쓰지 않는다")

        let latest = vm.beginAccountRequest()
        XCTAssertTrue(vm.isPlanAnswerCurrent(latest), "아직 반영 전이어도 더 새 요청이면 최신이다")
        vm.applyFreshPlan(userID: session.user.id, from: session.token, plan: "free", request: latest)
        XCTAssertEqual(vm.session?.user.plan, "free", "나중에 보낸 요청의 답은 반영한다")
    }

    /// 로그아웃은 순번을 앞지른다 — 떠 있던 앞 계정(앞 로그인)의 응답은 버린다.
    func testSignOutSupersedesInFlightRequests() {
        let vm = AuthViewModel(api: MockAuthAPI())
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        addTeardownBlock { KeychainStore.deleteSession() }
        let inFlight = vm.beginAccountRequest()

        vm.signOut(revokeOnServer: false)

        vm._setSessionForTesting(session)
        vm.applyFreshPlan(userID: session.user.id, from: session.token, plan: "plus", request: inFlight)
        XCTAssertEqual(vm.session?.user.plan, session.user.plan, "로그아웃 전에 떠난 요청의 답은 버린다")
        XCTAssertFalse(vm.isPlanAnswerCurrent(inFlight), "끝난 로그인의 표는 권한 스냅샷에도 쓰지 않는다")
    }

    /// 세션 밖의 `/auth/me`(`BillingViewModel.refreshAll` → `applyFreshPlan`)가 plan 을 반영한 뒤 곧바로 토큰을
    /// 굴리면(`applyRolledToken`) 떠 있던 `refreshUser` 의 답은 토큰만 구른 갈래로 온다. 그 답은 **먼저 보낸** 요청의 것이라
    /// 방금 반영한 plan 을 되돌리지 않는다.
    func testRefreshUserAnswerSupersededBySocialRefreshKeepsNewerPlan() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let base = makeEmailSession()
        vm._setSessionForTesting(base)
        addTeardownBlock { KeychainStore.deleteSession() }
        api.meResult = .success(base.user)
        api.meRolledToken = "rolled-by-refresh-user"

        // `refreshUser` 의 요청이 떠 있는 사이 세션 밖의 갱신이 답을 반영하고 토큰을 굴린다
        // (`BillingViewModel.refreshAll` 의 순서 그대로 — plan 먼저, 토큰 나중).
        api.beforeMeResponse = {
            let social = vm.beginAccountRequest()
            vm.applyFreshPlan(userID: base.user.id, from: base.token, plan: "plus", request: social)
            vm.applyRolledToken(userID: base.user.id, from: base.token, to: "rolled-by-social")
        }
        await vm.refreshUser()

        XCTAssertEqual(api.meCallCount, 1)
        XCTAssertEqual(vm.session?.user.plan, "plus", "먼저 보낸 `refreshUser` 의 옛 free 가 새 plan 을 덮었다")
        XCTAssertEqual(vm.session?.token, "rolled-by-social", "에폭 가드에 걸린 답은 토큰을 바꾸지 않는다")
    }

    /// 회귀(2026-09-27 리뷰 3차): 응답을 기다리는 사이 **이 계정의 토큰만** 굴렀으면(배경 갱신·세션 밖 갱신) 그 답을
    /// 통째로 버리지 않는다 — plan 은 지금 세션에 반영하고, 토큰은 지금 살아 있는 것을 지킨다.
    func testRefreshDroppedOnlyByTokenRollStillAppliesThePlan() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let base = makeEmailSession()
        vm._setSessionForTesting(base)
        addTeardownBlock { KeychainStore.deleteSession() }
        var answered = base.user
        answered.plan = "plus"
        api.meResult = .success(answered)
        api.meRolledToken = "rolled-by-refresh-user"
        api.beforeMeResponse = {
            vm.applyRolledToken(userID: base.user.id, from: base.token, to: "rolled-elsewhere")
        }
        await vm.refreshUser()

        XCTAssertEqual(vm.session?.user.plan, "plus", "그 답의 plan 은 지금 세션에 반영한다")
        XCTAssertEqual(vm.session?.token, "rolled-elsewhere", "토큰은 지금 살아 있는 것을 지킨다")
    }

    /// 로그아웃 뒤 **같은 계정**으로 다시 로그인한 사이에 도착한 답은 '토큰만 구른 같은 로그인' 이
    /// 아니다 — 계정 id 가 같아도 끝난 로그인의 답이라 세션에 남기지 않는다.
    func testResponseFromEndedSignInIsNotTreatedAsTokenRoll() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let base = makeEmailSession()
        vm._setSessionForTesting(base)
        addTeardownBlock { KeychainStore.deleteSession() }
        var answered = base.user
        answered.plan = "plus"
        api.meResult = .success(answered)
        api.beforeMeResponse = {
            vm.signOut(revokeOnServer: false)
            vm._setSessionForTesting(AuthSession(token: "relogin-token", user: base.user))
        }
        await vm.refreshUser()

        XCTAssertEqual(vm.session?.user.plan, "free", "로그아웃 전 토큰으로 받은 plan 을 새 세션에 박지 않는다")
        XCTAssertEqual(vm.session?.token, "relogin-token")
    }

    func testLateUnauthorizedDoesNotDeleteBackgroundRenewedSession() async throws {
        PendingSignOutStore.removeAll()
        let api = MockAuthAPI()
        let original = makeEmailSession()
        let model = AuthViewModel(api: api)
        model._setSessionForTesting(original)
        try KeychainStore.saveSession(AuthSession(token: "rolled-token", user: original.user))
        addTeardownBlock { KeychainStore.deleteSession() }

        NotificationCenter.default.post(name: AlarmTalkAPI.unauthorizedNotification, object: nil,
            userInfo: [AlarmTalkAPI.unauthorizedTokenKey: original.token])
        for _ in 0..<10 { await Task.yield() }

        XCTAssertEqual(KeychainStore.readSession()?.token, "rolled-token")
        XCTAssertEqual(model.session?.token, "rolled-token")
    }

    func testStoredSessionAdoptionDoesNotReviveExplicitSignOut() throws {
        let original = makeEmailSession()
        let model = AuthViewModel(api: MockAuthAPI())
        model._setSessionForTesting(original)
        try KeychainStore.saveSession(AuthSession(token: "rolled-token", user: original.user))
        PendingSignOutStore.mark(original.user.id)
        defer { PendingSignOutStore.removeAll(); KeychainStore.deleteSession() }

        model.absorbStoredSession(from: original.token)

        XCTAssertEqual(model.session?.token, original.token)
    }

    /// ⚠ **동의 완료 캐시는 `UserDefaults.standard` 에 남는다 — 테스트마다 지운다**
    /// (Codex #703 P2). `checkConsentStatus` 가 그 저장소를 직접 만들어 쓰므로 주입할 자리가
    /// 없고, 키는 `<계정><정책버전>` 으로 고정이라 **이 클래스의 다른 테스트끼리도 서로
    /// 오염시킨다**(하나가 완료를 적으면 다음 테스트는 그 값을 보고 통과한다). 시뮬레이터를
    /// 재사용하면 다음 실행까지 살아남아, `markCompleted` 를 아예 안 부르게 되는 회귀도
    /// 조용히 통과한다.
    /// `static` 인 이유: `addTeardownBlock` 의 클로저는 `@Sendable` 이라 `self` 를 넘길 수
    /// 없고, `setUp`/`tearDown` 은 nonisolated 라 MainActor 격리된 이 클래스에서 오버라이드하면
    /// "sending 'self' risks causing data races" 로 막힌다. 정책 버전도 MainActor 프로퍼티
    /// (`AuthViewModel.currentPolicyVersion`) 대신 그 원본인 `LegalPolicy.bundledVersion` 을
    /// 직접 읽는다 — 같은 값이다.
    private static func clearConsentCompletionCache() {
        ConsentCompletionStore().clear(userID: "user-1", policyVersion: LegalPolicy.bundledVersion)
    }

    // MARK: - Helpers

    private func makeEmailSession() -> AuthSession {
        AuthSession(
            token: "test-jwt",
            user: AuthUser(
                id: "user-1",
                plan: "free"
            )
        )
    }

    private func subscription(planKey: String) -> BillingSubscriptionResponse {
        BillingSubscriptionResponse(
            subscription: BillingSubscription(
                id: "subscription-\(planKey)",
                planId: "plan-\(planKey)",
                status: "active",
                expiresAt: "2026-02-01T00:00:00Z"
            ),
            plan: BillingPlan(
                id: "plan-\(planKey)",
                key: planKey,
                name: planKey,
                planType: planKey
            )
        )
    }

    // MARK: - 한 번 받은 동의는 다시 묻지 않는다 (docs/spec/consent.md)

    /// ⚠ **그릴 것이 하나도 없으면 화면을 띄우지 않는다.** 서버 플래그를 날것으로 받으면
    /// 앱이 모르는 **선택** 유형 하나 때문에 빈 동의 화면이 콜드 스타트마다 뜬다 —
    /// 이미 다 동의한 사람에게 다시 묻는 셈이다. 안드로이드는
    /// `consentNeedsCollection = status.needsCollection && consentCollect.isNotEmpty()`.
    func test_consentStatus_모르는_선택_유형만_남으면_동의화면을_띄우지_않는다() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: false,
            needsCollection: true,
            collect: ["push_marketing"],
            optional: ["push_marketing"]
        ))
        Self.clearConsentCompletionCache()
        addTeardownBlock { Self.clearConsentCompletionCache() }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        XCTAssertFalse(
            ConsentCompletionStore().hasCompleted(
                userID: "user-1",
                policyVersion: AuthViewModel.currentPolicyVersion
            ),
            "앞선 테스트가 남긴 값이 있으면 아래 단언이 무의미해진다"
        )

        await vm.checkConsentStatus()

        XCTAssertTrue(vm.consentCollect.isEmpty, "그릴 수 없는 유형은 목록에서 빠진다")
        XCTAssertFalse(vm.consentNeedsCollection, "그릴 것이 없으면 화면을 띄우지 않는다")
        XCTAssertFalse(vm.consentUnsupported, "선택 유형은 버리고 지나간다 — 업데이트를 강요하지 않는다")
        // ⚠ **완료 캐시도 필터링한 뒤 값으로 판정한다**(Codex #703 P2). 서버 플래그를 그대로
        // 보면 '그릴 것 없음' 이라고 결론 내리고도 완료를 안 적어, 콜드 스타트마다 로딩
        // 게이트가 동의 상태 응답을 기다린다(끊긴 네트워크에서는 타임아웃까지).
        // (캐시는 `setUp`/`tearDown` 이 지운다 — 남아 있으면 이 단언이 항상 통과한다.)
        XCTAssertTrue(
            ConsentCompletionStore().hasCompleted(
                userID: "user-1",
                policyVersion: AuthViewModel.currentPolicyVersion
            ),
            "받을 게 없다고 판단했으면 완료를 적어 다음 콜드 스타트를 즉시 통과시켜야 한다"
        )
    }

    /// ⚠ **모르는 민감 동의를 조용히 버리지 않는다**(Codex #703 P2). 시트도 못 띄우고 그냥
    /// 돌아오면 호출자(등록 플로우)는 멈추는데 화면에는 아무것도 안 떠서, 등록 버튼을 눌러도
    /// **아무 일도 일어나지 않는다.**
    func test_requestSensitiveConsent_모르는_유형은_업데이트_게이트로_보낸다() {
        let vm = AuthViewModel(api: MockAuthAPI())
        vm._setSessionForTesting(makeEmailSession())

        let canProceed = vm.requestSensitiveConsent(types: ["voice_dna_v2"], registeringVoice: true)

        XCTAssertFalse(canProceed, "받을 방법이 없으면 호출자는 멈춰야 한다")
        XCTAssertNil(vm.pendingSensitiveConsent, "띄울 수 없는 시트를 만들지 않는다")
        XCTAssertTrue(vm.consentUnsupported, "받을 방법이 없다는 사실은 업데이트 안내로 말한다")
    }

    /// 아는 유형이면 시트를 띄우고, 등록 문맥을 함께 넘긴다.
    func test_requestSensitiveConsent_아는_유형은_등록_문맥으로_시트를_띄운다() {
        let vm = AuthViewModel(api: MockAuthAPI())
        vm._setSessionForTesting(makeEmailSession())

        let canProceed = vm.requestSensitiveConsent(types: ["overseas_transfer"], registeringVoice: true)

        XCTAssertFalse(canProceed)
        XCTAssertEqual(vm.pendingSensitiveConsent?.types, ["overseas_transfer"])
        XCTAssertEqual(vm.pendingSensitiveConsent?.registeringVoice, true, "동의 직후 목소리가 만들어진다는 걸 시트가 알아야 한다")
        XCTAssertFalse(vm.consentUnsupported)
    }

    /// 떠 있던 민감 동의 시트는 로그아웃과 함께 내린다 — 다음 계정이 자기가 부르지 않은 시트를 보면 안 된다.
    func test_signOut_떠_있던_민감_동의_시트를_내린다() {
        let vm = AuthViewModel(api: MockAuthAPI())
        vm._setSessionForTesting(makeEmailSession())
        _ = vm.requestSensitiveConsent(types: ["voice_biometric"], registeringVoice: true)
        XCTAssertNotNil(vm.pendingSensitiveConsent)

        vm.signOut(revokeOnServer: false)

        XCTAssertNil(vm.pendingSensitiveConsent)
    }

    /// 시트의 '동의' 는 빠진 법정 동의를 기록한 **뒤에** 시트를 닫고 '이 요청에 동의했다' 는 표식을 남긴다 — 등록 화면은
    /// 그 표식을 보고 같은 녹음으로 이어서 만든다(그냥 닫은 것과 구별).
    func test_agreeToPendingSensitiveConsent_빠진_동의를_기록하고_닫는다() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "consent-agree-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())
        _ = vm.requestSensitiveConsent(types: ["voice_biometric"], registeringVoice: true)
        let requestID = vm.pendingSensitiveConsent?.id

        await vm.agreeToPendingSensitiveConsent()

        XCTAssertEqual(api.lastRecordConsentsRequest?.consents.map(\.type), ["voice_biometric"], "시트가 물어본 것만 기록한다")
        XCTAssertNil(vm.pendingSensitiveConsent)
        XCTAssertNotNil(requestID)
        XCTAssertEqual(vm.agreedSensitiveConsentRequestID, requestID)
    }

    /// 기록이 실패하면 시트를 남긴다 — 다시 눌러 끝낸다. 동의 표식도 남기지 않아, 사용자가 시트를 닫으면 등록이 저절로
    /// 이어지지 않는다.
    func test_agreeToPendingSensitiveConsent_기록이_실패하면_시트를_남긴다() async {
        let api = MockAuthAPI()
        api.recordConsentsResult = .failure(APIError.invalidResponse)
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "consent-fail-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())
        _ = vm.requestSensitiveConsent(types: ["voice_biometric"], registeringVoice: true)

        await vm.agreeToPendingSensitiveConsent()

        XCTAssertNotNil(vm.pendingSensitiveConsent)
        XCTAssertNil(vm.agreedSensitiveConsentRequestID)
    }

    /// 받을 것이 없으면 막지 않는다 — 호출자가 그대로 진행한다.
    func test_requestSensitiveConsent_받을_것이_없으면_막지_않는다() {
        let vm = AuthViewModel(api: MockAuthAPI())
        vm._setSessionForTesting(makeEmailSession())

        XCTAssertTrue(vm.requestSensitiveConsent(types: [], registeringVoice: true))
        XCTAssertNil(vm.pendingSensitiveConsent)
    }

    /// ⚠ 모르는 **필수** 유형은 이 앱으로 받을 방법이 없다 — 동의 화면 대신 업데이트 게이트로
    /// 보낸다. 항목 0개짜리 화면에서 CTA 를 누르면 제출 폴백이 **본 적 없는 동의를 기록**한다.
    func test_consentStatus_모르는_필수_유형은_업데이트_게이트로_보낸다() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: true,
            needsCollection: true,
            collect: ["terms", "biometric_v2"],
            optional: []
        ))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.checkConsentStatus()

        XCTAssertTrue(vm.consentUnsupported, "모르는 필수 유형은 업데이트 안내로 게이팅한다")
        XCTAssertEqual(vm.consentCollect, ["terms"], "그릴 수 있는 것만 남긴다")
    }

    /// ⚠ **403 이 세워 둔 게이트를 뒤늦은 실패 응답이 지우지 않는다.** 안드로이드는 실패
    /// 갈래에서 `needsConsent` 만 내리고 `collect` 는 건드리지 않는다.
    func test_consentStatus_조회_실패가_이미_받아둔_목록을_지우지_않는다() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: true,
            needsCollection: true,
            collect: ["terms"],
            optional: []
        ))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        await vm.checkConsentStatus()
        XCTAssertEqual(vm.consentCollect, ["terms"])

        api.consentStatusResult = .failure(APIError.invalidResponse)
        await vm.checkConsentStatus()

        XCTAssertEqual(vm.consentCollect, ["terms"], "네트워크 실패로 받아야 할 동의를 잊으면 안 된다")
        XCTAssertTrue(vm.needsConsent, "게이트도 그대로 남는다")
    }

    /// **이미 동의한 사람에게는 아무것도 뜨지 않는다** — 규칙의 본체.
    func test_consentStatus_다_받은_사람에게는_아무것도_뜨지_않는다() async {
        // 이 테스트도 같은 키에 완료를 적는다 — 남기면 위 테스트가 항상 통과한다.
        addTeardownBlock { Self.clearConsentCompletionCache() }
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: false,
            needsCollection: false,
            collect: [],
            sensitiveMissing: []
        ))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.checkConsentStatus()

        XCTAssertFalse(vm.showConsentScreen)
        XCTAssertTrue(vm.consentSensitiveMissing.isEmpty, "두 번째 목소리 등록에서도 인라인 동의가 그려지지 않는다")
    }

    // MARK: - refreshUser status code branches

    /// 401 은 같은 설치 식별자로 조용히 세션을 되찾는다 — 화면은 그대로, 같은 계정이면 토큰만 바뀐다.
    func test_refreshUser_with401_recoversSessionWithSameInstallID() async throws {
        let api = MockAuthAPI()
        api.meResult = .failure(.server(status: 401, message: "expired", errorCode: nil))
        api.installResults = [.success(InstallSessionResponse(token: "recovered-token", user: makeEmailSession().user, created: false))]
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        addTeardownBlock { KeychainStore.deleteSession() }
        let installID = try XCTUnwrap(InstallIdentity.ensure())

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.token, "recovered-token", "401 뒤 세션을 되찾지 못했다")
        XCTAssertEqual(vm.session?.user.id, "user-1")
        XCTAssertEqual(api.lastInstallID, installID, "되찾기는 같은 설치 식별자로 해야 한다")
        XCTAssertTrue(InstallIdentity.isLinked(userID: "user-1"))
        XCTAssertNil(vm.statusMessage, "조용히 되찾는다 — 안내를 띄우지 않는다")
    }

    /// 되찾지 못하면(오프라인) 죽은 세션을 그대로 둔다 — 세션을 비우면 첫 화면으로 튕기는데 사용자가 할 일이 없다.
    func test_refreshUser_with401_keepsSessionWhenRecoveryFails() async {
        let api = MockAuthAPI()
        api.meResult = .failure(.server(status: 401, message: "expired", errorCode: nil))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.token, "test-jwt")
        XCTAssertEqual(api.installCallCount, 1)
    }

    /// 계정이 파기돼 서버가 새 익명 계정을 주면 이 기기의 알람을 그 계정으로 옮긴다(알람의 주인은 기기를 쓰는 사람 하나다).
    func test_recoveryIntoNewAccountTransfersAlarms() async {
        let api = MockAuthAPI()
        api.meResult = .failure(.server(status: 404, message: "gone", errorCode: "AUTH_USER_NOT_FOUND"))
        api.installResults = [.success(InstallSessionResponse(token: "new-token", user: AuthUser(id: "user-2"), created: true))]
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        addTeardownBlock { KeychainStore.deleteSession() }
        var transfers: [[String]] = []
        vm.onAccountReplacedTransferAlarms = { from, to in transfers.append([from, to]) }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.user.id, "user-2")
        XCTAssertEqual(transfers, [["user-1", "user-2"]])
    }

    func test_refreshUser_with403_keepsSession() async {
        let api = MockAuthAPI()
        api.meResult = .failure(.server(status: 403, message: "forbidden", errorCode: nil))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertNotNil(vm.session, "403 은 세션을 유지해야 한다")
    }

    func test_refreshUser_with500_keepsSession() async {
        let api = MockAuthAPI()
        api.meResult = .failure(.server(status: 500, message: "internal", errorCode: nil))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertNotNil(vm.session, "5xx 일시 오류는 세션을 유지해야 한다")
    }

    func test_refreshUser_with503_blankMessage_keepsSession() async {
        let api = MockAuthAPI()
        api.meResult = .failure(.server(status: 503, message: "   ", errorCode: nil))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertNotNil(vm.session)
    }

    func test_refreshUser_withURLError_keepsSession() async {
        let api = MockAuthAPI()
        api.meResult = .failureRaw(URLError(.notConnectedToInternet))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertNotNil(vm.session, "URLError 는 일시 네트워크 단절로 보고 세션 유지")
    }

    func test_refreshUser_withInvalidResponse_keepsSession() async {
        let api = MockAuthAPI()
        api.meResult = .failure(.invalidResponse)
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertNotNil(vm.session)
    }

    func test_userFacingErrorMessage_hidesEnglishServerMessageLikeAndroid() {
        let error = APIError.server(status: 500, message: "Internal Server Error", errorCode: nil)

        XCTAssertEqual(
            userFacingErrorMessage(error, fallback: "로그인에 실패했어요"),
            "로그인에 실패했어요"
        )
    }

    func test_userFacingErrorMessage_usesFallbackLikeAndroid() {
        let error = APIError.server(status: 400, message: "이미 가입된 이메일이에요", errorCode: nil)

        XCTAssertEqual(
            userFacingErrorMessage(error, fallback: "회원가입에 실패했어요"),
            "회원가입에 실패했어요"
        )
    }

    // MARK: - 동의 document_version

    /// `POST /user/consents` 는 `document_version` 이 없으면 400, 서버 게시본과 다르면 409 다.
    /// 값은 빌드 시 docs/legal 에서 뽑으므로(scripts/generate-legal-version.sh) 손으로
    /// 관리하지 않는다 — 리터럴이 박혀 있으면 문서가 올라갈 때 조용히 어긋난다.
    func test_consentsRequest_carriesBundledDocumentVersion() {
        let req = AuthViewModel.makeConsentsRequest(
            collect: ["terms", "privacy", "age14", "overseas_transfer", "marketing"],
            optional: ["marketing"],
            agreedOptional: ["marketing"]
        )
        XCTAssertEqual(req.documentVersion, LegalPolicy.bundledVersion)
        XCTAssertFalse(LegalPolicy.bundledVersion.isEmpty)
        // 항목별 version 도 같은 출처를 쓴다(예전엔 "3" 이 박혀 있었다).
        XCTAssertTrue(req.consents.allSatisfy { $0.version == LegalPolicy.bundledVersion })
    }

    /// 인코딩되면 snake_case 로 나가야 한다 — 서버가 읽는 키는 `document_version` 이다.
    func test_consentsRequest_encodesAsSnakeCase() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let data = try encoder.encode(
            AuthViewModel.makeConsentsRequest(
                collect: ["terms", "overseas_transfer"], optional: ["marketing"], agreedOptional: []
            )
        )
        let json = String(decoding: data, as: UTF8.self)
        XCTAssertTrue(json.contains("\"document_version\""), "실제 전송 키는 document_version 이다")
    }

    // MARK: - rolling refresh

    /// `GET /auth/me` 가 내려주는 새 토큰으로 세션이 갈아 끼워져야 한다.
    ///
    /// 이걸 빠뜨리면 최초 발급 토큰이 90일 뒤 그대로 죽는다. 그 순간 조용히 로그아웃된
    /// 상태가 되고, 소유자 게이트에 걸려 **알람이 목록에서 사라지고 울리지도 않는다.**
    /// 실제로 이 앱은 그 상태였다(응답의 token 을 버리고 있었다).
    func test_refreshUser_rollingRefresh_swapsToken() async {
        let api = MockAuthAPI()
        api.meResult = .success(makeEmailSession().user)
        api.meRolledToken = "rolled-token-2"
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())

        await vm.refreshUser()

        XCTAssertEqual(vm.token, "rolled-token-2", "새 토큰으로 갈아 끼워야 한다")

        // 다음 호출은 새 토큰을 써야 한다 — 갈아 끼우기만 하고 안 쓰면 의미가 없다.
        await vm.refreshUser()
        XCTAssertEqual(api.lastMeToken, "rolled-token-2")
    }

    /// 서버가 재발급에 실패하면 `token` 키를 통째로 빼고 200 을 준다
    /// (`signAppJwt(...).catch(() => null)`). 그때는 쓰던 토큰을 유지해야 한다 —
    /// nil 을 그대로 넣어 세션을 날리면 멀쩡한 사용자가 로그아웃된다.
    func test_refreshUser_whenServerOmitsToken_keepsExistingToken() async {
        let api = MockAuthAPI()
        api.meResult = .success(makeEmailSession().user)
        api.meRolledToken = nil
        let vm = AuthViewModel(api: api)
        let original = makeEmailSession()
        vm._setSessionForTesting(original)

        await vm.refreshUser()

        XCTAssertEqual(vm.token, original.token, "재발급 실패 시 기존 토큰 유지")
        XCTAssertNotNil(vm.session)
    }

    /// 빈 문자열도 '없는 것' 으로 취급해야 한다. 빈 토큰으로 갈아 끼우면 이후 모든
    /// 요청이 401 이 되어 즉시 로그아웃된다.
    func test_refreshUser_whenServerSendsBlankToken_keepsExistingToken() async {
        let api = MockAuthAPI()
        api.meResult = .success(makeEmailSession().user)
        api.meRolledToken = "   "
        let vm = AuthViewModel(api: api)
        let original = makeEmailSession()
        vm._setSessionForTesting(original)

        await vm.refreshUser()

        XCTAssertEqual(vm.token, original.token)
    }

    // MARK: - profile update payloads

    /// **프로필 저장은 plan 답이 아니다 — 바꾼 칸만 응답을 기다린 뒤의 세션 위에 얹는다**(2026-10-05,
    /// `docs/spec/session-and-auth.md` 「프로필 저장은 바꾼 칸만 세션에 적는다」). 저장이 떠 있는 사이 결제 전 조회·세션 밖
    /// `/auth/me`(`applyFreshPlan` — 토큰을 굴리지 않는다)가 plus 를 반영했으면 저장 뒤에도 그 plan 이 남는다.
    /// 닉네임 저장은 2026-10-29 에 없앴다 — 남은 프로필 저장(계정 설정)이 같은 규칙을 지킨다.
    func testProfileSaveKeepsThePlanAnsweredMeanwhile() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        addTeardownBlock { KeychainStore.deleteSession() }
        api.beforeUpdateProfileResponse = {
            vm.applyFreshPlan(
                userID: session.user.id, from: session.token, plan: "plus",
                request: vm.beginAccountRequest()
            )
        }
        // 확인 조회는 실패한다(저장 직후 연결이 끊겼다).
        api.meResult = .failureRaw(URLError(.notConnectedToInternet))

        await vm.updateProfile(dynamicPromptSettings: .empty)

        XCTAssertEqual(vm.session?.user.plan, "plus", "요청 전의 사본이 plus 를 되돌렸다")
        XCTAssertEqual(vm.session?.token, session.token)
        XCTAssertEqual(KeychainStore.readSession()?.user.plan, "plus")
    }

    /// 토큰만 구른 갈래는 프로필 칸을 적어도 **탈퇴 유예는 건드리지 않는다** — 복구는 토큰이 그대로인 갈래만
    /// 마친다(`completeAccountRecovery` — 푸시 준비를 기다린 뒤 상태를 확정한다). 그 사이 다른 기기에서 복구된 계정이라도
    /// 여기서 `active` 를 적으면 준비 없이 복구된 세션이 된다.
    func testAnswerArrivingAfterAnExternalTokenRollDoesNotTouchPendingDeletion() async throws {
        try await withPendingDeletion { vm, api in
            let userID = try XCTUnwrap(vm.session?.user.id)
            let token = try XCTUnwrap(vm.session?.token)
            var recovered = try XCTUnwrap(vm.session?.user)
            recovered.deletionStatus = "active"
            recovered.plan = "personal"
            api.meResult = .success(recovered)
            api.meRolledToken = "rolled-by-refresh-user"
            var restarts = 0
            vm.onAccountRecovered = { _ in restarts += 1 }
            api.beforeMeResponse = {
                vm.applyRolledToken(userID: userID, from: token, to: "rolled-elsewhere")
            }

            await vm.refreshUser()

            XCTAssertEqual(vm.session?.user.plan, "personal", "밀리지 않은 답의 계정 칸은 적는다")
            XCTAssertEqual(vm.session?.token, "rolled-elsewhere")
            XCTAssertEqual(vm.session?.user.deletionStatus, "pending_deletion")
            XCTAssertEqual(KeychainStore.readSession()?.user.deletionStatus, "pending_deletion")
            XCTAssertEqual(restarts, 0, "준비 없이 복구를 마쳤다")
        }
    }

    // MARK: - 로그인 없음: 설치 식별자 (docs/spec/session-and-auth.md 「로그인 없음」)

    /// 세션이 없으면 설치 식별자로 새 익명 계정을 받는다 — 첫 실행의 유일한 입구다.
    func test_ensureSession_createsAnonymousAccountWithInstallID() async throws {
        KeychainStore.deleteSession()
        InstallIdentity.reset()
        addTeardownBlock { KeychainStore.deleteSession(); InstallIdentity.reset() }
        let api = MockAuthAPI()
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-1"), created: true))]
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(nil)

        await vm.ensureSession()

        XCTAssertEqual(vm.session?.token, "anon-token")
        XCTAssertEqual(KeychainStore.readSession()?.user.id, "anon-1")
        let installID = try XCTUnwrap(InstallIdentity.currentID)
        XCTAssertNotNil(UUID(uuidString: installID), "설치 식별자는 UUID 여야 한다")
        XCTAssertEqual(api.lastInstallID, installID)
        XCTAssertTrue(InstallIdentity.isLinked(userID: "anon-1"))
        XCTAssertNil(vm.sessionStartFailure)
        XCTAssertEqual(api.consentStatusCallCount, 1, "세션을 받은 뒤 동의 상태를 확인해야 한다")
    }

    /// 오프라인 첫 실행은 막다른 화면이 아니다 — 실패 문장을 세우고, 다시 시도하면 **같은 식별자**로 받는다.
    func test_ensureSession_failureShowsRetryAndRetryUsesSameInstallID() async throws {
        KeychainStore.deleteSession()
        InstallIdentity.reset()
        addTeardownBlock { KeychainStore.deleteSession(); InstallIdentity.reset() }
        let api = MockAuthAPI()
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(nil)

        await vm.ensureSession()
        XCTAssertNil(vm.session)
        XCTAssertNotNil(vm.sessionStartFailure)
        let firstID = try XCTUnwrap(api.lastInstallID)

        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-1"), created: true))]
        await vm.ensureSession()

        XCTAssertEqual(vm.session?.token, "anon-token")
        XCTAssertNil(vm.sessionStartFailure)
        XCTAssertEqual(api.lastInstallID, firstID, "다시 시도가 새 식별자를 만들면 계정이 하나씩 늘어난다")
    }

    /// 업데이트한 첫 실행 — 저장된 옛 로그인 세션은 adopt 로 익명 계정으로 바꾼다(계정 id 는 그대로).
    func test_restoreSession_adoptsLegacyLoginSession() async throws {
        InstallIdentity.reset()
        let legacy = AuthSession(token: "legacy-token", user: AuthUser(id: "user-1"))
        try KeychainStore.saveSession(legacy)
        addTeardownBlock { KeychainStore.deleteSession(); InstallIdentity.reset() }
        let api = MockAuthAPI()
        api.adoptResult = .success(AuthSession(token: "adopted-token", user: AuthUser(id: "user-1")))
        api.meResult = .success(AuthUser(id: "user-1"))
        let vm = AuthViewModel(api: api)

        await vm.restoreSession()

        XCTAssertEqual(api.adoptCallCount, 1)
        XCTAssertEqual(api.lastAdoptToken, "legacy-token")
        XCTAssertEqual(api.installCallCount, 0)
        XCTAssertEqual(vm.session?.user.id, "user-1")
        XCTAssertEqual(KeychainStore.readSession()?.token, "adopted-token")
        XCTAssertTrue(InstallIdentity.isLinked(userID: "user-1"))
    }

    /// adopt 가 409 `INSTALL_ALREADY_LINKED` 면 `/auth/install` 로 받고, 이 기기의 알람을 받은 계정으로 옮긴다.
    func test_restoreSession_adoptConflictFallsBackToInstall() async throws {
        InstallIdentity.reset()
        let legacy = AuthSession(token: "legacy-token", user: AuthUser(id: "user-1"))
        try KeychainStore.saveSession(legacy)
        addTeardownBlock { KeychainStore.deleteSession(); InstallIdentity.reset() }
        let api = MockAuthAPI()
        api.adoptResult = .failure(APIError.server(status: 409, message: "linked", errorCode: "INSTALL_ALREADY_LINKED"))
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-9"), created: true))]
        api.meResult = .success(AuthUser(id: "anon-9"))
        let vm = AuthViewModel(api: api)
        var transfers: [[String]] = []
        vm.onAccountReplacedTransferAlarms = { from, to in transfers.append([from, to]) }

        await vm.restoreSession()

        XCTAssertEqual(api.installCallCount, 1)
        XCTAssertEqual(vm.session?.user.id, "anon-9")
        XCTAssertEqual(transfers, [["user-1", "anon-9"]])
    }

    /// 이미 이 설치에 붙은 세션이면 adopt 를 부르지 않는다.
    func test_restoreSession_linkedSessionSkipsAdopt() async throws {
        InstallIdentity.reset()
        _ = InstallIdentity.ensure()
        InstallIdentity.markLinked(userID: "user-1")
        try KeychainStore.saveSession(AuthSession(token: "linked-token", user: AuthUser(id: "user-1")))
        addTeardownBlock { KeychainStore.deleteSession(); InstallIdentity.reset() }
        let api = MockAuthAPI()
        api.meResult = .success(AuthUser(id: "user-1"))
        let vm = AuthViewModel(api: api)

        await vm.restoreSession()

        XCTAssertEqual(api.adoptCallCount, 0)
        XCTAssertEqual(api.installCallCount, 0)
        XCTAssertEqual(vm.session?.user.id, "user-1")
    }

    /// 데이터 삭제 — 설치 식별자는 그대로 두고 `/auth/install` 이 준 새 계정(`created: true`)으로 처음부터 시작한다.
    /// 알람은 끄고 지운다(옮기지 않는다).
    func test_requestAccountDeletion_startsFreshAccountWithSameInstallID() async throws {
        InstallIdentity.reset()
        addTeardownBlock { KeychainStore.deleteSession(); InstallIdentity.reset() }
        let installID = try XCTUnwrap(InstallIdentity.ensure())
        let api = MockAuthAPI()
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-2"), created: true))]
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        var stopped: [String?] = []
        var deletedAlarms = 0
        var transfers = 0
        vm.onLeaveAccountStopAlarms = { id in stopped.append(id); return true }
        vm.onAccountResetDeleteAlarms = { deletedAlarms += 1 }
        vm.onAccountReplacedTransferAlarms = { _, _ in transfers += 1 }

        await vm.requestAccountDeletion()

        XCTAssertEqual(vm.session?.user.id, "anon-2")
        XCTAssertEqual(InstallIdentity.currentID, installID, "데이터 삭제가 설치 식별자를 바꾸면 안 된다")
        XCTAssertEqual(stopped, ["user-1"])
        XCTAssertEqual(deletedAlarms, 1)
        XCTAssertEqual(transfers, 0, "지운 계정의 알람을 새 계정으로 옮기면 안 된다")
        XCTAssertNotNil(vm.accountResetNotice)
    }

    /// 403 `ACCOUNT_PENDING_DELETION` 인데 설치 요청이 `created: false` — 구매 복원이 계정을 옮긴 응답을 놓쳤다. 지우지 않고
    /// 세션만 갈아 끼운다.
    func test_pendingDeletion_createdFalseSwapsSessionWithoutWiping() async {
        addTeardownBlock { KeychainStore.deleteSession() }
        let api = MockAuthAPI()
        api.meResult = .failure(
            APIError.server(status: 403, message: "Account is scheduled for deletion", errorCode: "ACCOUNT_PENDING_DELETION")
        )
        api.installResults = [.success(InstallSessionResponse(token: "owner-token", user: AuthUser(id: "owner-1"), created: false))]
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        var stopped = 0
        var transfers: [[String]] = []
        vm.onLeaveAccountStopAlarms = { _ in stopped += 1; return true }
        vm.onAccountReplacedTransferAlarms = { from, to in transfers.append([from, to]) }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.token, "owner-token")
        XCTAssertEqual(stopped, 0, "옮긴 계정인데 알람을 껐다")
        XCTAssertEqual(transfers, [["user-1", "owner-1"]])
    }

    /// 403 `ACCOUNT_PENDING_DELETION` 인데 설치 요청이 실패했다 — 옮긴 계정일 수 있으니 지우지 않고 다음에 다시 한다.
    func test_pendingDeletion_installFailureKeepsSessionAndAlarms() async {
        let api = MockAuthAPI()
        api.meResult = .failure(
            APIError.server(status: 403, message: "Account is scheduled for deletion", errorCode: "ACCOUNT_PENDING_DELETION")
        )
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        var stopped = 0
        vm.onLeaveAccountStopAlarms = { _ in stopped += 1; return true }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.token, "test-jwt")
        XCTAssertEqual(stopped, 0)
    }

    /// 새 설치 표시가 없으면(앱을 지웠다 깔았다) 세션과 함께 설치 식별자도 지운다 — 다시 깔면 새 계정이다.
    func test_freshInstallMarkerClearsInstallIdentity() throws {
        let key = "com.alarmtalk.app.installMarker\(TestIsolation.storageSuffix)"
        let hadMarker = UserDefaults.standard.bool(forKey: key)
        addTeardownBlock { UserDefaults.standard.set(hadMarker, forKey: key); InstallIdentity.reset() }
        _ = InstallIdentity.ensure()
        XCTAssertNotNil(InstallIdentity.currentID)
        UserDefaults.standard.removeObject(forKey: key)

        KeychainStore.clearSessionIfFreshInstall()

        XCTAssertNil(InstallIdentity.currentID)
    }

    // MARK: - signOut clears state

    func test_signOut_clearsSession() {
        let vm = AuthViewModel(api: MockAuthAPI())
        vm._setSessionForTesting(makeEmailSession())

        vm.signOut(message: "bye")

        XCTAssertNil(vm.session)
        XCTAssertEqual(vm.statusMessage, "bye")
    }

    func test_requestAccountDeletion_signsOutAndClearsSnapshot() async {
        let suiteName = "AuthViewModelTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defaults.removePersistentDomain(forName: suiteName)
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let snapshotStore = AccessSnapshotStore(defaults: defaults)
        snapshotStore.patchWithoutOwnershipCheck("user-1") { $0.subscriptionResponse = subscription(planKey: "personal") }

        let api = MockAuthAPI()
        api.requestAccountDeletionResult = .success(AccountDeletionResponse(success: true))
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: snapshotStore
        )
        vm._setSessionForTesting(makeEmailSession())

        await vm.requestAccountDeletion()

        XCTAssertNil(vm.session)
        XCTAssertEqual(api.requestAccountDeletionCallCount, 1)
        XCTAssertFalse(vm.pendingDeletion)
        XCTAssertNil(snapshotStore.read(userID: "user-1").subscriptionResponse)
    }

    /// **탈퇴 유예 세션은 끝난 세션이다.** 같은 설치 식별자로 받은 새 계정(`created: true`)으로 처음 실행처럼 시작한다
    /// (`docs/spec/session-and-auth.md` 「세션을 잃었을 때 · 데이터 삭제」).
    func test_refreshUser_startsFresh_whenStatusPending() async {
        let previous = KeychainStore.readSession()
        defer {
            if let previous { try? KeychainStore.saveSession(previous) } else { KeychainStore.deleteSession() }
        }
        let api = MockAuthAPI()
        api.meResult = .success(
            AuthUser(id: "user-1", plan: "free", deletionStatus: "pending_deletion")
        )
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-2"), created: true))]
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "pending-\(UUID().uuidString)")!)
        )
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        try? KeychainStore.saveSession(session)
        var stoppedAlarmsFor: [String?] = []
        vm.onLeaveAccountStopAlarms = { userID in stoppedAlarmsFor.append(userID); return true }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.user.id, "anon-2", "유예 세션을 남기면 모든 요청이 403 인 채로 화면만 열린다")
        XCTAssertFalse(vm.pendingDeletion)
        // 자동 만료가 아니라 떠나기다 — 알람까지 끈다(코덱스 #904).
        XCTAssertEqual(stoppedAlarmsFor, [session.user.id])
    }

    /// 다른 기기에서 탈퇴를 신청해 끊긴 세션 — `/auth/me` 는 401 이 아니라 403 `ACCOUNT_PENDING_DELETION` 으로 답한다.
    /// 자동 만료(알람 예약을 남긴다)로 읽으면 로그인 화면 뒤에서 숨은 알람이 운다(코덱스 #904). 떠나기로 정리하고
    /// 자동 만료 표시는 남기지 않는다.
    func test_refreshUser_leavesAccount_whenSessionWasCutByDeletionElsewhere() async {
        let previous = KeychainStore.readSession()
        defer {
            if let previous { try? KeychainStore.saveSession(previous) } else { KeychainStore.deleteSession() }
            SessionExpiryStore.clear()
        }
        SessionExpiryStore.clear()
        let api = MockAuthAPI()
        api.meResult = .failure(
            APIError.server(status: 403, message: "Account is scheduled for deletion", errorCode: "ACCOUNT_PENDING_DELETION")
        )
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-2"), created: true))]
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "cut-\(UUID().uuidString)")!)
        )
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        try? KeychainStore.saveSession(session)
        var stoppedAlarmsFor: [String?] = []
        vm.onLeaveAccountStopAlarms = { userID in stoppedAlarmsFor.append(userID); return true }
        var pushCacheCleared = 0
        vm.onServerRemovedPushRegistration = { pushCacheCleared += 1 }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.user.id, "anon-2")
        XCTAssertEqual(stoppedAlarmsFor, [session.user.id])
        XCTAssertEqual(pushCacheCleared, 1)
        XCTAssertNil(SessionExpiryStore.expiredOwnerUserId, "자동 만료 표시가 남으면 떼어낸 알람이 되살아난다")
    }

    /// 어느 요청이든 403 `ACCOUNT_PENDING_DELETION` 을 받으면(백그라운드 동기화 포함) 통신 계층이 알리고, 그 토큰의
    /// 세션이면 떠난다(코덱스 #904 — 전경의 `refreshUser` 만 보면 무음 푸시를 놓친 기기의 알람이 남는다).
    func test_pendingDeletionNotificationFromAnyRequestLeavesTheAccount() async {
        let previous = KeychainStore.readSession()
        defer {
            if let previous { try? KeychainStore.saveSession(previous) } else { KeychainStore.deleteSession() }
            SessionExpiryStore.clear()
        }
        let api = MockAuthAPI()
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-2"), created: true))]
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "notify-\(UUID().uuidString)")!)
        )
        let session = makeEmailSession()
        vm._setSessionForTesting(session)
        var stopped: [String?] = []
        vm.onLeaveAccountStopAlarms = { userID in stopped.append(userID); return true }

        // 옛 토큰의 403 은 지금 세션을 건드리지 않는다.
        NotificationCenter.default.post(
            name: AlarmTalkAPI.accountPendingDeletionNotification, object: nil,
            userInfo: [AlarmTalkAPI.unauthorizedTokenKey: "some-old-token"]
        )
        NotificationCenter.default.post(
            name: AlarmTalkAPI.accountPendingDeletionNotification, object: nil,
            userInfo: [AlarmTalkAPI.unauthorizedTokenKey: session.token]
        )
        for _ in 0..<200 where vm.session?.user.id != "anon-2" { await Task.yield() }

        XCTAssertEqual(vm.session?.user.id, "anon-2")
        XCTAssertEqual(stopped, [session.user.id], "한 번만, 지금 세션의 계정만 정리한다")
    }

    /// 푸시 등록 확인을 내리는 첫 기다림 사이에 세션이 바뀌었으면 알람·설정 정리를 시작하지도 않는다(코덱스 #904).
    func test_leaveForPendingDeletion_stopsBeforeAlarmCleanupWhenSessionChangedEarly() async {
        let previous = KeychainStore.readSession()
        defer {
            if let previous { try? KeychainStore.saveSession(previous) } else { KeychainStore.deleteSession() }
        }
        let api = MockAuthAPI()
        api.meResult = .failure(
            APIError.server(status: 403, message: "Account is scheduled for deletion", errorCode: "ACCOUNT_PENDING_DELETION")
        )
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-2"), created: true))]
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "early-\(UUID().uuidString)")!)
        )
        let old = makeEmailSession()
        vm._setSessionForTesting(old)
        let fresh = AuthSession(token: "fresh-token", user: old.user)
        vm.onServerRemovedPushRegistration = { vm._setSessionForTesting(fresh) }
        var stopped = 0
        vm.onLeaveAccountStopAlarms = { _ in stopped += 1; return true }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.token, "fresh-token")
        XCTAssertEqual(stopped, 0, "새 세션의 알람을 껐다")
    }

    /// 알람 정리를 기다리는 사이 세션이 바뀌었으면 새 세션을 끊지 않는다(코덱스 #904).
    func test_leaveForPendingDeletion_doesNotSignOutASessionCreatedWhileCleaningUp() async {
        let previous = KeychainStore.readSession()
        defer {
            if let previous { try? KeychainStore.saveSession(previous) } else { KeychainStore.deleteSession() }
        }
        let api = MockAuthAPI()
        api.meResult = .failure(
            APIError.server(status: 403, message: "Account is scheduled for deletion", errorCode: "ACCOUNT_PENDING_DELETION")
        )
        api.installResults = [.success(InstallSessionResponse(token: "anon-token", user: AuthUser(id: "anon-2"), created: true))]
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "relogin-\(UUID().uuidString)")!)
        )
        let old = makeEmailSession()
        vm._setSessionForTesting(old)
        let fresh = AuthSession(token: "fresh-token", user: old.user)
        vm.onLeaveAccountStopAlarms = { _ in
            // 정리를 기다리는 사이 세션이 바뀌었다.
            vm._setSessionForTesting(fresh)
            return true
        }

        await vm.refreshUser()

        XCTAssertEqual(vm.session?.token, "fresh-token", "정리 뒤의 로그아웃이 새 세션을 끊었다")
    }

    /// 세션·보관 캐시는 사례별로 격리하고, 실제 APNs 호출 대신 launch가 연결하는 훅을 관찰한다.
    private func withPendingDeletion(
        _ body: (AuthViewModel, MockAuthAPI) async throws -> Void
    ) async throws {
        let previous = KeychainStore.readSession()
        let suite = "recovery-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        let userID = UUID().uuidString
        defer {
            PendingSignOutStore.clear(userID)
            defaults.removePersistentDomain(forName: suite)
            if let previous { try? KeychainStore.saveSession(previous) }
            else { KeychainStore.deleteSession() }
        }
        let api = MockAuthAPI()
        let user = AuthUser(id: userID, plan: "free", deletionStatus: "pending_deletion")
        api.meResult = .success(user)
        let vm = AuthViewModel(api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: defaults))
        defer {
            vm.prepareAccountRecovery = { _ in }
            vm.onAccountRecovered = { _ in }
            api.beforeMeResponse = nil
        }
        // 1.2.13 이하에서 유예 화면에 머물던 세션이 이 버전으로 올라온 상태를 심는다 — 2026-10-15 부터 앱은 유예
        // 세션을 **만들지 않는다**(`refreshUser` 가 끊는다 — `test_refreshUser_signsOut_whenStatusPending`).
        let session = AuthSession(token: UUID().uuidString, user: user)
        vm._setSessionForTesting(session)
        try KeychainStore.saveSession(session)
        try await body(vm, api)
    }

    func test_storedPendingSessionDetectsRecoveryAfterCleanupMarkerClearedAndViewModelRestarted() async throws {
        try await withPendingDeletion { vm, api in
            var active = try XCTUnwrap(vm.session?.user)
            PendingSignOutStore.mark(active.id)
            PendingSignOutStore.markServerCleanup(token: "old-cleanup-token", for: active.id)
            // 표시 해제 직후, active 세션 저장 전에 앱이 종료된 중간 상태를 재현한다.
            PendingSignOutStore.clear(active.id)
            XCTAssertEqual(KeychainStore.readSession()?.user.deletionStatus, "pending_deletion")
            XCTAssertFalse(PendingSignOutStore.isPending(active.id))
            XCTAssertNil(PendingSignOutStore.serverCleanupToken(for: active.id))
            active.deletionStatus = "active"
            api.meResult = .success(active)
            let suite = "restored-recovery-\(UUID().uuidString)"
            let defaults = UserDefaults(suiteName: suite)!
            defer { defaults.removePersistentDomain(forName: suite) }
            let restarted = AuthViewModel(api: api,
                accessSnapshotStore: AccessSnapshotStore(defaults: defaults))
            XCTAssertFalse(restarted.pendingDeletion, "메모리 플래그는 새 실행에서 false로 시작한다")
            XCTAssertEqual(restarted.session?.user.deletionStatus, "pending_deletion")
            var preparations = 0
            var restarts = 0
            restarted.prepareAccountRecovery = { _ in preparations += 1 }
            restarted.onAccountRecovered = { _ in restarts += 1 }
            await restarted.refreshUser()
            await restarted.refreshUser()
            XCTAssertEqual(restarts, 1, "저장된 pending→active도 복구 완료 경로를 통과한다")
            XCTAssertEqual(preparations, 1)
            XCTAssertEqual(KeychainStore.readSession()?.user.deletionStatus, "active")
            XCTAssertFalse(PendingSignOutStore.isPending(active.id))
        }
    }

    func test_checkConsentStatus_setsNeedsConsent() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(needsConsent: true, required: ["terms"], missing: ["terms"]))
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "consent-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())

        await vm.checkConsentStatus()

        XCTAssertTrue(vm.needsConsent)
        XCTAssertEqual(api.consentStatusCallCount, 1)
    }

    func test_submitConsents_recordsAllRequiredAndMarketing() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: true,
            needsCollection: true,
            collect: ["age14", "terms", "privacy", "overseas_transfer", "voice_biometric", "marketing"],
            optional: ["voice_biometric", "marketing"]
        ))
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "consent2-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())
        await vm.checkConsentStatus()
        XCTAssertTrue(vm.needsConsent)

        await vm.submitConsents(agreedOptional: ["voice_biometric", "marketing"])

        XCTAssertFalse(vm.needsConsent)
        XCTAssertEqual(api.recordConsentsCallCount, 1)
        let consents = api.lastRecordConsentsRequest?.consents ?? []
        XCTAssertEqual(
            Set(consents.filter { $0.agreed }.map { $0.type }),
            ["terms", "privacy", "age14", "voice_biometric", "overseas_transfer", "marketing"]
        )
        // 모든 항목이 현재 정책 버전을 동봉해야 한다.
        XCTAssertTrue(consents.allSatisfy { $0.version == AuthViewModel.currentPolicyVersion })
    }

    func test_makeConsentsRequest_usesSensitiveConsentChoices() {
        let request = AuthViewModel.makeConsentsRequest(
            collect: ["terms", "privacy", "age14", "voice_biometric", "overseas_transfer", "marketing"],
            optional: ["voice_biometric", "marketing"],
            agreedOptional: []
        )
        let values = Dictionary(uniqueKeysWithValues: request.consents.map { ($0.type, $0.agreed) })

        // 필수는 화면을 통과한 시점에 이미 체크됐다.
        XCTAssertEqual(values["terms"], true)
        XCTAssertEqual(values["privacy"], true)
        XCTAssertEqual(values["age14"], true)
        XCTAssertEqual(values["overseas_transfer"], true)
        // 선택은 사용자가 체크한 것만 true.
        XCTAssertEqual(values["voice_biometric"], false)
        XCTAssertEqual(values["marketing"], false)
    }

    // MARK: - collect 계약 (재동의에서 기존 동의를 지우지 않는다)

    /// ⚠ **이 테스트가 막는 것**: 예전에는 6종을 항상 보내서, 마케팅만 재수집하는 화면이
    /// 묻지도 않은 terms/privacy 를 함께 기록하고 **기존 marketing 동의를 화면 초기값으로
    /// 덮어썼다.** 제출은 `collect` 에 든 것만 나가야 한다.
    func test_makeConsentsRequest_submitsOnlyCollectedTypes() {
        let request = AuthViewModel.makeConsentsRequest(
            collect: ["marketing"],
            optional: ["voice_biometric", "marketing"],
            agreedOptional: ["marketing"]
        )
        XCTAssertEqual(request.consents.map(\.type), ["marketing"])
        XCTAssertEqual(request.consents.first?.agreed, true)
    }

    /// 이 앱이 그리지 못하는 유형(서버가 새 유형을 먼저 추가한 구간)은 제출하지 않는다.
    /// 보내면 **사용자가 본 적 없는 동의가 기록된다.**
    func test_makeConsentsRequest_dropsUnknownTypes() {
        let request = AuthViewModel.makeConsentsRequest(
            collect: ["terms", "biometric_v2_future"],
            optional: [],
            agreedOptional: []
        )
        XCTAssertEqual(request.consents.map(\.type), ["terms"])
    }

    /// 구버전 서버(optional 없음) 폴백은 화면과 같은 기준이어야 한다 — marketing 만 선택.
    /// 여기만 다르면 화면에서 선택으로 그린 항목이 제출에서 필수로 둔갑해 동의로 기록된다.
    func test_makeConsentsRequest_fallsBackToMarketingOnlyOptional() {
        let request = AuthViewModel.makeConsentsRequest(
            collect: ["terms", "marketing"], optional: [], agreedOptional: []
        )
        let values = Dictionary(uniqueKeysWithValues: request.consents.map { ($0.type, $0.agreed) })
        XCTAssertEqual(values["terms"], true)
        XCTAssertEqual(values["marketing"], false)
    }

    /// **선택 유형만 재수집하는 경우** `needs_consent` 는 false 다. 그것만 보면 화면이
    /// 영영 안 떠 재수집이 일어나지 않는다 — `showConsentScreen` 이 받아야 한다.
    func test_showConsentScreen_trueWhenOnlyOptionalNeedsCollection() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: false, needsCollection: true, collect: ["marketing"], optional: ["marketing"]
        ))
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "consent3-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())

        await vm.checkConsentStatus()

        XCTAssertFalse(vm.needsConsent, "선택 동의로 앱이 잠기면 안 된다")
        XCTAssertTrue(vm.showConsentScreen, "그래도 화면은 떠야 재수집이 일어난다")
    }

    // MARK: - 민감 동의 (목소리/TTS 라우트 403)

    /// ⚠ **가입 때 voice_biometric 을 거절한 사람의 유일한 회복 경로다.**
    /// 서버는 이미 '거절' 로 답한 유형을 `collect` 에 담지 않으므로, 가입 게이트를 열면
    /// 항목이 하나도 없는 화면이 떠서 동의할 방법이 없다 → 같은 403 무한 반복.
    func test_consentRequiredWithSensitiveType_opensSheetNotSignupGate() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "sensitive1-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())

        NotificationCenter.default.post(
            name: AlarmTalkAPI.consentRequiredNotification,
            object: nil,
            userInfo: [AlarmTalkAPI.consentRequiredTypeKey: "voice_biometric"]
        )
        await Task.yield()
        try? await Task.sleep(nanoseconds: 50_000_000)

        XCTAssertFalse(vm.needsConsent, "민감 동의로 가입 게이트를 열면 안 된다")
        XCTAssertEqual(vm.pendingSensitiveConsent?.types, ["voice_biometric"])
        XCTAssertTrue(vm.consentSensitiveMissing.contains("voice_biometric"))
    }

    /// 403 뒤 상태 조회도 실패하면 빈 화면 대신 가입 필수 목록으로 폴백한다.
    func test_consentRequiredWithoutType_fillsCollectFallback() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .failure(APIError.invalidResponse)
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "sensitive2-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())

        NotificationCenter.default.post(name: AlarmTalkAPI.consentRequiredNotification, object: nil)
        await Task.yield()
        try? await Task.sleep(nanoseconds: 50_000_000)

        XCTAssertTrue(vm.needsConsent)
        XCTAssertEqual(vm.consentCollect, AuthViewModel.signupRequiredConsentTypes)
        XCTAssertNil(vm.pendingSensitiveConsent)
    }

    /// 시트가 물어본 유형만 기록하고, 성공하면 목록에서 지운다 —
    /// 안 지우면 목소리 등록 화면이 이미 받은 동의를 또 묻는다.
    func test_agreeToPendingSensitiveConsent_recordsAndClears() async {
        let api = MockAuthAPI()
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "sensitive3-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())
        NotificationCenter.default.post(
            name: AlarmTalkAPI.consentRequiredNotification,
            object: nil,
            userInfo: [AlarmTalkAPI.consentRequiredTypeKey: "voice_biometric"]
        )
        await Task.yield()
        try? await Task.sleep(nanoseconds: 50_000_000)

        XCTAssertEqual(vm.pendingSensitiveConsent?.types, ["voice_biometric"])
        await vm.agreeToPendingSensitiveConsent()

        XCTAssertEqual(api.lastRecordConsentsRequest?.consents.map(\.type), ["voice_biometric"])
        XCTAssertEqual(api.lastRecordConsentsRequest?.consents.first?.agreed, true)
        XCTAssertFalse(vm.consentSensitiveMissing.contains("voice_biometric"))
        XCTAssertNil(vm.pendingSensitiveConsent)
    }

    /// 제출에 성공하면 화면이 닫혀야 한다 — collect 를 비우지 않으면 계속 떠 있다.
    func test_submitConsents_closesScreenOnSuccess() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: false, needsCollection: true, collect: ["marketing"], optional: ["marketing"]
        ))
        let vm = AuthViewModel(
            api: api,
            accessSnapshotStore: AccessSnapshotStore(defaults: UserDefaults(suiteName: "consent4-\(UUID().uuidString)")!)
        )
        vm._setSessionForTesting(makeEmailSession())
        await vm.checkConsentStatus()
        XCTAssertTrue(vm.showConsentScreen)

        await vm.submitConsents(agreedOptional: [])

        XCTAssertFalse(vm.showConsentScreen)
    }

    func test_consentRequiredNotification_fetchesOnlyTheChangedConsentAndRestartsSyncOnSubmit() async {
        let api = MockAuthAPI()
        api.consentStatusResult = .success(ConsentStatusResponse(
            needsConsent: true, needsCollection: true, collect: ["privacy"],
            optional: [], hasPriorConsent: true
        ))
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        let answered = expectation(description: "403 뒤 정확한 목록을 표시한다")
        let subscription = vm.$consentCollect.dropFirst().sink { values in
            if values == ["privacy"] { answered.fulfill() }
        }
        NotificationCenter.default.post(name: AlarmTalkAPI.consentRequiredNotification, object: nil)
        await fulfillment(of: [answered], timeout: 3)
        withExtendedLifetime(subscription) {}
        XCTAssertTrue(vm.needsConsent)
        XCTAssertTrue(vm.consentIsReconsent)
        XCTAssertEqual(api.consentStatusCallCount, 1)
        await vm.submitConsents(agreedOptional: [])
        XCTAssertEqual(api.lastRecordConsentsRequest?.consents.map(\.type), ["privacy"])
        XCTAssertFalse(vm.showConsentScreen)
    }

    func test_consent403_overlappingForegroundLookupFailureStillOpensFallback() async {
        let api = MockAuthAPI()
        let gateSent = expectation(description: "403 목록 조회 전송")
        let held = HeldMeResponses(arrivals: [1: gateSent])
        api.consentStatusResponder = { call in
            if call == 1 { await held.hold(call) }
            throw APIError.invalidResponse
        }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        NotificationCenter.default.post(name: AlarmTalkAPI.consentRequiredNotification, object: nil)
        await fulfillment(of: [gateSent], timeout: 3)
        defer { held.release(1) }

        // 일반 전경 조회가 revision을 앞질렀다. 403 조회의 답은 아직 오지 않았다.
        await vm.checkConsentStatus()

        XCTAssertEqual(api.consentStatusCallCount, 2)
        XCTAssertTrue(vm.needsConsent, "최신 조회가 실패해도 확인된 403을 잊으면 안 된다")
        XCTAssertEqual(vm.consentCollect, AuthViewModel.signupRequiredConsentTypes)
        XCTAssertTrue(vm.showConsentScreen)
    }

    func test_consent403_appliedSuccessClearsPendingFallbackEvenWhileOlderLookupWaits() async {
        let api = MockAuthAPI()
        let gateSent = expectation(description: "403 목록 조회 전송")
        let held = HeldMeResponses(arrivals: [1: gateSent])
        api.consentStatusResponder = { call in
            if call == 1 { await held.hold(call) }
            if call == 2 { return ConsentStatusResponse(needsConsent: false) }
            throw APIError.invalidResponse
        }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        NotificationCenter.default.post(name: AlarmTalkAPI.consentRequiredNotification, object: nil)
        await fulfillment(of: [gateSent], timeout: 3)
        defer { held.release(1) }

        await vm.checkConsentStatus() // 다른 기기에서 동의를 마친 최신 상태
        await vm.checkConsentStatus() // 그 뒤의 일시적 실패

        XCTAssertEqual(api.consentStatusCallCount, 3)
        XCTAssertFalse(vm.needsConsent, "성공한 최신 조회가 해소한 403을 다시 열면 안 된다")
        XCTAssertTrue(vm.consentCollect.isEmpty)
    }

    func test_consent403_successfulSubmissionClearsPendingFallback() async {
        let api = MockAuthAPI()
        let gateSent = expectation(description: "403 목록 조회 전송")
        let held = HeldMeResponses(arrivals: [1: gateSent])
        api.consentStatusResponder = { call in
            if call == 1 { await held.hold(call) }
            throw APIError.invalidResponse
        }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        NotificationCenter.default.post(name: AlarmTalkAPI.consentRequiredNotification, object: nil)
        await fulfillment(of: [gateSent], timeout: 3)
        defer { held.release(1) }
        await vm.checkConsentStatus() // 실패 폴백의 실제 항목을 사용자에게 표시
        XCTAssertTrue(vm.showConsentScreen)

        await vm.submitConsents(agreedOptional: [])
        await vm.checkConsentStatus() // 제출 뒤 네트워크 실패

        XCTAssertEqual(api.recordConsentsCallCount, 1)
        XCTAssertFalse(vm.showConsentScreen, "제출한 동의를 옛 403 때문에 다시 받으면 안 된다")
        XCTAssertFalse(vm.needsConsent)
    }

    // MARK: - 광고성 정보 수신 토글 (`docs/spec/consent.md` 「광고성 정보 수신 토글」)

    private func marketingConsents(_ agreed: Bool) -> ConsentListResponse {
        ConsentListResponse(consents: [
            ConsentRecord(consentType: "marketing", policyVersion: "8", agreed: agreed, agreedAt: nil),
        ])
    }

    /// 읽기 전에는 **모른다** — false 로 시작하면 동의한 사람에게 '꺼짐' 을 그리고 눌리기까지 한다.
    func test_marketingConsent_읽기_전에는_모른다() {
        let vm = AuthViewModel(api: MockAuthAPI())
        vm._setSessionForTesting(makeEmailSession())

        XCTAssertNil(vm.marketingConsentAgreed)
    }

    /// 다시 들어온 화면의 조회가 떠 있는 동안 켰다 — 그 조회의 늦은 답(켜기 전의 서버 값)이 스위치를 되돌리면
    /// 서버는 켬인데 스위치는 끔이다.
    func test_marketingConsent_토글_전에_떠난_조회의_답은_켠_값을_덮지_않는다() async {
        let api = MockAuthAPI()
        let reloadSent = expectation(description: "다시 들어온 화면의 조회 전송")
        let held = HeldMeResponses(arrivals: [2: reloadSent])
        let stale = marketingConsents(false)
        api.listConsentsResponder = { call in
            if call == 2 { await held.hold(call) }
            return stale
        }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        await vm.loadMarketingConsent()
        XCTAssertEqual(vm.marketingConsentAgreed, false)

        let reload = Task { await vm.loadMarketingConsent() }
        await fulfillment(of: [reloadSent], timeout: 3)
        await vm.updateMarketingConsent(true)
        held.release(2)
        await reload.value

        XCTAssertEqual(api.recordConsentsCallCount, 1)
        XCTAssertEqual(vm.marketingConsentAgreed, true, "서버는 켬을 받았다 — 늦게 온 조회가 끔으로 되돌리면 안 된다")
    }

    /// 쓰기는 한 번에 하나다. 화면을 나갔다 들어오면 화면 상태는 새로 만들어지므로, 잠금이 화면에 있으면 앞 쓰기가
    /// 도는 중에 또 보내 서버에 늦게 닿은 쪽이 이긴다. 그 사이의 진입 조회도 쓰기 결과보다 낡았다.
    /// 쓰는 동안에도 누를 수 있다 — 겹쳐 보내지 않고, 앞 쓰기가 끝나면 **마지막으로 누른 값**을 이어 보낸다(2026-10-29 두 앱
    /// 비교 — 예전 iOS 는 쓰는 동안 스위치를 잠갔다). 쓰는 동안에는 조회도 하지 않는다.
    func test_marketingConsent_쓰는_동안_누른_마지막_값을_이어_보낸다() async {
        let api = MockAuthAPI()
        api.listConsentsResult = .success(marketingConsents(false))
        let writeSent = expectation(description: "쓰기 전송")
        let held = HeldMeResponses(arrivals: [1: writeSent])
        api.recordConsentsResponder = { call in
            if call == 1 { await held.hold(call) }
            return RecordConsentsResponse(success: true, recorded: 1)
        }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        await vm.loadMarketingConsent()

        let write = Task { await vm.updateMarketingConsent(true) }
        await fulfillment(of: [writeSent], timeout: 3)
        XCTAssertTrue(vm.marketingConsentWriteInFlight)
        await vm.updateMarketingConsent(false)
        XCTAssertEqual(vm.marketingConsentAgreed, false, "누른 값은 곧바로 그린다")
        await vm.loadMarketingConsent()

        XCTAssertEqual(api.recordConsentsCallCount, 1, "앞 쓰기가 끝나기 전에 겹쳐 보내지 않는다")
        XCTAssertEqual(api.listConsentsCallCount, 1, "쓰는 동안에는 조회하지 않는다")
        held.release(1)
        await write.value
        XCTAssertEqual(api.recordConsentsCallCount, 2, "끝나면 마지막 값을 이어 보낸다")
        XCTAssertEqual(api.lastRecordConsentsRequest?.consents.first?.agreed, false)
        XCTAssertFalse(vm.marketingConsentWriteInFlight)
        XCTAssertEqual(vm.marketingConsentAgreed, false)
    }

    /// 로그인한 동안의 실패는 **그 동작의 자리에** 남는다(2026-10-29 오너 — 알림이 아니라 빨간 글자). `statusMessage` 는 로그인
    /// 화면만 그려서, 예전에는 스위치만 되돌아가고 이유는 어디에도 안 보였다.
    func test_로그인_중_실패는_그_동작의_자리에_남고_다시_누르면_지운다() async {
        let api = MockAuthAPI()
        api.listConsentsResult = .success(marketingConsents(false))
        api.recordConsentsResult = .failure(APIError.invalidResponse)
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        await vm.loadMarketingConsent()

        await vm.updateMarketingConsent(true)
        XCTAssertNotNil(vm.actionErrorMessage(for: .marketing))
        XCTAssertNil(vm.actionErrorMessage(for: .withdrawal), "다른 동작의 자리에는 그리지 않는다")
        XCTAssertEqual(vm.marketingConsentAgreed, false)

        api.recordConsentsResult = .success(RecordConsentsResponse(success: true, recorded: 1))
        await vm.updateMarketingConsent(true)
        XCTAssertNil(vm.actionErrorMessage(for: .marketing), "다시 누르면 지운다")

        api.recordConsentsResult = .failure(APIError.invalidResponse)
        await vm.updateMarketingConsent(false)
        XCTAssertNotNil(vm.actionErrorMessage(for: .marketing))
        vm.signOut(revokeOnServer: false)
        XCTAssertNil(vm.actionError, "계정을 떠나면 앞 계정의 실패 표시도 내린다")
    }

    /// 쓰는 사이 계정이 바뀌었다 — 앞 계정 쓰기의 실패가 '직전 값' 으로 되돌리면 그 값이 다음 계정 화면에 남는다.
    func test_marketingConsent_계정이_바뀌면_앞_계정_쓰기의_답을_버린다() async {
        let api = MockAuthAPI()
        api.listConsentsResult = .success(marketingConsents(false))
        let writeSent = expectation(description: "쓰기 전송")
        let held = HeldMeResponses(arrivals: [1: writeSent])
        api.recordConsentsResponder = { call in
            if call == 1 { await held.hold(call) }
            throw APIError.invalidResponse
        }
        let vm = AuthViewModel(api: api)
        vm._setSessionForTesting(makeEmailSession())
        await vm.loadMarketingConsent()

        let write = Task { await vm.updateMarketingConsent(true) }
        await fulfillment(of: [writeSent], timeout: 3)
        vm.signOut(revokeOnServer: false)
        XCTAssertFalse(vm.marketingConsentWriteInFlight, "계정 정리가 잠금을 푼다")
        held.release(1)
        await write.value

        XCTAssertNil(vm.marketingConsentAgreed)
        XCTAssertNil(vm.statusMessage, "떠난 계정의 실패를 알리지 않는다")
    }

}

// MARK: - Mocks

/// `AuthAPIProviding` mock. `me(token:)` 호출에 미리 stub 한 결과를 반환한다.
private final class MockAuthAPI: AuthAPIProviding, @unchecked Sendable {
    enum StubResult {
        case success(AuthUser)
        case failure(APIError)
        /// `APIError` 가 아닌 임의의 Error 를 throw. URLError 등에 사용.
        case failureRaw(Error)
    }

    var meResult: StubResult = .failure(.invalidResponse)
    var beforeMeResponse: (@MainActor @Sendable () async -> Void)?
    /// 있으면 `meResult`·`meRolledToken`·`beforeMeResponse` 대신 **호출마다** 답을 정한다 — 인자는 몇 번째 호출(1부터)과
    /// 보낸 토큰. 겹쳐 떠 있는 조회들의 답이 도착하는 순서를 테스트가 정할 때 쓴다(`HeldMeResponses`).
    var meResponder: (@MainActor @Sendable (_ call: Int, _ token: String) async throws -> (token: String?, user: AuthUser))?
    /// `updateProfile` 이 서버에 닿은 뒤 응답이 돌아오기 전 — 그 사이의 로그아웃·재로그인을 흉내 낸다.
    var beforeUpdateProfileResponse: (@MainActor @Sendable () async -> Void)?
    var updateProfileResult: Result<UpdateProfileResponse, Error> = .success(
        UpdateProfileResponse(
            success: true,
            name: nil,
            dynamicPromptSettings: nil
        )
    )
    var requestAccountDeletionResult: Result<AccountDeletionResponse, Error> = .success(AccountDeletionResponse(success: true))
    var consentStatusResult: Result<ConsentStatusResponse, Error> = .success(ConsentStatusResponse(needsConsent: false))
    var consentStatusResponder: (@MainActor @Sendable (_ call: Int) async throws -> ConsentStatusResponse)?
    var recordConsentsResult: Result<RecordConsentsResponse, Error> = .success(RecordConsentsResponse(success: true, recorded: 4))
    private(set) var meCallCount = 0
    private(set) var updateProfileCallCount = 0
    private(set) var lastUpdateProfileRequest: UpdateProfileRequest?
    private(set) var requestAccountDeletionCallCount = 0
    private(set) var consentStatusCallCount = 0
    private(set) var recordConsentsCallCount = 0
    private(set) var lastRecordConsentsRequest: RecordConsentsRequest?
    /// `GET /auth/me` 가 rolling refresh 로 내려주는 새 토큰. nil 이면 서버가 재발급에
    /// 실패해 `token` 키를 뺀 경우를 흉내낸다.
    var meRolledToken: String?
    /// `me()` 에 실제로 전달된 토큰. rolling 이후 다음 호출이 새 토큰을 쓰는지 확인용.
    private(set) var lastMeToken: String?

    func me(token: String) async throws -> (token: String?, user: AuthUser) {
        meCallCount += 1
        lastMeToken = token
        if let meResponder {
            let call = meCallCount
            return try await meResponder(call, token)
        }
        let result = meResult
        let rolledToken = meRolledToken
        await beforeMeResponse?()
        switch result {
        case .success(let user):
            return (rolledToken, user)
        case .failure(let apiError):
            throw apiError
        case .failureRaw(let err):
            throw err
        }
    }

    func updateProfile(_ requestBody: UpdateProfileRequest, token: String) async throws -> UpdateProfileResponse {
        updateProfileCallCount += 1
        lastUpdateProfileRequest = requestBody
        let result = updateProfileResult
        await beforeUpdateProfileResponse?()
        switch result {
        case .success(let response):
            return response
        case .failure(let error):
            throw error
        }
    }

    func requestAccountDeletion(token: String) async throws -> AccountDeletionResponse {
        requestAccountDeletionCallCount += 1
        switch requestAccountDeletionResult {
        case .success(let response):
            return response
        case .failure(let error):
            throw error
        }
    }


    func consentStatus(token: String) async throws -> ConsentStatusResponse {
        consentStatusCallCount += 1
        if let consentStatusResponder {
            return try await consentStatusResponder(consentStatusCallCount)
        }
        switch consentStatusResult {
        case .success(let response):
            return response
        case .failure(let error):
            throw error
        }
    }

    /// 있으면 `recordConsentsResult` 대신 **호출마다** 답을 정한다 — 인자는 몇 번째 호출(1부터). 쓰기를 붙들어 두고
    /// 그 사이에 일어나는 일(조회·계정 정리)을 흉내 낼 때 쓴다(`HeldMeResponses`).
    var recordConsentsResponder: (@MainActor @Sendable (_ call: Int) async throws -> RecordConsentsResponse)?
    var listConsentsResult: Result<ConsentListResponse, Error> = .success(ConsentListResponse(consents: []))
    /// 있으면 `listConsentsResult` 대신 호출마다 답을 정한다 — 인자는 몇 번째 호출(1부터).
    var listConsentsResponder: (@MainActor @Sendable (_ call: Int) async throws -> ConsentListResponse)?
    private(set) var listConsentsCallCount = 0

    func listConsents(token: String) async throws -> ConsentListResponse {
        listConsentsCallCount += 1
        if let listConsentsResponder {
            return try await listConsentsResponder(listConsentsCallCount)
        }
        return try listConsentsResult.get()
    }

    func recordConsents(_ requestBody: RecordConsentsRequest, token: String) async throws -> RecordConsentsResponse {
        recordConsentsCallCount += 1
        lastRecordConsentsRequest = requestBody
        if let recordConsentsResponder {
            return try await recordConsentsResponder(recordConsentsCallCount)
        }
        switch recordConsentsResult {
        case .success(let response):
            return response
        case .failure(let error):
            throw error
        }
    }

    /// `POST /auth/install` 의 답 — 앞에서부터 하나씩 쓴다. 비면 오프라인처럼 실패한다.
    var installResults: [Result<InstallSessionResponse, Error>] = []
    private(set) var installCallCount = 0
    private(set) var lastInstallID: String?

    func installSession(installID: String) async throws -> InstallSessionResponse {
        installCallCount += 1
        lastInstallID = installID
        guard !installResults.isEmpty else { throw URLError(.notConnectedToInternet) }
        return try installResults.removeFirst().get()
    }

    /// `POST /auth/install/adopt` 의 답. 비면 오프라인처럼 실패한다.
    var adoptResult: Result<AuthSession, Error>?
    private(set) var adoptCallCount = 0
    private(set) var lastAdoptToken: String?

    func adoptInstall(installID: String, token: String) async throws -> AuthSession {
        adoptCallCount += 1
        lastAdoptToken = token
        lastInstallID = installID
        guard let adoptResult else { throw URLError(.notConnectedToInternet) }
        return try adoptResult.get()
    }

    private(set) var logoutCallCount = 0
    private(set) var lastLogoutToken: String?
    var logoutResult: Result<Void, Error> = .success(())

    func logout(token: String) async throws {
        logoutCallCount += 1
        lastLogoutToken = token
        if case .failure(let error) = logoutResult {
            throw error
        }
    }
}

/// 겹쳐 떠 있는 계정·동의 조회의 답을 호출마다 붙잡았다가 테스트가 정한 순서로 내보낸다.
/// 붙잡는 순간 그 호출의 기대(`arrivals`)를 채운다 — 테스트는 그걸 기다려 '그 요청이 떠 있다' 를 확인한 뒤 다음 단계로 간다.
@MainActor
private final class HeldMeResponses {
    private var continuations: [Int: CheckedContinuation<Void, Never>] = [:]
    private let arrivals: [Int: XCTestExpectation]

    init(arrivals: [Int: XCTestExpectation]) {
        self.arrivals = arrivals
    }

    func hold(_ call: Int) async {
        await withCheckedContinuation { continuation in
            continuations[call] = continuation
            arrivals[call]?.fulfill()
        }
    }

    func release(_ call: Int) {
        continuations.removeValue(forKey: call)?.resume()
    }
}


