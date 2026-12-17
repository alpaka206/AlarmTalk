import Foundation

// MARK: - errorCode 매핑
//
// `APIError.server` 응답 안의 error_code 를 목소리 화면의 말로 옮긴다. 안드로이드
// `ui/main/MainViewModelVoiceActions.kt` 의 같은 매핑과 짝이다.
//
// ⚠ **여기에는 목소리 화면에서만 다르게 말할 코드만 둔다.** 나머지는 두 앱이 공유하는
// 표(`APIErrorMessages`)가 받는다 — 같은 코드에 두 벌의 문구를 두면 한쪽만 고쳐진다.
extension VoiceStudioViewModel {
    /// **공용 표를 부르는 자리**(TTS 생성·목소리 등록·목소리 승격 — 스펙 `docs/spec/error-codes.md` §4)의 문구. 층은 셋이고 위에서부터
    /// 이긴다 — ① 목소리 화면 문구 ② 공용 표(`APIErrorMessages`) — 둘 다 `localizedVoiceMessage(forCode:)` — ③ 그 자리의 폴백.
    /// 안드로이드 `apiErrorMessage(context, code) ?: userFacingError(error, fallback)` 와 같다.
    ///
    /// ⚠ **오류 종류로 말하는 갈래를 되살리지 말 것**(2026-11-22 두 앱 통일). 그전에는 폴백 대신 네트워크·5xx·401 을 가려
    /// "네트워크가 불안정해요"·"서버가 응답하지 않아요"·"권한이 없어요" 로 말했는데, 안드로이드는 같은 실패를 그 자리의 폴백
    /// ("음성 생성에 실패했어요." 등 — **무엇을 못 했는지**)으로 말해 두 앱이 달랐다.
    /// 공용 표를 부르지 않는 자리(이름 변경·삭제·미리듣기·녹음 시작·문구 수정)는 이걸 쓰지 않고
    /// `userFacingErrorMessage(error, fallback:)` 를 그 자리의 폴백과 함께 부른다(안드로이드 `userFacingError` 짝).
    /// 외부에서도 테스트하기 위해 nonisolated.
    nonisolated func mapVoiceError(_ error: Error, fallback: String) -> String {
        if let code = (error as? APIError)?.serverErrorCode,
           let message = Self.localizedVoiceMessage(forCode: code) {
            return message
        }
        return userFacingErrorMessage(error, fallback: fallback)
    }

    /// 코드 -> 현재 앱 언어의 메시지. 정해 둔 문구가 없으면 nil — 부르는 자리의 폴백이 받는다. 테스트가 직접 호출할 수 있게 static.
    nonisolated static func localizedVoiceMessage(forCode code: String) -> String? {
        // 목소리 등록·확정 화면에서만 다르게 말해야 하는 코드들. 나머지는 공용 표가 받는다.
        switch code {
        case "VOICE_PROFILE_NOT_FOUND":
            return String(localized: "목소리를 찾지 못했어요. 새로고침 후 다시 시도해 주세요.")
        case "INVALID_VOICE_PROFILE_ID":
            return String(localized: "잘못된 목소리 식별자예요.")
        case "NAME_TOO_LONG":
            return String(localized: "이름은 50자 이내로 입력해 주세요.")
        case "AUDIO_AND_NAME_REQUIRED":
            return String(localized: "음성과 이름을 모두 입력해 주세요.")
        default:
            return APIErrorMessages.message(for: code)
        }
    }

    /// 서버가 **이번 달 등록을 다 썼다**고 거절한 것인가(`429 VOICE_MONTHLY_CHANGE_LIMIT_REACHED`).
    ///
    /// 등록 창 안의 다른 실패와 갈래가 다르다 — 이번 달에는 몇 번을 눌러도 같은 답이라 창 안에
    /// 문구를 띄우고 다시 누르게 두지 않고 **흐름을 끝낸다**(`handleMonthlyLimitRejection`,
    /// `docs/spec/voice-and-message.md` §4-1 「월 등록 한도」 ③). 코드는 문구를 고를 때와 같은
    /// 방법으로 읽는다 — 문구는 한도라고 말하는데 흐름은 안 끝나는 어긋남을 만들지 않는다.
    nonisolated func isMonthlyLimitRejection(_ error: Error) -> Bool {
        (error as? APIError)?.serverErrorCode == "VOICE_MONTHLY_CHANGE_LIMIT_REACHED"
    }

    /// 서버가 등록 녹음에 **말소리가 거의 없다**고 거절한 것인가(`400 VOICE_CLONE_NO_SPEECH`).
    ///
    /// 등록 창 안의 다른 실패와 갈래가 다르다 — 같은 녹음을 다시 보내면 같은 답이라 세부 정보로 돌려 `등록` 을 다시
    /// 누르게 두지 않고, **음원 준비로 돌아가 그 녹음을 버린다**(`VoiceCloneUploadFlow.submitOutcome`). 흐름은 끝내지
    /// 않는다 — 서버는 아무것도 쓰지 않았고 이번 달 등록도 그대로라 다시 녹음하는 데 제한이 없다. 코드는 문구를 고를
    /// 때와 같은 방법으로 읽는다.
    nonisolated func isNoSpeechRejection(_ error: Error) -> Bool {
        (error as? APIError)?.serverErrorCode == "VOICE_CLONE_NO_SPEECH"
    }
}
