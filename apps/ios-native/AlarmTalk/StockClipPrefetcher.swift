import Foundation

/// 무료 버킷 스톡 클립 **선다운로드**.
///
/// 안드로이드 `sync/StockClipPrefetchWorker.kt` 미러. ⚠ **iOS 에는 이게 통째로 없었다** —
/// 대신 "기본 목소리를 골라보세요" 라는 iOS 전용 피커 화면이 그 자리를 차지하고 있었다.
/// 안드로이드는 고르라고 하지 않고 **받는다**(고르는 건 알람 편집기에서 한다).
///
/// 왜 미리 받나: 무료 테마는 울릴 때마다 클립을 순차로 바꾸므로(`FreeBucketSettings`
/// 주석 참조) **그 테마의 클립이 전부** 있어야 한다. 하나라도 비면 그 회차가 다른 클립으로
/// 대체되어 순서가 어긋난다. 알람을 만들 때 네트워크가 없어도 테마를 고를 수 있어야 하는
/// 것도 같은 이유다.
///
/// 받는 대상 = 기본(시스템) 목소리 × **기기 언어 하나** × 무료 버킷 카테고리.
///  - 언어를 하나로 좁힌다. 3개 언어를 다 받으면 3배인데 앱은 한 번에 한 언어만 쓰고,
///    언어를 바꾸면 다시 돌아 부족분을 채운다.
///  - **고를 수 있는 카테고리를 전부 받는다**(2026-09-02). 기본 목소리도 운세·사랑을
///    고를 수 있게 되면서(`docs/spec/voice-and-message.md` §2), 안 받는 종류가 있으면
///    **고를 수는 있는데 오프라인에서 소리가 안 나는** 알람이 생긴다.
///  - greeting 은 받지 않는다 — 알람 테마가 아니고(§2), 미리듣기용은 앱에 내장돼 있다.
@MainActor
final class StockClipPrefetcher: ObservableObject {

    /// 선다운로드 대상 카테고리.
    ///
    /// ⚠ **손으로 적지 않는다**(2026-09-02). 여기가 `["weather","medication"]` 로 박혀
    /// 있어서, 편집기 목록에 카테고리를 더해도 **그 클립만 안 받는** 상태가 됐다 — 고를
    /// 수는 있는데 오프라인에서 소리가 안 나는 종류가 생긴다. 안드로이드
    /// `StockClipPrefetchWorker.FREE_BUCKET_CATEGORIES` 도 `FreeBucketOrder` 에서 유도한다.
    static let freeBucketCategories: Set<String> = Set(FreeBucket.order.map(\.rawValue))

    /// 클립당 HTTP 왕복 1회다. 순차로 받으면 약전파에서 1분을 넘기므로 소량 병렬로 겹친다
    /// (서버·기기 부담을 감안해 안드로이드와 같은 4). 백그라운드 다운로드의 호스트당 연결 수도 이 값이다
    /// (`BackgroundClipDownloader.makeBackgroundConfiguration`).
    nonisolated static let parallelism = 4

    /// 매니페스트 **신선도 창**(초, 2026-09-29 효율 감사 M1 — iOS). 이 안에 출발해 공개된 매니페스트가
    /// 있으면 `run` 은 다시 받지 않고 그 공개본으로 받는다(`StockClipManifestStore.recentlyPublished`).
    ///
    /// 예전에는 `start` 마다 약 168KB 를 새로 받았다 — 콜드 스타트에 계정 키·언어 키·전경 복귀가
    /// 거의 동시에 부르고, 내 목소리 목록이 도착하면 대상을 넓혀 또 불러 3~5번, 전경 복귀마다 재바인딩의
    /// 강제 조회(의도)와 겹쳐 2번이었다. 45초는 한 번의 콜드 스타트·전경 복귀 안에서 겹치는 호출을 덮고,
    /// 다음 복귀에는 다시 받을 만큼 짧다 — 안드로이드 `StockClipManifestFlights.FRESH_WINDOW_MS` 와 같은 값이다.
    /// 규칙은 `docs/spec/voice-and-message.md` 「언제 받는가」.
    ///
    /// ⚠ **서버가 바뀐 것을 아는 자리는 창을 쓰지 않는다** — `start(manifestDepartedAfter:)` 로 그
    ///   시각 **뒤에 출발한** 응답만 받게 한다(클론 생성이 끝난 뒤의 다운로드, 준비 화면의 부족분).
    static let manifestFreshnessWindow: TimeInterval = 45

    enum State: Equatable {
        case idle
        case running(done: Int, total: Int)
        case finished
        case failed
    }

    @Published private(set) var state: State = .idle

    private let api: AlarmTalkAPI
    private var task: Task<Void, Never>?
    /// 지금 도는 회차가 받기로 한 **내 목소리** id 들. `start` 가 더 넓은 대상을 가져오면 그
    /// 회차를 끊고 넓은 대상으로 다시 시작한다(`shouldRestart`). 회차가 끝나거나 취소되면 비운다.
    private(set) var runningOwnedVoiceProfileIDs: Set<String> = []
    /// 지금 도는 회차의 '신호 뒤' 요구(`start(manifestDepartedAfter:)`). 넓히기로 다시 시작할 때 잇는다.
    private(set) var runningManifestDepartedAfter: Date?
    /// 지금 도는 회차가 받기로 한 **기본 목소리**(폰에 둘 목소리 — `keptDefaultVoices`). 회차가 매니페스트를 본 뒤 채운다.
    /// 그 밖의 목소리를 받겠다고 하면(`request`) 다음 `start` 가 회차를 끊고 넓혀 다시 시작한다(`shouldRestart`).
    private(set) var runningKeptVoiceIDs: Set<String>?
    /// `start` 마다 올리는 세대. **취소된 앞 회차가 뒤늦게 상태를 덮어쓰지 못하게** 한다 —
    /// 취소는 배치 경계에서만 확인되므로, 앞 회차가 마지막 배치를 끝내고 `.finished` 를
    /// 쓰면 새 회차가 받는 중인데도 받기 화면이 닫혔다.
    private var generation = 0

    /// 받을 순서의 단서 하나 — 목소리 × 테마(테마를 모르면 nil). 안드로이드 `PrefetchTarget` 짝.
    struct PrefetchTarget: Equatable {
        let voiceID: String
        let category: String?
    }

    /// 지금 고르려는 목소리(관문·편집기가 적는다 — `request(voiceID:category:)`). 마지막 하나만 남는다.
    private(set) var requestedTarget: PrefetchTarget?

    /// 저장된 켜진 알람이 쓰는 목소리 × 테마, 다음에 울릴 알람부터. 앱이 알람 저장소로 채워 넣는다(`AlarmTalkApp`) —
    /// 테스트·다른 화면에서 만든 인스턴스는 비어 있다(순서만 잃고 받는 대상은 같다).
    var savedTargets: () -> [PrefetchTarget] = { [] }

    init(api: AlarmTalkAPI = .shared) {
        self.api = api
    }

