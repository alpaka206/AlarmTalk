import XCTest
@testable import AlarmTalk

/// `InputSanitizer` 회귀 테스트.
///
/// 안드로이드 `InputSanitizerTest.kt` 및 서버 `packages/shared/test/schemas.test.ts` 와
/// 같은 케이스를 본다. 세 곳의 규칙이 갈라지면 **가장 느슨한 경로가 실질 규칙이 된다**
/// (CLAUDE.md 「입력 규칙은 한 곳에서만」).
final class InputSanitizerTests: XCTestCase {

    // MARK: - 상한은 서버와 같아야 한다

    func test_limits_matchServer() {
        // packages/shared/src/schemas/auth.ts 의 VOICE_NAME_MAX_LENGTH.
        // 앱이 더 느슨하면 서버가 거절하고, 더 빡빡하면 서버가 허용하는 이름을 못 쓴다.
        XCTAssertEqual(InputSanitizer.voiceNameMaxLength, 50)
    }

    // MARK: - 거르는 것

    func test_stripsControlCharacters() {
        // 로그·CSV 를 깨고 TTS 낭독을 망친다.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{0000}규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{0007}규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{009F}규원"), "김규원")
    }

    func test_stripsZeroWidth() {
        // 눈에 같아 보이는데 다른 값이라 사칭에 쓰인다.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{200B}규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{FEFF}규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{061C}규원"), "김규원")
    }

    func test_stripsBidiControls() {
        // 보이는 글자 순서를 뒤집는다.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{202E}규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{2066}규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\u{2069}규원"), "김규원")
    }

    // MARK: - 남기는 것

    func test_keepsPunctuation() {
        // "O'Brien" 은 정당한 이름이다. 막는 건 주입 방어가 아니라 이름을 못 쓰게 하는 것 —
        // 주입은 서버의 ?-바인딩이 막는다.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("O'Brien"), "O'Brien")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("Anne-Marie"), "Anne-Marie")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("Robert; DROP"), "Robert; DROP")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김규원 🎉"), "김규원 🎉")
    }

    // MARK: - 줄바꿈은 지우지 않고 공백으로

    func test_newlineBecomesSpace_notDeleted() {
        // 지우면 "김"+개행+"규원" 이 "김규원" 으로 붙어 **없던 한 단어**가 된다.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\n규원"), "김 규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\r\n규원"), "김 규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김\t규원"), "김 규원")
    }

    func test_allowNewlines_keepsThemForMultilineFields() {
        // 직접 문구처럼 여러 줄이 정당한 입력에서는 개행을 남긴다.
        XCTAssertEqual(InputSanitizer.sanitizeUserText("한 줄\n두 줄", allowNewlines: true), "한 줄\n두 줄")
        XCTAssertEqual(InputSanitizer.sanitizeUserText("한 줄\n두 줄", allowNewlines: false), "한 줄 두 줄")
    }

    // MARK: - 공백 처리

    func test_collapsesRepeatedSpaces() {
        // 공백만으로 이름을 다르게 보이게 하는 것도 막는다.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김     규원"), "김 규원")
    }

