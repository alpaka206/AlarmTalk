import XCTest

/// **기능이 실제로 도는지** 확인하는 E2E — 화면 모양이 아니라 동작을 본다.
///
/// ⚠ **API 로 우회하지 않는다.** 서버를 직접 두드려 통과시키면 앱이 그 응답을 어떻게
/// 처리하는지는 한 번도 검증되지 않는다. 여기서는 사람이 하듯 화면을 눌러 본다.
/// (로그인 → 알람 만들기 흐름은 2026-12-30 로그인과 함께 지웠다 — 첫 실행은 설치 식별자로 계정을 받는다.)
///
/// 실행:
///   xcodebuild test -scheme AlarmTalk -only-testing:AlarmTalkUITests/FunctionalE2EUITests \
///     -destination "id=<UDID>"
///
/// 각 단계에서 스크린샷을 남긴다 — 실기기는 `simctl` 같은 캡처 수단이 없어서, 이게
/// 화면을 눈으로 확인하는 유일한 통로다.
final class FunctionalE2EUITests: XCTestCase {

    private var app: XCUIApplication!

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// 시드 모드로 알람 편집기를 열어 **재생 방식 2택**이 실제로 그려지는지 본다.
    /// (서버 없이도 도는 화면 검증.)
    func test_editor_showsPlayModeSegment() {
        app = XCUIApplication()
        app.launchArguments = ["-UIPreviewSeed", "-UIPreviewTab", "alarms", "-UIPreviewEditor"]
        app.launch()

        XCTAssertTrue(
            app.staticTexts["재생 방식"].waitForExistence(timeout: 30),
            "편집기에 '재생 방식' 섹션이 없다"
        )
        shot("10-편집기")

        // 목소리가 **왼쪽**이고 기본 선택이다(2026-08-06 결정).
        //
        // ⚠ **라벨 글자("목소리"/"알람")로 찾지 말 것.** 세그먼트 버튼은
        // `.accessibilityLabel(Text("재생 방식 \(option.label)"))` 로 자식 글자를 덮으므로
        // 접근성 트리에 "알람" 이라는 요소는 **없다**. 예전 단언은 '알람' 쪽이 늘 실패했고,
        // '목소리' 쪽은 같은 이름의 **다른 행**(목소리 요약 행)에 걸려 우연히 통과했다 —
        // 세그먼트가 사라져도 알아채지 못하는 단언이었다(2026-08-10 발견).
        XCTAssertTrue(app.buttons["재생 방식 목소리"].exists, "목소리 세그먼트가 없다")
        XCTAssertTrue(app.buttons["재생 방식 알람"].exists, "알람 세그먼트가 없다")
    }
}
