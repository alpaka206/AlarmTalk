import XCTest
@testable import AlarmTalk

/// 알람이 울린 뒤 한 번 묻는 한 줄 질문 — `docs/spec/usage-events.md` §7.1. 안드로이드 짝은 `RingFeedbackGateTest`.
final class RingFeedbackGateTests: XCTestCase {
    func testAsksOnceAnAlarmHasRung() {
        XCTAssertTrue(RingFeedbackGate.shows(hasRung: true, done: false, hasAnyAlarm: true))
    }

    func testDoesNotAskBeforeAnyRing() {
        // 써 보지 않은 사람에게 어땠는지 묻지 않는다.
        XCTAssertFalse(RingFeedbackGate.shows(hasRung: false, done: false, hasAnyAlarm: true))
    }

    func testDoesNotAskAgainAfterAnAnswerOrDismissal() {
        XCTAssertFalse(RingFeedbackGate.shows(hasRung: true, done: true, hasAnyAlarm: true))
    }

    func testAnswerKeysAreTheRecordedSteps() {
        // 두 앱이 같은 키로 적어야 답을 합쳐 셀 수 있다(`ring_feedback_<key>`).
        XCTAssertEqual(RingFeedbackGate.answers.map(\.key), ["good", "voice_awkward", "not_waking", "hard_to_use"])
    }

    func testStoreRemembersPerAccount() {
        let defaults = UserDefaults(suiteName: "ring-feedback-test-\(UUID().uuidString)")!
        let store = RingFeedbackStore(defaults: defaults)
        XCTAssertFalse(store.hasRung)
        store.markRang()
        XCTAssertTrue(store.hasRung)
        store.markDone(userID: "u1")
        XCTAssertTrue(store.isDone(userID: "u1"))
        XCTAssertFalse(store.isDone(userID: "u2"))
    }
}