    func test_trimsLeadingOnly_soTypingSpacesWorks() {
        // ⚠ 뒤쪽 공백을 지우면 "김 규원" 을 아예 칠 수 없다:
        //    "김 " → "김" → 다음 글자가 "김규" 로 붙는다.
        // 안드로이드 sanitizeDisplayName 도 trimStart 만 한다. 최종 양쪽 trim 은 서버 몫.
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("   김규원"), "김규원")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김 "), "김 ")
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName("김 규"), "김 규")
    }

    // MARK: - 길이

    func test_sanitizeDoesNotTruncate() {
        // 말없이 잘리면 사용자는 왜 글자가 안 들어가는지 모른 채 지웠다 다시 친다.
        // 자르는 건 clamp 의 몫이다.
        let long = String(repeating: "가", count: 100)
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName(long).count, 100)
    }

    func test_clampVoiceName() {
        // 한글은 UTF-16 1유닛이라 count 와 utf16.count 가 같다.
        let long = String(repeating: "가", count: 100)
        XCTAssertEqual(InputSanitizer.clampVoiceName(long).utf16.count, 50)
        // 정리도 함께 한다 — 부르는 자리가 sanitizeDisplayName 을 먼저 부를 필요가 없다.
        XCTAssertEqual(InputSanitizer.clampVoiceName("  엄마\u{200B}  목소리"), "엄마 목소리")
    }

    /// ⚠ **길이는 서버와 같은 단위(UTF-16)로 센다.**
    /// Swift `String.count` 는 grapheme 단위라 서버(JS `String.length`)와 다르다 —
    /// `count` 로 자르면 앱은 통과시키는데 서버가 거절하는 이름이 생긴다.
    func test_clamp_countsUTF16LikeServer() {
        // 이모지 20개: Swift count 20(옛 구현은 통과) / UTF-16 40(서버는 거절)
        let emojis = String(repeating: "😀", count: 20)
        let clamped = InputSanitizer.clamp(emojis, max: 30)
        XCTAssertLessThanOrEqual(clamped.utf16.count, 30, "서버가 세는 단위로 상한 안이어야 한다")
        XCTAssertEqual(clamped.utf16.count, 30)
        XCTAssertEqual(clamped.count, 15, "이모지 15개 = UTF-16 30")
    }

    /// 자를 때 서러게이트 쌍을 반으로 가르지 않는다 — 깨진 문자가 DB·JWT 에 실린다.
    func test_clamp_doesNotSplitSurrogatePair() {
        let name = String(repeating: "가", count: 29) + "😀😀"
        let clamped = InputSanitizer.clamp(name, max: 30)
        // 29 + 이모지(2) = 31 > 30 이므로 이모지가 통째로 잘려 29 가 된다.
        XCTAssertEqual(clamped.utf16.count, 29)
        XCTAssertEqual(clamped, String(repeating: "가", count: 29))
        // 깨진 서러게이트가 없는지 — UTF-8 왕복이 되면 정상이다.
        XCTAssertEqual(String(decoding: Array(clamped.utf8), as: UTF8.self), clamped)
    }

    func test_clamp_keepsShortStringsUntouched() {
        XCTAssertEqual(InputSanitizer.clampVoiceName("김규원"), "김규원")
    }

    // MARK: - 이메일 인증 코드 — ASCII 숫자 여섯 자

    /// 서버의 형식 검사(`EmailVerificationCodeSchema`)는 ASCII 숫자만 받는다. 다른 문자 체계의
    /// 숫자를 그대로 보내면 형식에서 떨어져 **횟수도 세지 않고 영영 통과하지 못한다** — 화면은
    /// 그동안 "맞지 않아요" 라고 했다. 같은 값의 ASCII 숫자로 바꾼다
    /// (`docs/spec/session-and-auth.md` 「코드는 ASCII 숫자 여섯 자다」 — 두 앱이 같은 규칙이다).
    func test_verificationCode_mapsOtherDecimalDigitsToASCII() {
        // 아라비아-인도(U+0660~), 페르시아(U+06F0~), 전각(U+FF10~) — 코드포인트로 적는다
        // (글자로 적으면 편집기에 따라 좌우 순서가 뒤집혀 보인다).
        let arabicIndic = "\u{0661}\u{0662}\u{0663}\u{0664}\u{0665}\u{0666}"
        let persian = "\u{06F1}\u{06F2}\u{06F3}\u{06F4}\u{06F5}\u{06F6}"
        let fullWidth = "\u{FF11}\u{FF12}\u{FF13}\u{FF14}\u{FF15}\u{FF16}"
        for raw in [arabicIndic, persian, fullWidth] {
            XCTAssertEqual(InputSanitizer.sanitizeVerificationCode(raw), "123456")
        }
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("12\u{0663}\u{06F4}\u{FF15}6"), "123456")
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("000000"), "000000")
    }

    /// ⚠ **`isNumber` 가 통과시키던 것들이다.** 분수·원문자·위첨자·로마 숫자는 number 지만 십진
    /// 자리수가 아니다 — 남기면 서버가 형식에서 떨어뜨린다.
    func test_verificationCode_dropsEverythingThatIsNotADecimalDigit() {
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("1\u{00BD}2\u{2463}3\u{00B2}4\u{2167}"), "1234")
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("12 34-56"), "123456")
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("12a3b4\n5\u{200B}6"), "123456")
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("abc"), "")
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode(""), "")
    }

    func test_verificationCode_capsAtSix_evenForAPastedMailBody() {
        XCTAssertEqual(InputSanitizer.verificationCodeLength, 6)
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("1234567890"), "123456")
        // 메일 본문을 통째로 붙여도 여섯 자리만 남는다.
        XCTAssertEqual(InputSanitizer.sanitizeVerificationCode("AlarmTalk 인증 코드: 123456 (10분)"), "123456")
    }

    /// 확인 버튼(가입·재설정)이 쓰는 판정 — **이미 정리된** 여섯 자만 유효하다.
    func test_verificationCode_validityFollowsTheSanitizer() {
        XCTAssertTrue(LoginValidator.isValidVerificationCode("123456"))
        XCTAssertFalse(LoginValidator.isValidVerificationCode("12345"))
        XCTAssertFalse(LoginValidator.isValidVerificationCode("1234567"))
        XCTAssertFalse(LoginValidator.isValidVerificationCode("12345a"))
        // 예전 판정(`allSatisfy(\.isNumber)`)은 이 셋을 '유효' 라고 했다 — 서버는 형식에서 떨어뜨린다.
        XCTAssertFalse(LoginValidator.isValidVerificationCode("\u{0661}\u{0662}\u{0663}\u{0664}\u{0665}\u{0666}"))
        XCTAssertFalse(LoginValidator.isValidVerificationCode("12345\u{00BD}"))
        XCTAssertFalse(LoginValidator.isValidVerificationCode("12345\u{2463}"))
    }

    // MARK: - 조합

    func test_combined_realisticAttack() {
        // 제로폭 + 양방향 + 제어문자 + 과다 공백을 한 번에.
        let nasty = "  관\u{200B}리\u{202E}자\u{0000}   님  "
        XCTAssertEqual(InputSanitizer.sanitizeDisplayName(nasty), "관리자 님 ")
    }

    // MARK: - 목소리 이름 상한 안내 (2026-10-29 — 말없이 자르지 않는다)

    func test_목소리_이름을_넘겨_치면_상한에서_자르고_경고를_켠다() {
        let limit = InputSanitizer.voiceNameMaxLength
        let result = InputSanitizer.boundedVoiceName(String(repeating: "가", count: limit + 3), wasTooLong: false)
        XCTAssertEqual(result.value.utf16.count, limit)
        XCTAssertTrue(result.tooLong)
    }

    func test_목소리_이름이_정확히_상한이면_경고를_건드리지_않는다() {
        let exact = String(repeating: "가", count: InputSanitizer.voiceNameMaxLength)
        XCTAssertTrue(InputSanitizer.boundedVoiceName(exact, wasTooLong: true).tooLong)
        XCTAssertFalse(InputSanitizer.boundedVoiceName(exact, wasTooLong: false).tooLong)
        XCTAssertFalse(InputSanitizer.boundedVoiceName("엄마 목소리", wasTooLong: true).tooLong, "짧아지면 끈다")
    }
}

