import XCTest
@testable import AlarmTalk

/// 알람 목록의 '내 목소리 녹음' 안내 카드 — `docs/spec/voice-and-message.md` §4-1 「미리듣기로 가는 입구」.
final class VoicePreviewEntryGateTests: XCTestCase {
    private func shows(
        confirmedFree: Bool = true,
        voicesLoaded: Bool = true,
        hasOwnVoice: Bool = false,
        hasDraft: Bool = false,
        hasAnyAlarm: Bool = true,
        dismissed: Bool = false
    ) -> Bool {
        VoicePreviewEntryGate.shows(
            confirmedFree: confirmedFree,
            voicesLoaded: voicesLoaded,
            hasOwnVoice: hasOwnVoice,
            hasDraft: hasDraft,
            hasAnyAlarm: hasAnyAlarm,
            dismissed: dismissed
        )
    }

    func test_showsForConfirmedFreeAccountWithAlarmAndNoVoice() {
        XCTAssertTrue(shows())
    }

    func test_hiddenUntilFreeIsConfirmed() {
        // 응답 전의 기본값을 '무료' 로 읽지 않는다 — 결제한 사람에게 결제 안내가 번쩍인다.
        XCTAssertFalse(shows(confirmedFree: false))
    }

    func test_hiddenBeforeFirstAlarm() {
        XCTAssertFalse(shows(hasAnyAlarm: false))
    }

    func test_hiddenWhenVoiceListUnknownOrVoiceExists() {
        XCTAssertFalse(shows(voicesLoaded: false))
        XCTAssertFalse(shows(hasOwnVoice: true))
        XCTAssertFalse(shows(hasDraft: true))
    }

    func test_staysHiddenOnceDismissed() {
        XCTAssertFalse(shows(dismissed: true))
    }
}
