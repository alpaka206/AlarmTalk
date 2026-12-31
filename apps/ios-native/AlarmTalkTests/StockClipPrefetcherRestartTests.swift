import Foundation
import XCTest
@testable import AlarmTalk

/// **선다운로드는 대상이 넓어질 때만 다시 시작한다**(코덱스 #788 4차 회귀 방지).
///
/// 콜드 스타트·로그인에서는 내 목소리 목록이 서버에서 오기 전이라 첫 `start` 는 기본 목소리만
/// 대상으로 돈다. 목록이 도착해 내 클론 id 를 실어 다시 부를 때 "이미 돌고 있다" 로 무시하면
/// 그 클론의 사전렌더 클립은 이 세션 내내 안 받아진다. 반대로 빈 집합으로 온 호출(계정 키
/// `.task`)이 넓은 회차를 끊으면 안 된다.
@MainActor
final class StockClipPrefetcherRestartTests: XCTestCase {
    private var prefetcher: StockClipPrefetcher?

    override func tearDown() {
        // 실패 회차는 30초를 자므로, 남겨 두면 다음 테스트까지 산다.
        prefetcher?.cancel()
        prefetcher = nil
    }

    private var session: AuthSession {
        AuthSession(token: "token-restart", user: AuthUser(id: "owner-restart"))
    }

    /// 네트워크는 타지 않는다 — 닿을 수 없는 호스트라 회차는 곧바로 실패로 끝나고 30초를 잔다.
    private func makePrefetcher() -> StockClipPrefetcher {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [UnreachableURLProtocol.self]
        return StockClipPrefetcher(api: AlarmTalkAPI(
            baseURL: URL(string: "https://stock-restart.invalid/api/")!,
            session: URLSession(configuration: configuration)
        ))
    }

    func testShouldRestartOnlyWhenTargetsWiden() {
        XCTAssertFalse(StockClipPrefetcher.shouldRestart(running: [], requested: []))
        XCTAssertFalse(StockClipPrefetcher.shouldRestart(running: ["a"], requested: []))
        XCTAssertFalse(StockClipPrefetcher.shouldRestart(running: ["a", "b"], requested: ["a"]))
        XCTAssertTrue(StockClipPrefetcher.shouldRestart(running: [], requested: ["a"]))
        XCTAssertTrue(StockClipPrefetcher.shouldRestart(running: ["a"], requested: ["b"]))
    }

    /// 필요할 때 받는다(`docs/spec/voice-and-message.md`) — 폰에 둘 기본 목소리는 받겠다고 한 것·알람이 쓰는 것·이미 받은 것뿐이다.
    /// 안드로이드 `StockClipPrefetchPriorityTest` 의 같은 표.
    func testKeptDefaultVoicesAreWantedSavedOrCachedOnly() {
        let mina = systemVoiceIDPrefix + "000000000001"
        let annie = systemVoiceIDPrefix + "000000000002"
        let siwoo = systemVoiceIDPrefix + "000000000003"
        XCTAssertEqual(StockClipPrefetcher.keptDefaultVoices(wanted: [], savedAlarmVoices: [], cachedVoices: []), [])
        XCTAssertEqual(
            StockClipPrefetcher.keptDefaultVoices(wanted: [mina], savedAlarmVoices: [annie, "clone-1"], cachedVoices: [siwoo]),
            [mina, annie, siwoo],
            "내 목소리는 기본 목소리 목록에 넣지 않는다"
        )
        // 받지 않기로 한 목소리를 받겠다고 하면 도는 회차를 넓혀 다시 시작한다. 대상을 아직 정하기 전(nil)이면 끊지 않는다.
        XCTAssertTrue(StockClipPrefetcher.shouldRestartForVoice(runningKept: [mina], requestedVoiceID: annie))
        XCTAssertFalse(StockClipPrefetcher.shouldRestartForVoice(runningKept: [mina], requestedVoiceID: mina))
        XCTAssertFalse(StockClipPrefetcher.shouldRestartForVoice(runningKept: nil, requestedVoiceID: annie))
        XCTAssertFalse(StockClipPrefetcher.shouldRestartForVoice(runningKept: [mina], requestedVoiceID: "clone-1"))
        // 받겠다고 한 목록은 계정마다 쌓인다.
        let defaults = UserDefaults(suiteName: "StockClipWantedVoicesTests")!
        defaults.removePersistentDomain(forName: "StockClipWantedVoicesTests")
        StockClipPrefetcher.addWantedVoice(mina, userID: "u1", defaults: defaults)
        StockClipPrefetcher.addWantedVoice(annie, userID: "u1", defaults: defaults)
        XCTAssertEqual(StockClipPrefetcher.wantedVoiceIDs(userID: "u1", defaults: defaults), [mina, annie])
        XCTAssertEqual(StockClipPrefetcher.wantedVoiceIDs(userID: "u2", defaults: defaults), [])
        defaults.removePersistentDomain(forName: "StockClipWantedVoicesTests")
    }