    /// 한 번의 `start`(재시도 회차를 다 합친 **한 작업**)의 준비 기록(`docs/spec/usage-events.md` §7.1·§7.3).
    ///
    /// ⚠ **이 작업이 소유자다** — 받기 화면·관문·클론 구동이 같은 다운로드를 지켜봐도 기록은 여기 한 곳에서만 남는다.
    /// 시작은 **받을 것이 있을 때만** 적는다(포그라운드 복귀마다 도는 '빠진 것 보충' 이 다 있으면 아무것도 적지 않는다).
    /// 다른 `start` 가 이 회차를 끊으면(대상이 넓어짐·취소) 완료도 실패도 적지 않는다 — 새 시도다.
    private final class PreparationReport {
        let attemptID = UsageEventContract.newAttemptID()
        let scope: UsageEventProps.Scope
        var language: String?
        let voiceProfileID: String?
        var startedAt: ContinuousClock.Instant?
        var cacheState: UsageEventProps.CacheState?
        var targetCount = 0
        var completedCount = 0
        var bytes = 0
        var errorCode: String?
        /// 이 회차를 시작한 계정. 기록기는 **지금 로그인한 계정**으로 적으므로, 회차 도중 다른 계정이 로그인했으면 적지 않는다 —
        /// 앞 계정의 준비가 뒤 계정의 기록으로 올라가면 안 된다(코덱스 #958, 안드로이드 `stillStartingAccount` 짝).
        let ownerUserID = KeychainStore.readSession()?.user.id

        private var stillOwner: Bool { ownerUserID != nil && KeychainStore.readSession()?.user.id == ownerUserID }

        /// 끝났을 때 이 묶음의 클립이 다 있었는가 — 묶음마다 따로 판정한다.
        var allCached = false

        init(scope: UsageEventProps.Scope, voiceProfileID: String?, language: String?) {
            self.scope = scope
            self.voiceProfileID = voiceProfileID
            self.language = language
        }


        func props(durationMs: Int? = nil, errorCode: String? = nil) -> UsageEventProps {
            UsageEventProps(
                scope: scope,
                language: language,
                cacheState: cacheState,
                targetCount: targetCount,
                completedCount: completedCount,
                bytes: bytes,
                durationMs: durationMs,
                errorCode: errorCode
            )
        }

        /// [contentLanguages] 는 받는 클립들의 언어 — 클론은 등록 때 고른 언어 한 벌이라 기기 언어와 다를 수 있다. 하나면 그것,
        /// 섞였으면 비운다(코덱스 #958, 안드로이드 `downloadAllPresetClips` 짝).
        func recordStartIfNeeded(target: Int, missing: Int, contentLanguages: Set<String>? = nil) {
            guard startedAt == nil, missing > 0, stillOwner else { return }
            if scope == .selectedVoice, let contentLanguages {
                language = contentLanguages.count == 1 ? contentLanguages.first : nil
            }
            startedAt = .now
            targetCount = target
            completedCount = target - missing
            cacheState = missing == target ? .cold : .partial
            UsageEventQueue.shared.record(
                .voicePreparationStarted,
                voiceProfileID: voiceProfileID,
                attemptID: attemptID,
                props: props()
            )
        }

        func recordEnd(succeeded: Bool) {
            guard let startedAt, stillOwner else { return }
            let elapsed = UsageEventContract.elapsedMs(since: startedAt)
            if succeeded {
                completedCount = targetCount
                UsageEventQueue.shared.record(
                    .voicePreparationReady,
                    voiceProfileID: voiceProfileID,
                    attemptID: attemptID,
                    props: props(durationMs: elapsed)
                )
            } else {
                UsageEventQueue.shared.record(
                    .voicePreparationFailed,
                    voiceProfileID: voiceProfileID,
                    attemptID: attemptID,
                    props: props(durationMs: elapsed, errorCode: errorCode ?? "incomplete")
                )
            }
        }
    }

    /// 한 회차의 준비 기록 — **받는 대상으로 나눈다**(코덱스 #958). 회차는 기본 목소리와 내 목소리(클론) 사전렌더를 함께 받지만,
    /// 둘을 한 기록으로 적으면 클론을 가진 계정의 기본 목소리 받기가 그 클론의 준비로 잡힌다. 기본 목소리 묶음은 `all_voices`,
    /// 클론 묶음은 `selected_voice`(클론이 하나면 그 id)다. 받을 것이 없는 묶음은 아무것도 적지 않는다.
    private final class PreparationReports {
        let system: PreparationReport
        let clone: PreparationReport

        init(ownedVoiceProfileIDs: Set<String>, language: String) {
            system = PreparationReport(scope: .allVoices, voiceProfileID: nil, language: language)
            clone = PreparationReport(
                scope: .selectedVoice,
                voiceProfileID: ownedVoiceProfileIDs.count == 1 ? ownedVoiceProfileIDs.first : nil,
                language: nil
            )
        }

        func report(for clip: StockClip) -> PreparationReport {
            isSystemVoiceId(clip.voiceProfileId) ? system : clone
        }

        var all: [PreparationReport] { [system, clone] }
    }

    /// 실패 사이 대기(초). 안드로이드 WorkManager 의 `BackoffPolicy.LINEAR, 30초` 와 같은 뜻이다.
    private static let retryDelaySeconds: UInt64 = 30
    /// 한 번의 호출에서 최대 시도 횟수.
    private static let maxAttempts = 3

    /// 이미 돌고 있으면 아무 일도 하지 않는다(중복 호출 안전).
    ///
    /// **여러 번 불러도 된다.** 이미 캐시된 클립은 건너뛰므로, 앱이 포그라운드로 돌아올
    /// 때마다 불러 **빠진 것만 보충**하는 용도로 쓴다. 안드로이드는 앱 시작마다
    /// `prefetchStockClips()` 로 같은 일을 한다.
    /// - Parameter ownedVoiceProfileIDs: **내가 등록한** 목소리 id 들. 그 목소리의 사전렌더
    ///   프리셋도 미리 받는다 — 등록은 서버 생성 + 다운로드가 끝나야 끝난 것이기 때문이다.
    /// 이미 도는 회차가 있을 때 새 `start` 가 그 회차를 끊고 다시 시작해야 하는가 — 대상이
    /// **넓어질 때만**이다(코덱스 #788 4차).
    ///
    /// 왜: 콜드 스타트·로그인에서는 내 목소리 목록이 아직 서버에서 오기 전이라 첫 `start` 는
    /// 기본 목소리만 대상으로 돈다. 목록이 도착해 `AlarmTalkApp` 이 내 클론 id 를 실어 다시
    /// 부를 때 "이미 돌고 있다" 로 무시하면, 그 클론의 사전렌더 클립은 **이 세션 내내** 안
    /// 받아진다(다음 `start` 는 포그라운드 복귀·언어 변경뿐이다). 반대로 좁은 대상(빈 집합)으로
    /// 온 호출이 넓은 회차를 끊으면 안 된다 — 같은 시점에 도는 계정 키 `.task` 가 그렇다.
    /// 안드로이드는 워커 안에서 `listVoiceProfiles` 로 대상을 스스로 정하므로 이 문제가 없다.
    static func shouldRestart(running: Set<String>, requested: Set<String>) -> Bool {
        !requested.isSubset(of: running)
    }

