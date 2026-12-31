import XCTest
@testable import AlarmTalk

/// 편집기 목소리 목록(2026-12-31 오너, `docs/spec/alarm-editor.md`·`docs/spec/voice-and-message.md` 「필요할 때 받는다」).
///  - 기본 목소리는 이 폰에 다 받은 것만 올리되, 이 알람이 고른 목소리는 남긴다.
///  - '직접 녹음' 은 이미 녹음으로 우는 알람을 열었을 때만 붙는다.
/// 안드로이드 짝은 `AlarmEditorStateTest` 의 `editorPickerHidesUndownloadedSystemVoicesButKeepsSelected`·
/// `recordingOptionOnlyForAlarmAlreadyUsingRecording`.
@MainActor
final class EditorVoicePickerTests: XCTestCase {

    private let mina = "70000000-0000-4000-9000-00000000000a"
    private let siwoo = "70000000-0000-4000-9000-00000000000b"

    func test_덜_받은_기본_목소리는_목록에_없고_고른_목소리는_남는다() {
        let progress: [String: (done: Int, total: Int)] = [mina: (19, 19), siwoo: (3, 19)]
        let undownloaded = Set(progress.keys.filter {
            StockClipPrefetcher.isStillDownloading(voiceID: $0, progress: progress)
        })
        XCTAssertEqual(undownloaded, [siwoo])
        XCTAssertTrue(AlarmEditorSheet.showsSystemVoiceInPicker(id: mina, selectedID: nil, undownloadedIDs: undownloaded))
        XCTAssertFalse(AlarmEditorSheet.showsSystemVoiceInPicker(id: siwoo, selectedID: mina, undownloadedIDs: undownloaded))
        XCTAssertTrue(AlarmEditorSheet.showsSystemVoiceInPicker(id: siwoo, selectedID: siwoo, undownloadedIDs: undownloaded))
        // 아직 못 셌으면 숨기지 않는다(판정은 `isStillDownloading` 그대로).
        XCTAssertFalse(StockClipPrefetcher.isStillDownloading(voiceID: siwoo, progress: nil))
    }

    private func record(playMode: AlarmPlayMode, source: VoiceSource, localAudioUri: String?) -> LocalAlarmRecord {
        var record = LocalAlarmRecord(
            label: "t", hour: 7, minute: 0, fireAtMillis: 0,
            playMode: playMode.rawValue
        )
        record.voiceSource = source.rawValue
        record.localAudioUri = localAudioUri
        return record
    }

    func test_직접_녹음은_녹음으로_우는_알람에만_붙는다() {
        XCTAssertFalse(AlarmEditorSheet.offersRecordingOption(for: nil))
        XCTAssertTrue(AlarmEditorSheet.offersRecordingOption(
            for: record(playMode: .voiceOnly, source: .localAudio, localAudioUri: "file:///rec.m4a")
        ))
        XCTAssertFalse(AlarmEditorSheet.offersRecordingOption(
            for: record(playMode: .voiceOnly, source: .ttsProfile, localAudioUri: nil)
        ))
        // 알람 전용 행도 소스가 localAudio 로 저장된다 — 녹음 알람이 아니다.
        XCTAssertFalse(AlarmEditorSheet.offersRecordingOption(
            for: record(playMode: .alarmOnly, source: .localAudio, localAudioUri: nil)
        ))
    }
}