/// 규칙 오류는 **칸을 떠날 때·제출할 때만** 처음 뜬다(`DeferredFieldError`, 2026-12-30 오너 "다음 칸으로 넘어갈 때만").
/// 이메일 형식(로그인·가입·비밀번호 재설정)·비밀번호 확인 불일치·목소리 이름 비움이 이 한 벌을 쓴다.
final class DeferredFieldErrorTests: XCTestCase {

    func testTypingAloneNeverShowsAnError() {
        var error = DeferredFieldError()
        // 치는 동안은 틀린 값이 이어져도 뜨지 않는다.
        error.update(invalid: true)
        error.update(invalid: true)
        XCTAssertFalse(error.isShown)
    }

    func testLeavingOrSubmittingWithInvalidValueShowsIt() {
        var error = DeferredFieldError()
        error.reveal(invalid: true)
        XCTAssertTrue(error.isShown)
    }

    func testLeavingWithValidValueShowsNothing() {
        var error = DeferredFieldError()
        error.reveal(invalid: false)
        XCTAssertFalse(error.isShown)
    }

    func testShownErrorStaysWhileStillInvalidAndClearsOnceValid() {
        var error = DeferredFieldError()
        error.reveal(invalid: true)
        // 틀린 채 고쳐 치는 동안은 남는다.
        error.update(invalid: true)
        XCTAssertTrue(error.isShown)
        // 맞아지는 순간 걷힌다.
        error.update(invalid: false)
        XCTAssertFalse(error.isShown)
    }

    func testClearedErrorIsNotRevivedByTyping() {
        var error = DeferredFieldError()
        error.reveal(invalid: true)
        error.update(invalid: false)
        // 다시 틀려져도 치는 동안에는 새로 띄우지 않는다 — 다음에 떠날 때 본다.
        error.update(invalid: true)
        XCTAssertFalse(error.isShown)
        error.reveal(invalid: true)
        XCTAssertTrue(error.isShown)
    }

    func testResetClears() {
        var error = DeferredFieldError()
        error.reveal(invalid: true)
        error.reset()
        XCTAssertFalse(error.isShown)
    }

    /// 비밀번호 보기/숨기기를 누른 것은 칸을 떠난 것이 아니다 — 그 탭이 낸 초점 잃음은 오류를 띄우지 않는다
    /// (`FieldBlurGrace`, `VocaSecureField.toggleVisibility`). 예전에는 확인 칸에서 이 아이콘을 누르면 불일치가 곧바로 떴다.
    func testVisibilityToggleIsNotLeavingTheField() {
        let tap = Date(timeIntervalSince1970: 1_000)
        var grace = FieldBlurGrace()
        // 아무것도 안 눌렀으면 초점 잃음은 곧 떠남이다.
        XCTAssertFalse(grace.ignoresBlur(now: tap))

        grace.keepEditing(now: tap)
        var error = DeferredFieldError()
        // 같은 탭이 낸 초점 잃음(바깥 탭 인식기·칸 바뀜) — 떠남으로 세지 않으니 오류도 뜨지 않는다.
        let blurFromToggle = tap.addingTimeInterval(0.05)
        if !grace.ignoresBlur(now: blurFromToggle) { error.reveal(invalid: true) }
        XCTAssertFalse(error.isShown)

        // 창이 지난 뒤 바깥을 누르면 다시 떠남이다 — 틀렸으면 그때 뜬다.
        let laterOutsideTap = tap.addingTimeInterval(FieldBlurGrace.window + 0.1)
        if !grace.ignoresBlur(now: laterOutsideTap) { error.reveal(invalid: true) }
        XCTAssertTrue(error.isShown)
    }
}