    /// 도는 회차가 받지 않기로 한 기본 목소리를 받겠다고 했는가 — 그러면 넓혀 다시 시작한다. 회차가 아직 대상을 정하기 전이면
    /// (nil) 끊지 않는다 — 그 회차가 대상을 정할 때 받겠다고 한 목록을 이미 읽는다.
    static func shouldRestartForVoice(runningKept: Set<String>?, requestedVoiceID: String?) -> Bool {
        guard let runningKept, let requestedVoiceID, isSystemVoiceId(requestedVoiceID) else { return false }
        return !runningKept.contains(requestedVoiceID)
    }

    // MARK: - 필요할 때 받는다 (2026-12-31 — `docs/spec/voice-and-message.md` 「필요할 때 받는다」)

    private static func wantedKey(userID: String) -> String { "stockClipWantedVoices_\(userID)" }

    /// 이 계정이 받겠다고 한 적이 있는 기본 목소리(받기 화면·편집기·관문·목소리 탭의 받기 버튼). 안드로이드
    /// `StockClipPrefetchPriority.wanted` 짝.
    static func wantedVoiceIDs(userID: String?, defaults: UserDefaults = .standard) -> Set<String> {
        guard let userID = userID?.nilIfBlank else { return [] }
        return Set(defaults.stringArray(forKey: wantedKey(userID: userID)) ?? [])
    }

