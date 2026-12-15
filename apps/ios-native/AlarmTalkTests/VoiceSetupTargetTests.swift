import XCTest
@testable import AlarmTalk

/// 받기 화면이 기다리는 것은 **첫 알람에 쓸 기본 목소리 하나**다(2026-12-14 — `docs/spec/voice-and-message.md`
/// 「세는 법과 받기 화면」). 넷을 다 기다리던 규칙으로 되돌아가면 첫 실행이 다시 1분 반~4분 멈춘다.
/// 안드로이드 짝은 `VoiceSetupTargetTest`.
@MainActor
final class VoiceSetupTargetTests: XCTestCase {
    private let system = ["sys-1", "sys-2", "sys-3", "sys-4"]

    func testWaitsForTheVoiceTheAlarmGateWillCheck() {
        XCTAssertEqual(StockClipPrefetcher.setupVoiceID(gateVoiceID: "sys-2", systemVoiceIDs: system), "sys-2")
    }

    func testFallsBackToTheFirstDefaultVoice() {
        XCTAssertEqual(StockClipPrefetcher.setupVoiceID(gateVoiceID: nil, systemVoiceIDs: system), "sys-1")
        // 내 목소리의 준비는 이 화면이 받는 것이 아니다.
        XCTAssertEqual(StockClipPrefetcher.setupVoiceID(gateVoiceID: "clone-9", systemVoiceIDs: system), "sys-1")
    }

    func testHasNoTargetWithoutDefaultVoices() {
        XCTAssertNil(StockClipPrefetcher.setupVoiceID(gateVoiceID: "sys-1", systemVoiceIDs: []))
    }

    func testClosesOnlyWhenThatVoiceIsFullyDownloaded() {
        XCTAssertTrue(StockClipPrefetcher.setupVoiceReady((done: 67, total: 67)))
        XCTAssertFalse(StockClipPrefetcher.setupVoiceReady((done: 66, total: 67)))
    }

    func testUnknownOrEmptyProgressDoesNotClose() {
        XCTAssertFalse(StockClipPrefetcher.setupVoiceReady(nil))
        XCTAssertFalse(StockClipPrefetcher.setupVoiceReady((done: 0, total: 0)))
    }

    // MARK: - 직접 입력 칸의 예문

    func testManualPlaceholderRotatesThroughExamples() {
        let examples = ["하나", "둘", "셋"]
        XCTAssertTrue(MessageSettingsPane.manualInputPlaceholder(index: 0, examples: examples).contains("하나"))
        XCTAssertTrue(MessageSettingsPane.manualInputPlaceholder(index: 4, examples: examples).contains("둘"))
    }

    func testManualPlaceholderFallsBackWithoutExamples() {
        XCTAssertEqual(
            MessageSettingsPane.manualInputPlaceholder(index: 3, examples: ["  "]),
            String(localized: "알람에서 읽어 줄 문구")
        )
    }

    func testManualExamplesFitTheInputLimitAndCarryNoDash() {
        XCTAssertFalse(MessageSettingsPane.manualInputExamples.isEmpty)
        for example in MessageSettingsPane.manualInputExamples {
            XCTAssertLessThanOrEqual(example.count, MessageSettingsPane.manualTextMaxLength)
            XCTAssertFalse(example.contains("—"))
        }
    }
}