    func testRowDownloadStateIsNilWhenDoneElsePercentOrButton() {
        XCTAssertNil(VoiceDownloadState.of(progress: nil, downloading: true))
        XCTAssertNil(VoiceDownloadState.of(progress: (0, 0), downloading: false))
        XCTAssertNil(VoiceDownloadState.of(progress: (67, 67), downloading: true))
        XCTAssertEqual(VoiceDownloadState.of(progress: (0, 67), downloading: false), .notDownloaded)
        XCTAssertEqual(VoiceDownloadState.of(progress: (33, 67), downloading: true), .downloading(percent: ClipReadiness.percent(done: 33, total: 67)))
    }

    func testWiderOwnedSetRestartsRunningPrefetchAndNarrowerCallIsIgnored() {
        let prefetcher = makePrefetcher()
        self.prefetcher = prefetcher
        prefetcher.start(session: session)
        XCTAssertEqual(prefetcher.runningOwnedVoiceProfileIDs, [])
        // 목록이 도착했다 — 넓어졌으니 다시 시작한다.
        prefetcher.start(session: session, ownedVoiceProfileIDs: ["clone-1"])
        XCTAssertEqual(prefetcher.runningOwnedVoiceProfileIDs, ["clone-1"])
        // 계정 키 `.task` 처럼 빈 집합으로 온 호출은 넓은 회차를 끊지 않는다.
        prefetcher.start(session: session)
        XCTAssertEqual(prefetcher.runningOwnedVoiceProfileIDs, ["clone-1"])
        // 더 넓어지면 합집합으로 다시 시작한다.
        prefetcher.start(session: session, ownedVoiceProfileIDs: ["clone-2"])
        XCTAssertEqual(prefetcher.runningOwnedVoiceProfileIDs, ["clone-1", "clone-2"])
        prefetcher.cancel()
        XCTAssertEqual(prefetcher.runningOwnedVoiceProfileIDs, [])
    }

    /// '신호 뒤'(클론 생성이 끝난 뒤의 다운로드) 회차를 창만 쓰는 넓히기가 끊고 다시 시작해도, 그
    /// 요구는 **이어 간다** — 안 이으면 새 회차가 신호 전에 출발한 목록으로 받아 새 클립을 놓친다.
    func testWideningRestartKeepsTheStricterManifestRequirement() {
        let prefetcher = makePrefetcher()
        self.prefetcher = prefetcher
        let signal = Date(timeIntervalSince1970: 1_800_000_000)
        prefetcher.start(session: session, ownedVoiceProfileIDs: ["clone-1"], manifestDepartedAfter: signal)
        XCTAssertEqual(prefetcher.runningManifestDepartedAfter, signal)
        prefetcher.start(session: session, ownedVoiceProfileIDs: ["clone-2"])
        XCTAssertEqual(prefetcher.runningOwnedVoiceProfileIDs, ["clone-1", "clone-2"])
        XCTAssertEqual(prefetcher.runningManifestDepartedAfter, signal, "넓히기는 신호 뒤 요구를 지우지 않는다")
        let later = signal.addingTimeInterval(10)
        prefetcher.start(session: session, ownedVoiceProfileIDs: ["clone-3"], manifestDepartedAfter: later)
        XCTAssertEqual(prefetcher.runningManifestDepartedAfter, later, "더 늦은 신호가 이긴다")
        prefetcher.cancel()
        XCTAssertNil(prefetcher.runningManifestDepartedAfter)
    }
}

/// 모든 요청을 즉시 연결 실패로 끝낸다.
private final class UnreachableURLProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
    }
    override func stopLoading() {}
}