    static func clearWantedVoices(userID: String, defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: wantedKey(userID: userID))
    }

    static func addWantedVoice(_ voiceID: String, userID: String?, defaults: UserDefaults = .standard) {
        guard let userID = userID?.nilIfBlank else { return }
        let next = wantedVoiceIDs(userID: userID, defaults: defaults).union([voiceID])
        defaults.set(next.sorted(), forKey: wantedKey(userID: userID))
    }

    /// **폰에 둘 기본 목소리** — 받겠다고 한 것 + 저장된 알람이 쓰는 것 + 이미 한 개라도 받아 둔 것(어느 언어든). 그 밖의 기본
    /// 목소리는 받지 않는다. 안드로이드 `StockClipPrefetchPriority.keptDefaultVoices` 짝.
    static func keptDefaultVoices(wanted: Set<String>, savedAlarmVoices: [String], cachedVoices: Set<String>) -> Set<String> {
        wanted.union(savedAlarmVoices).union(cachedVoices).filter { isSystemVoiceId($0) }
    }

    /// 이미 한 개라도 받아 둔 기본 목소리(어느 언어든 — 언어를 바꾸면 그 목소리만 새 언어로 다시 받는다). 메인 밖에서 센다.
    static func cachedDefaultVoicesOffMain(in manifest: StockClipListResponse) async -> Set<String> {
        let candidates = manifest.clips.filter {
            isSystemVoiceId($0.voiceProfileId) && freeBucketCategories.contains($0.bucketTheme ?? "")
        }
        let missing = Set(await missingClipsOffMain(candidates).map(\.messageId))
        return Set(candidates.filter { !missing.contains($0.messageId) }.map(\.voiceProfileId))
    }

    /// 이 회차가 받을 기본 목소리 — 지금 받겠다고 한 것까지 넣는다.
    private func keptVoices(in manifest: StockClipListResponse, userID: String) async -> Set<String> {
        var wanted = Self.wantedVoiceIDs(userID: userID)
        if let requested = requestedTarget?.voiceID { wanted.insert(requested) }
        return Self.keptDefaultVoices(
            wanted: wanted,
            savedAlarmVoices: savedTargets().map(\.voiceID),
            cachedVoices: await Self.cachedDefaultVoicesOffMain(in: manifest)
        )
    }

    /// - Parameter manifestDepartedAfter: **'신호 뒤'** — 서버가 바뀐 것을 아는 자리(클론 생성 완료 뒤,
    ///   준비 화면이 서버에서 새로 본 부족분)가 넘긴다. 이 시각 **뒤에 출발한** 매니페스트만 쓴다 —
    ///   신선도 창 안이라도 그보다 먼저 출발한 공개본은 새 클립을 모른다. nil 이면 창을 그대로 쓴다.
    ///   ⚠ 이미 도는 회차를 끊지는 않는다(대상이 넓어질 때만 끊는다 — `shouldRestart`). 그 회차가
    ///   옛 목록으로 끝나면 부른 쪽이 다시 `start` 한다(준비 화면·클론 구동 모두 되부른다).
    func start(
        session: AuthSession?,
        language: String = AppLanguage.current,
        ownedVoiceProfileIDs: Set<String> = [],
        manifestDepartedAfter: Date? = nil
    ) {
        guard let session else { return }
        var owned = ownedVoiceProfileIDs
        var departedAfter = manifestDepartedAfter
        if task != nil {
            guard Self.shouldRestart(running: runningOwnedVoiceProfileIDs, requested: owned)
                || Self.shouldRestartForVoice(runningKept: runningKeptVoiceIDs, requestedVoiceID: requestedTarget?.voiceID)
            else { return }
            // 좁아지는 쪽으로는 끊지 않으니, 다시 시작하는 회차는 두 대상의 합이다.
            owned.formUnion(runningOwnedVoiceProfileIDs)
            // '신호 뒤' 도 더 엄한 쪽을 이어 간다 — 창만 쓰는 넓히기가 신호 뒤 회차를 끊고 옛 목록으로
            // 다시 받으면 새 클립을 놓친다.
            departedAfter = [departedAfter, runningManifestDepartedAfter].compactMap { $0 }.max()
            cancel()
        }
        runningOwnedVoiceProfileIDs = owned
        runningManifestDepartedAfter = departedAfter
        generation += 1
        let gen = generation
        // 잡아 둔 세션은 재시도 회차가 그대로 쓴다 — 요청의 bearer 와 매니페스트 임자(user id)
        // 로만 쓰인다. ⚠ 공개 판정에 이 토큰을 대조하지 않는다(`StockClipManifestStore.save`
        // 주석): 롤링 갱신으로 키체인 토큰이 바뀌면 회차마다 `.superseded` 가 반복돼 아무도
        // 매니페스트를 공개하지 못했다. 계정 경계는 파일 임자 + `clear` 의 표 무효화가 지킨다.
        let report = PreparationReports(ownedVoiceProfileIDs: owned, language: language)
        task = Task { [weak self] in
            // ⚠ **재시도가 없으면 한 번의 일시 실패가 영구가 된다.** 안드로이드는 WorkManager
            // 가 30초 백오프로 다시 돌리는데, iOS 에는 그 장치가 없어 콜드 스타트에서 한 번
            // 실패하면 그 실행 내내 테마 클립이 비어 있었다.
            // 재시도하는 것은 `.failed`(네트워크·디스크 실패·다 못 받음)뿐이다 — 공개 경합에서
            // 물러난 회차(`.superseded`)는 실패가 아니라 여기로 오지 않는다(`run` 주석).
            for attempt in 0..<Self.maxAttempts {
                if Task.isCancelled { break }
                await self?.run(
                    session: session,
                    language: language,
                    ownedVoiceProfileIDs: owned,
                    manifestDepartedAfter: departedAfter,
                    gen: gen,
                    report: report
                )
                guard await self?.state == .failed else { break }
                if attempt < Self.maxAttempts - 1 {
                    try? await Task.sleep(nanoseconds: Self.retryDelaySeconds * 1_000_000_000)
                }
            }
            // 끊기지 않고 끝난 작업만 결과를 적는다 — 끊긴 회차는 다음 `start` 가 새 시도로 잇는다.
            if self?.generation == gen, !Task.isCancelled {
                for part in report.all { part.recordEnd(succeeded: part.allCached) }
            }
            if self?.generation == gen {
                self?.task = nil
                self?.runningOwnedVoiceProfileIDs = []
                self?.runningManifestDepartedAfter = nil
                self?.runningKeptVoiceIDs = nil
            }
        }
    }

    /// 한 회차가 받는 클립 — 기본 목소리(기기 언어 × 무료 테마) + 내가 등록한 목소리의 사전렌더 전부. 포그라운드 회차(`run`)와
    /// 백그라운드 넘기기(`handOffToBackground`)가 **같은 대상**을 본다 — 둘이 따로 세면 한쪽만 받는 클립이 생긴다.
    /// - Parameter keptVoiceIDs: 폰에 둘 기본 목소리(`keptDefaultVoices`). 그 밖의 기본 목소리는 받지 않는다.
    static func targetClips(
        in manifest: StockClipListResponse,
        language: String,
        ownedVoiceProfileIDs: Set<String>,
        keptVoiceIDs: Set<String>
    ) -> [StockClip] {
        manifest.clips.filter { clip in
            if isSystemVoiceId(clip.voiceProfileId) {
                return keptVoiceIDs.contains(clip.voiceProfileId) && isDefaultVoiceTarget(clip, language: language)
            }
            // 내가 등록한 클론 — **카테고리·언어를 거르지 않는다.**
            // 클론 사전렌더는 '등록 때 고른 언어' 단일 세트라 기기 언어로 거르면
            // 일본어로 만든 목소리가 한국어 기기에서 한 개도 안 받아진다
            // (안드로이드 `downloadAllPresetClips` 도 거르지 않는다).
            return ownedVoiceProfileIDs.contains(clip.voiceProfileId)
        }
    }

    // MARK: - 앱을 닫아도 받는다 (background URLSession — `docs/spec/voice-and-message.md` 「앱을 닫아도 받는다」)

    /// 앱이 **백그라운드로 갈 때** 부른다(`AlarmTalkApp` 의 `scenePhase == .background`). 아직 빠진 클립을 받을 순서
    /// (`prioritized`) 그대로 OS 백그라운드 다운로드에 넘긴다 — 앱이 멈추거나 시스템이 앱을 내려도 iOS 가 이어 받는다.
    /// 안드로이드는 처음부터 WorkManager 워커라 이 일이 없다.
    ///
    /// - 목록은 **디스크에 공개된 매니페스트**다 — 백그라운드로 가는 몇 초 안에 매니페스트를 새로 받지 않는다. 없으면 넘길 것도
    ///   없다(다음 포그라운드 회차가 받는다).
    /// - 넘길 것이 있으면 **포그라운드 회차를 끊는다** — 같은 클립을 두 곳이 받지 않는다. 끊긴 회차는 결과를 적지 않는다
    ///   (`start` 의 규칙 그대로 — 다음 포그라운드 회차가 캐시를 다시 세는 새 시도다).
    /// - 대상은 포그라운드와 같다(`targetClips`) — 무료 계정이면 내 목소리 id 가 비어 클론 클립을 넘기지 않는다.
    /// - Returns: 넘긴 클립 수.
    @discardableResult
    func handOffToBackground(
        session: AuthSession?,
        language: String = AppLanguage.current,
        ownedVoiceProfileIDs: Set<String> = [],
        currentUserID: @escaping () -> String? = { KeychainStore.readSession()?.user.id },
        downloader: BackgroundClipDownloader = .shared
    ) async -> Int {
        guard let session else { return 0 }
        // 그 사이 앱이 다시 앞으로 와 거두기(`cancelAll`)가 돌았으면 넘기지 않는다 — 시작할 때의 번호를 잡아 둔다.
        let epoch = downloader.handOffEpoch
        let owner = session.user.id
        let owned = ownedVoiceProfileIDs.union(runningOwnedVoiceProfileIDs)
        let manifest = await Task.detached(priority: .utility) {
            StockClipManifestStore.load(ownerUserID: owner)
        }.value
        guard let manifest, currentUserID() == owner else { return 0 }
        let kept = await keptVoices(in: manifest, userID: owner)
        guard currentUserID() == owner else { return 0 }
        let clips = Self.targetClips(in: manifest, language: language, ownedVoiceProfileIDs: owned, keptVoiceIDs: kept)
        let missing = await Self.missingClipsOffMain(clips)
        guard !missing.isEmpty, currentUserID() == owner else { return 0 }
        let ordered = Self.prioritized(missing, saved: savedTargets(), requested: requestedTarget)
        guard downloader.handOffEpoch == epoch else { return 0 }
        if task != nil { cancel() }
        return await downloader.enqueue(ordered, session: session, epoch: epoch)
    }

    /// 기본 목소리 선다운로드 대상인가 — 기기 언어 하나 × 무료 테마.
    static func isDefaultVoiceTarget(_ clip: StockClip, language: String) -> Bool {
        isSystemVoiceId(clip.voiceProfileId)
            && (clip.language ?? "ko") == language
            // 테마로 본다 — `cheer_v2` 카테고리는 테마 `cheer` 다(스펙 voice-and-message §5-4). 안드로이드 `isDefaultVoiceTarget` 미러.
            && freeBucketCategories.contains(clip.bucketTheme ?? "")
    }

    /// 폰에 둘 기본 목소리 클립을 **몇 개 중 몇 개 받았는가**. 목소리를 모를 때의 알람 설정 관문과 교체 차단 화면이 본다.
    ///
    /// 기준은 서버 매니페스트에 **실제로 있는** 클립이다(기대 개수표가 아니다) — 서버가 아직
    /// 못 만든 클립까지 세면 받을 수 없는 몫 때문에 관문이 영영 안 열린다.
    /// 매니페스트를 한 번도 못 받았으면 nil(= 모른다).
    ///
    /// 셀 때마다 캐시 디렉터리를 **한 번** 읽는다(`missingClips`). 그래서 한 번의 판정에서 두 번 부르지 않는다 —
    /// 관문은 [defaultVoiceGate] 로 한 번 세고 그 값을 다시 쓴다.
    static func defaultVoiceProgress(
        language: String = AppLanguage.current,
        manifest: StockClipListResponse? = StockClipManifestStore.load()
    ) -> (done: Int, total: Int)? {
        guard let manifest else { return nil }
        let targets = manifest.clips.filter { isDefaultVoiceTarget($0, language: language) }
        let missing = Set(missingClips(targets).map(\.messageId))
        // 폰에 둘 목소리만 센다(필요할 때 받는다 — 받지 않기로 한 목소리 몫으로 100% 에 못 닿으면 안 된다): 받겠다고 한 것 +
        // 이미 한 개라도 받은 것. 아무것도 없으면 (0, 0) — 줄 것이 없으니 막지 않는다. 안드로이드 `defaultVoiceProgress` 짝.
        let wanted = wantedVoiceIDs(userID: KeychainStore.readSession()?.user.id)
        let started = Set(targets.filter { !missing.contains($0.messageId) }.map(\.voiceProfileId))
        let kept = targets.filter { wanted.contains($0.voiceProfileId) || started.contains($0.voiceProfileId) }
        return (kept.filter { !missing.contains($0.messageId) }.count, kept.count)
    }

    /// 기본 목소리를 다 받아 **알람을 설정해도 되는가**(2026-09-17 지시: 다 받기 전에는 알람
    /// 설정 화면 자체를 막는다). 매니페스트가 비어 있으면(서버가 줄 것이 없다) 막지 않는다.
    /// **이미 센 진행률**로 답한다 — 세는 일은 [defaultVoiceGate] 가 한 번 한다. 모르면(nil) 막는다.
    static func defaultVoicesReady(_ progress: (done: Int, total: Int)?) -> Bool {
        guard let progress else { return false }
        return progress.done >= progress.total
    }

    /// 알람 설정 관문 **한 번**의 답 — 진행률을 한 번 세고(캐시 디렉터리 한 번), 그 값으로 열지(`ready`)와 막혔을 때
    /// 알럿이 말할 퍼센트(`progress`)를 함께 낸다. 막혀도 다시 세지 않는다.
    ///
    /// ⚠ **관문에서 `defaultVoicesReady()` 와 `defaultVoiceProgress()` 를 따로 부르지 말 것** — 메인 액터에서 디렉터리를
    /// 두 번 읽는다(스펙 voice-and-message 「알람마다 필요한 목소리만 본다」 — 세는 값은 싸야 한다).
    /// 안드로이드도 탭 하나에 한 번 센다(`ui/app/DefaultVoiceGate.kt`).
    static func defaultVoiceGate(
        language: String = AppLanguage.current,
        manifest: StockClipListResponse? = StockClipManifestStore.load()
    ) -> (ready: Bool, progress: (done: Int, total: Int)?) {
        let progress = defaultVoiceProgress(language: language, manifest: manifest)
        return (defaultVoicesReady(progress), progress)
    }

    // MARK: - 알람마다 필요한 목소리만 본다 (v1.3 W05 — `docs/spec/voice-and-message.md`)

    /// 기본 목소리 **하나**를 몇 개 중 몇 개 받았는가. 매니페스트에 그 목소리가 없으면 (0, 0) — 받을 것이 없다(막지 않는다).
    /// 매니페스트를 한 번도 못 받았으면 nil. 캐시 디렉터리를 한 번 읽는다. 안드로이드
    /// `StockClipPrefetchWorker.defaultVoiceProgress(context, userId, voiceId)` 짝.
    static func voiceProgress(
        voiceID: String,
        language: String = AppLanguage.current,
        manifest: StockClipListResponse? = StockClipManifestStore.load()
    ) -> (done: Int, total: Int)? {
        guard let manifest else { return nil }
        let targets = manifest.clips.filter {
            $0.voiceProfileId == voiceID && isDefaultVoiceTarget($0, language: language)
        }
        let missing = missingClips(targets).count
        return (targets.count - missing, targets.count)
    }

    /// 기본 목소리마다 (받은 수, 전체) — 목소리 탭 행의 받기 버튼·퍼센트가 본다. 메인 밖에서 센다(캐시 디렉터리 한 번).
    /// 매니페스트를 한 번도 못 받았으면 nil. 안드로이드 `StockClipPrefetchWorker.defaultVoiceProgressByVoice` 짝.
    static func defaultVoiceProgressByVoiceOffMain(
        language: String = AppLanguage.current
    ) async -> [String: (done: Int, total: Int)]? {
        let owner = KeychainStore.readSession()?.user.id
        let manifest = await Task.detached(priority: .utility) {
            StockClipManifestStore.load(ownerUserID: owner)
        }.value
        guard let manifest else { return nil }
        let targets = manifest.clips.filter { isDefaultVoiceTarget($0, language: language) }
        let missing = Set(await missingClipsOffMain(targets).map(\.messageId))
        var result: [String: (done: Int, total: Int)] = [:]
        for clip in targets {
            let current = result[clip.voiceProfileId] ?? (0, 0)
            result[clip.voiceProfileId] = (current.done + (missing.contains(clip.messageId) ? 0 : 1), current.total + 1)
        }
        return result
    }

    /// 알람 설정 관문 **한 번**의 답 — 그 알람이 쓸 목소리만 센다. 기본 목소리가 아니면(내 목소리) 이 관문은 볼 것이 없다
    /// (편집기의 `needsClipPreparation` 이 본다). 목소리를 모르면(nil) 예전처럼 기본 목소리 전부를 본다.
    static func voiceGate(
        voiceID: String?,
        language: String = AppLanguage.current,
        manifest: StockClipListResponse? = StockClipManifestStore.load()
    ) -> (ready: Bool, progress: (done: Int, total: Int)?) {
        guard let voiceID else { return defaultVoiceGate(language: language, manifest: manifest) }
        guard isSystemVoiceId(voiceID) else { return (true, nil) }
        let progress = voiceProgress(voiceID: voiceID, language: language, manifest: manifest)
        return (defaultVoicesReady(progress), progress)
    }

    /// 받기 화면이 **기다릴 목소리** — 첫 알람의 편집기가 처음 고를 기본 목소리 하나다(2026-12-14).
    ///
    /// 예전에는 기본 목소리 넷(268클립·45MB)을 다 받아야 화면이 닫혀 1분 반~4분을 기다렸다. 알람 설정 관문은 이미 그 알람이
    /// 쓸 목소리만 보므로([voiceGate]), 받기 화면도 같은 하나만 기다리고 나머지는 프리페처가 뒤에서 계속 받는다
    /// (`docs/spec/voice-and-message.md` 「세는 법과 받기 화면」). `gateVoiceID` 는 관문이 볼 목소리 — 기본 목소리가 아니면
    /// (내 목소리) 첫 기본 목소리로 간다. 목록이 비었으면 nil(= 예전처럼 전부를 본다). 안드로이드 `voiceSetupTargetVoiceId` 짝.
    static func setupVoiceID(gateVoiceID: String?, systemVoiceIDs: [String]) -> String? {
        if let gateVoiceID, systemVoiceIDs.contains(gateVoiceID) { return gateVoiceID }
        return systemVoiceIDs.first
    }

    /// 그 목소리를 다 받아 받기 화면을 닫아도 되는가. 모르거나(nil) 받을 것이 없으면(전체 0) 닫지 않는다 — 그때는 회차가
    /// 끝나는 것(`.finished`)이 닫는다. 안드로이드 `voiceSetupTargetReady` 짝.
    static func setupVoiceReady(_ progress: (done: Int, total: Int)?) -> Bool {
        guard let progress, progress.total > 0 else { return false }
        return progress.done >= progress.total
    }

    /// 편집기에서 고르려는 기본 목소리를 **폰에 아직 다 받지 못했는가**. 모르면(매니페스트 없음) false — 모르는 것으로
    /// 막지 않는다. 안드로이드 `systemVoiceStillDownloading` 짝.
    static func isStillDownloading(
        voiceID: String,
        language: String = AppLanguage.current,
        manifest: StockClipListResponse? = StockClipManifestStore.load()
    ) -> Bool {
        guard isSystemVoiceId(voiceID) else { return false }
        return isStillDownloading(
            voiceID: voiceID,
            progress: voiceProgress(voiceID: voiceID, language: language, manifest: manifest).map { [voiceID: $0] }
        )
    }

    /// 같은 판정을 **이미 센 진행률**로 한다 — 편집기 목소리 목록이 목소리마다 디스크를 다시 읽지 않게
    /// (`defaultVoiceProgressByVoiceOffMain` 으로 한 번 센 값). 모르면(nil·목록에 없음) false.
    static func isStillDownloading(voiceID: String, progress: [String: (done: Int, total: Int)]?) -> Bool {
        guard isSystemVoiceId(voiceID), let counted = progress?[voiceID] else { return false }
        return counted.done < counted.total
    }

    /// 그 목소리를 **먼저** 받게 적는다. 도는 회차는 배치마다 순서를 다시 읽으므로 곧바로 따른다. 돌고 있지 않으면 부른 쪽이
    /// `start` 한다.
    func request(voiceID: String, category: String? = nil) {
        requestedTarget = PrefetchTarget(voiceID: voiceID, category: category)
        // 한 번 고른 기본 목소리는 폰에 둔다 — 마지막 하나만 남는 순서 칸과 달리 쌓인다(「필요할 때 받는다」).
        if isSystemVoiceId(voiceID) {
            Self.addWantedVoice(voiceID, userID: KeychainStore.readSession()?.user.id)
        }
    }

    /// 몇 번째 칸인가(작을수록 먼저). 안드로이드 `StockClipPrefetchPriority.rank` 와 같은 칸이다:
    /// 저장된 알람의 목소리 × 테마(다음 알람부터) → 고른 목소리 × 테마 → 고른 목소리의 나머지 → 저장된 알람 목소리의 나머지 → 그 밖.
    static func rank(_ clip: StockClip, saved: [PrefetchTarget], requested: PrefetchTarget?) -> Int {
        if let exact = saved.firstIndex(where: { $0.voiceID == clip.voiceProfileId && $0.category == clip.category }) {
            return exact
        }
        let base = saved.count
        if let requested, requested.voiceID == clip.voiceProfileId {
            return (requested.category != nil && requested.category == clip.category) ? base : base + 1
        }
        if let savedVoice = saved.firstIndex(where: { $0.voiceID == clip.voiceProfileId }) {
            return base + 2 + savedVoice
        }
        return base + 2 + saved.count
    }

    /// 받을 순서로 다시 세운다 — 같은 칸 안에서는 들어온 순서(매니페스트 순서)를 지킨다.
    static func prioritized(_ clips: [StockClip], saved: [PrefetchTarget], requested: PrefetchTarget?) -> [StockClip] {
        clips.enumerated()
            .sorted { lhs, rhs in
                let l = rank(lhs.element, saved: saved, requested: requested)
                let r = rank(rhs.element, saved: saved, requested: requested)
                return l == r ? lhs.offset < rhs.offset : l < r
            }
            .map(\.element)
    }

    /// 저장된 알람에서 받을 순서의 단서를 뽑는다 — 이 계정의 켜진 알람, 다음에 울릴 것부터. 주인이 없는 옛 행은 통과시킨다
    /// (안드로이드 `StockClipLanguageRebinder.ownedBy` 와 같은 규약).
    static func savedTargets(from alarms: [LocalAlarmRecord], userID: String?) -> [PrefetchTarget] {
        var seen: [PrefetchTarget] = []
        for alarm in alarms
            .filter({ $0.enabled && ($0.ownerUserId.nilIfBlank == nil || $0.ownerUserId == userID) })
            .sorted(by: { $0.fireAtMillis < $1.fireAtMillis }) {
            guard let voiceID = alarm.voiceProfileId.nilIfBlank else { continue }
            let target = PrefetchTarget(voiceID: voiceID, category: alarm.bucketId.nilIfBlank)
            if !seen.contains(target) { seen.append(target) }
        }
        return seen
    }

    var isRunning: Bool {
        if case .running = state { return true }
        return false
    }

    func cancel() {
        task?.cancel()
        task = nil
        runningOwnedVoiceProfileIDs = []
        runningManifestDepartedAfter = nil
        runningKeptVoiceIDs = nil
        generation += 1
    }

    /// 취소 신호를 보낸 뒤 현재 회차의 하위 작업까지 끝났는지 확인한다.
    /// 테스트의 공유 저장소 정리는 이 반환 뒤에 한다. `cancel()` 만으로는 이미 시작한
    /// 오디오 파일 처리까지 즉시 끝나지 않아 다음 테스트의 캐시·요청 기록과 겹칠 수 있다.
    func cancelAndWait() async {
        let currentTask = task
        cancel()
        await currentTask?.value
    }

    /// 이 회차가 아직 현재 회차일 때만 상태를 쓴다.
    private func setState(_ new: State, gen: Int) {
        guard gen == generation, !Task.isCancelled else { return }
        state = new
    }

    /// 받을 목록 중 **아직 캐시에 없는(또는 낡은) 것**.
    ///
    /// ⚠ **클립마다 캐시를 따로 묻지 말 것**(2026-09-21). `cachedURL`·`isStale` 은 부를
    /// 때마다 캐시 디렉터리를 통째로 훑어서, 클립 76개면 한 번 세는 데 전량 스캔이
    /// **152회** 돌았다. 그걸 부르는 자리가 전부 **메인 액터**다 — 2초 폴링
    /// (`Views/Auth/StockReplacementView`), 1.5초 폴링(`ClonePrerenderDrive`), 목소리 목록
    /// 본문(`Views/Voices/VoiceProfileManagementPanel`), 그리고 아래 `run` 이 배치마다 하는
    /// 진행률 갱신까지. 한 번에 물어 한 번만 훑는다(`AudioCacheStore.missingOrStaleCacheKeys`).
    ///
    /// ⚠ **`internal`인 이유는 회귀 테스트다**(`AlarmTalkTests/StockClipProgressScanTests`) —
    /// 스캔 횟수를 세어 이 회귀가 다시 들어오는 것을 막는다. 앱에서는 이 파일 안에서만 쓴다.
    static func missingClips(_ clips: [StockClip]) -> [StockClip] {
        guard !clips.isEmpty else { return [] }
        let missingKeys = AudioCacheStore.shared.missingOrStaleCacheKeys(
            clips.map { clip -> (cacheKey: String, remoteAudioUri: String?) in
                (
                    cacheKey: AudioCacheStore.stockCacheKey(messageId: clip.messageId),
                    remoteAudioUri: clip.audioUrl
                )
            }
        )
        guard !missingKeys.isEmpty else { return [] }
        return clips.filter {
            missingKeys.contains(AudioCacheStore.stockCacheKey(messageId: $0.messageId))
        }
    }

    static func missingClipsOffMain(
        _ clips: [StockClip],
        audioCache: AudioCacheStore = .shared
    ) async -> [StockClip] {
        let requests = clips.map {
            (cacheKey: AudioCacheStore.stockCacheKey(messageId: $0.messageId), remoteAudioUri: $0.audioUrl)
        }
        let missing = await Task.detached(priority: .utility) {
            audioCache.missingOrStaleCacheKeys(requests)
        }.value
        return clips.filter { missing.contains(AudioCacheStore.stockCacheKey(messageId: $0.messageId)) }
    }

    /// 받은 클립이 몇 개 중 몇 개인가 — 메인 액터 밖에서 센다.
    ///
    /// `voiceProfileID` 를 주면 내가 등록한 **클론 한 개**를 센다(등록 직후 진행률 —
    /// `ClonePrerenderDrive`). 대상은 `run` 이 실제로 받는 것과 **같다** — 그 목소리의
    /// 매니페스트 클립 전부다(카테고리·언어로 거르지 않는다). 다르게 세면 진행률이 100% 에
    /// 닿지 않는다. 매니페스트에 그 목소리가 아직 없으면 nil(= 서버가 만드는 중이라 셀 것이 없다).
    ///
    /// - Parameter manifestDepartedAfter: **'신호 뒤'** — 주면 그 시각 뒤에 출발해 공개된 매니페스트로만
    ///   센다(`StockClipManifestStore.publishedManifest`). 아직 없으면 nil(= 모른다)이다. 디스크의
    ///   공개본은 신호 전에 출발한 부분 목록일 수 있어, 그걸로 세면 그 부분만 받고 '다 받았다' 가 된다
    ///   (코덱스 #827 — `ClonePrerenderDrive`).
    static func progressOffMain(
        voiceProfileID: String? = nil,
        language: String = AppLanguage.current,
        manifestDepartedAfter: Date? = nil
    ) async -> (done: Int, total: Int)? {
        let owner = KeychainStore.readSession()?.user.id
        let manifest: StockClipListResponse?
        if let manifestDepartedAfter {
            // 공개본은 메모리에 있다 — 디스크를 읽지 않는다.
            manifest = owner.flatMap {
                StockClipManifestStore.publishedManifest(ownerUserID: $0, departedAfter: manifestDepartedAfter)
            }
        } else {
            manifest = await Task.detached(priority: .utility) {
                StockClipManifestStore.load(ownerUserID: owner)
            }.value
        }
        guard let manifest, !Task.isCancelled,
              KeychainStore.readSession()?.user.id == owner else { return nil }
        let targets = manifest.clips.filter {
            if let voiceProfileID { return $0.voiceProfileId == voiceProfileID }
            return isDefaultVoiceTarget($0, language: language)
        }
        if voiceProfileID != nil, targets.isEmpty { return nil }
        let missing = await missingClipsOffMain(targets)
        guard !Task.isCancelled, KeychainStore.readSession()?.user.id == owner else { return nil }
        return (targets.count - missing.count, targets.count)
    }

    /// 한 회차 안에서 빠진 클립을 다시 받는 횟수. 동시에 같은 파일을 쓰다 실패한 것처럼
    /// 곧바로 다시 받으면 되는 실패를 30초 대기로 미루지 않는다.
    private static let passesPerRun = 3

    private func run(
        session: AuthSession,
        language: String,
        ownedVoiceProfileIDs: Set<String> = [],
        manifestDepartedAfter: Date? = nil,
        gen: Int,
        report: PreparationReports
    ) async {
        setState(.running(done: 0, total: 0), gen: gen)
        let token = session.token
        do {
            guard let manifest = try await manifestForRun(
                session: session,
                departedAfter: manifestDepartedAfter,
                gen: gen
            ) else { return }
            let kept = await keptVoices(in: manifest, userID: session.user.id)
            if gen == generation, !Task.isCancelled { runningKeptVoiceIDs = kept }
            let clips = Self.targetClips(
                in: manifest,
                language: language,
                ownedVoiceProfileIDs: ownedVoiceProfileIDs,
                keptVoiceIDs: kept
            )
            guard !clips.isEmpty else { setState(.finished, gen: gen); return }

            var missing = await Self.missingClipsOffMain(clips)
            setState(.running(done: clips.count - missing.count, total: clips.count), gen: gen)
            if gen == generation, !Task.isCancelled {
                for (part, partClips) in [(report.system, clips.filter { isSystemVoiceId($0.voiceProfileId) }),
                                          (report.clone, clips.filter { !isSystemVoiceId($0.voiceProfileId) })] {
                    let partMissing = missing.filter { report.report(for: $0) === part }.count
                    part.recordStartIfNeeded(
                        target: partClips.count,
                        missing: partMissing,
                        contentLanguages: Set(partClips.map { $0.language ?? "ko" })
                    )
                }
            }

            // ⚠ **'하나라도 받았으면 끝' 으로 판정하지 말 것**(2026-09-17 실기기). 예전에는
            // `done == 0 ? .failed : .finished` 라, 일부가 실패해도 받기 화면이 닫히고 메인으로
            // 넘어갔다 — 다 받지 못한 테마는 오프라인에서 소리가 비고 회전 순서도 어긋난다.
            // 끝났다고 말하는 기준은 **캐시를 다시 셌을 때 빠진 것이 0개** 하나다.
            let saved = savedTargets()
            for _ in 0..<Self.passesPerRun where !missing.isEmpty {
                var remaining = missing
                while !remaining.isEmpty {
                    // ⚠ **배치마다 다시 줄 세운다** — 받는 도중 편집기가 다른 목소리를 고르면(`request`) 다음 배치부터 그
                    //   목소리가 먼저다. 앞서 고른 것의 남은 몫이 새 선택을 앞지르지 않는다.
                    remaining = Self.prioritized(remaining, saved: saved, requested: requestedTarget)
                    let batch = Array(remaining.prefix(Self.parallelism))
                    remaining.removeFirst(batch.count)
                    if Task.isCancelled || gen != generation { return }
                    // 자식은 받은 파일의 바이트(실패면 0과 오류 코드)를 돌려준다 — 준비 기록의 실제 바이트다.
                    let results = await withTaskGroup(of: (bytes: Int, error: String?, system: Bool).self) { group in
                        for clip in batch {
                            group.addTask { [api] in
                                do {
                                    let response = try await api.getTTSMessageAudio(
                                        id: clip.messageId,
                                        token: token
                                    )
                                    try Task.checkCancellation()
                                    let cached = try await AudioCacheStore.cacheStockClipOffMain(
                                        audio: response,
                                        messageId: clip.messageId,
                                        cacheKey: AudioCacheStore.stockCacheKey(messageId: clip.messageId)
                                    )
                                    let size = (try? cached.url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
                                    return (size, nil, isSystemVoiceId(clip.voiceProfileId))
                                } catch {
                                    // 한 클립이 실패해도 나머지는 계속 받는다. 성공 여부는 아래에서
                                    // **캐시를 다시 세어** 판정한다 — 옛 별칭 실패(`legacyAliasFailed`)
                                    // 처럼 정본은 저장된 경우도 그렇게 해야 정확하다.
                                    return (0, UsageEventContract.errorCode(for: error), isSystemVoiceId(clip.voiceProfileId))
                                }
                            }
                        }
                        var collected: [(bytes: Int, error: String?, system: Bool)] = []
                        for await result in group { collected.append(result) }
                        return collected
                    }
                    for result in results {
                        let part = result.system ? report.system : report.clone
                        part.bytes += result.bytes
                        if let error = result.error, part.errorCode == nil { part.errorCode = error }
                    }
                    setState(
                        .running(done: clips.count - (await Self.missingClipsOffMain(clips)).count, total: clips.count),
                        gen: gen
                    )
                }
                missing = await Self.missingClipsOffMain(clips)
            }
            for part in report.all {
                let partClips = clips.filter { report.report(for: $0) === part }
                let partMissing = missing.filter { report.report(for: $0) === part }.count
                part.completedCount = partClips.count - partMissing
                part.allCached = partMissing == 0
            }
            setState(missing.isEmpty ? .finished : .failed, gen: gen)
        } catch {
            for part in report.all where part.errorCode == nil {
                part.errorCode = UsageEventContract.errorCode(for: error)
            }
            setState(.failed, gen: gen)
        }
    }

    /// 이 회차가 받을 목록. nil 이면 회차를 여기서 끝낸다(필요한 상태는 여기서 적었다).
    ///
    /// **신선도 창 안에 공개된 매니페스트가 있으면 다시 받지 않는다**(`manifestFreshnessWindow`).
    /// 받는 목록과 진행률(`defaultVoiceProgress` 도 디스크의 공개본을 읽는다)이 같은 권위를 본다 —
    /// 공개 경합에서 물러났을 때 이긴 쪽을 이어 받는 것과 같은 자리다. 창은 표·세대 가드를 건너뛰지
    /// 않는다: 공개된(표를 통과한) 응답만 세고, 로그아웃·더 새 표의 쓰기 실패 뒤에는 닫힌다.
    private func manifestForRun(
        session: AuthSession,
        departedAfter: Date?,
        gen: Int
    ) async throws -> StockClipListResponse? {
        if let fresh = StockClipManifestStore.recentlyPublished(
            ownerUserID: session.user.id,
            within: Self.manifestFreshnessWindow,
            departedAfter: departedAfter
        ) {
            return fresh
        }
        let ticket = StockClipManifestStore.beginFetch(session: session)
        let fetched = try await api.getStockClipManifest(token: session.token)
        // 알람 관문(`defaultVoiceProgress`)이 오프라인 콜드스타트에서도 같은 목록을 보게 남긴다.
        guard !Task.isCancelled, gen == generation else { return nil }
        // 이 회차가 실제로 받을 목록. 공개에 이겼으면 방금 받은 것, 졌으면 **디스크의 권위**다.
        // ⚠ **`.published` 가 아니면 전부 실패로 뭉치지 말 것**(2026-09-22 정정).
        // 세 결과의 뜻이 다르다 — 안드로이드 `StockClipPrefetchWorker` 의 `when` 과 같은
        // 세 갈래로 가른다.
        switch StockClipManifestStore.save(fetched, ticket: ticket) {
        case .published:
            return fetched
        case .superseded:
            // **더 새 매니페스트가 이미 공개됐다 — 정상 경합이지 실패가 아니다.**
            // 실제로 늘 일어나는 순서다: 로그인·콜드스타트에서 `AlarmTalkApp` 의
            // `.task(id: auth.session?.user.id)` 가 부르는 `start`(표 N)와
            // `.task(id: stockClipLanguageKey)` → `loadStockClips(force: true)`(표 N+1)가
            // 같은 엔드포인트를 거의 동시에 부르고, 등록 흐름에서는 `ClonePrerenderDrive` 가
            // 다운로드 구간에 들어가는 순간 완료 푸시의 `loadStockClips(force: true)` 가
            // 겹친다. 뒤 표가 먼저 공개되면 앞 표는 여기로 온다.
            // 예전에는 이걸 `.failed` 로 뭉쳐서 바깥 루프가 30초를 자고 재시도했고, 그동안
            // `VoiceSetupView` 는 「목소리를 받지 못했어요」+'다시 시도' 를 띄웠으며,
            // 등록 진행률은 50% 에 30초 멈췄다(드라이브는 1.5초마다 `start` 를 부르지만
            // `guard task == nil` 이라 자는 회차를 못 깨운다). 안드로이드 원본은
            // SUPERSEDED 를 「물러난다 = 성공」으로 끝낸다.
            // 물러나되 **받는 일은 이어 간다** — 안드로이드는 이긴 쪽이 워커를 다시 걸지만
            // iOS 의 `loadStockClips` 는 공개만 하고 받지 않으므로, 여기서 이긴 매니페스트
            // (디스크)를 다시 읽어 그 목록으로 받는다. 받는 목록과 진행률(`defaultVoiceProgress`
            // 도 디스크를 읽는다)이 같은 권위를 보게 된다.
            // 디스크에 아무것도 없으면(로그아웃으로 `clear` 됐거나 이긴 쪽의 쓰기가 실패해
            // 아무도 공개하지 못했다) 받을 근거가 없으니 물러난다 — 실패가 아니므로
            // 30초 재시도 루프를 돌리지 않는다. 다음 `start`(포그라운드 복귀·알람 관문)가
            // 새 표로 다시 받아 온다.
            let owner = session.user.id
            let winner = await Task.detached(priority: .utility) {
                StockClipManifestStore.load(ownerUserID: owner)
            }.value
            guard !Task.isCancelled, gen == generation else { return nil }
            guard let winner else {
                setState(.finished, gen: gen)
                return nil
            }
            return winner
        case .failed:
            // **디스크 쓰기 실패만 실패다.** 아무도 새 권위를 공개하지 못한 상태라 재시도가
            // 맞다(안드로이드는 `Result.retry()`).
            setState(.failed, gen: gen)
            return nil
        }
    }
}
