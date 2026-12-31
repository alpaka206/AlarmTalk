import Foundation

/// **에러 코드 → 사용자에게 보여 줄 문구.**
///
/// 서버는 4xx/5xx 에서 `error_code` 를 함께 내려준다(목록은
/// `packages/shared/src/schemas/error-codes.ts`). 그 코드로 문구를 고르는 이유는 두 가지다:
///
/// 1. **서버 문장은 우리 말이 아니다.** 상당수가 영어이고("Voice profile not found") 번역도
///    없다. 예전에는 `containsKorean` 휴리스틱으로 걸러 냈는데, 그건 서버가 한국어를 쓰는
///    동안만 맞는 이야기다.
/// 2. **같은 실패에 늘 같은 말을 하려면** 문구가 화면이 아니라 코드에 붙어야 한다.
///
/// ⚠ **화면별 문구가 우선이다.** 이 표는 **마지막에서 두 번째** 층이다 — 목소리 화면처럼
/// 자기 맥락에 맞는 말을 가진 곳(`VoiceStudioViewModel+ErrorMapping`)이 이기고, 여기는
/// **아무도 안 맡은 코드**를 받는다. 층은 셋: 화면별 매핑 → 이 표 → 일반 폴백 문장.
///
/// ⚠ **안드로이드 `network/ApiErrorMessages.kt` 와 같은 표다.** 한쪽에만 코드를 더하면
/// 같은 실패가 두 앱에서 다르게 읽힌다 — 「iOS 는 안드로이드를 원본으로 삼는다」.
enum APIErrorMessages {
    /// 원인을 가를 수 없는 일시 실패의 중립 문구 — `INTERNAL_ERROR` 의 문장이자, 세션을 받지 못했을 때의 화면 폴백이다
    /// (`AuthViewModel.ensureSession`). 두 자리에 리터럴을 따로 두지 않는다.
    static var temporaryFailure: String {
        String(localized: "잠시 문제가 생겼어요. 잠시 후 다시 시도해 주세요.")
    }

    /// 이 코드에 정해 둔 문구. 없으면 nil — 부르는 쪽이 자기 폴백을 쓴다.
    ///
    /// ⚠ **모든 코드에 문구를 둘 필요는 없다.** `INVALID_JSON` 처럼 사용자가 할 수 있는 게
    /// 없는 것은 비워 두고 폴백에 맡긴다 — 억지로 채우면 알아들을 수 없는 말이 늘어난다.
    static func message(for code: String?) -> String? {
        guard let code else { return nil }
        switch code {
        // ── 공통 ──────────────────────────────────────────────────────────
        case "RATE_LIMITED":
            return String(localized: "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.")
        case "REQUEST_BODY_TOO_LARGE":
            return String(localized: "보내려는 파일이 너무 커요. 더 짧게 녹음해 주세요.")
        case "INTERNAL_ERROR":
            return temporaryFailure

        // ── 계정(설치 식별자) ─────────────────────────────────────────────
        // 로그인은 없다(2026-12-30) — 이메일·비밀번호·인증 코드 코드들은 옛 앱만 받는다. 안드로이드 `ApiErrorMessages.kt` 와 짝이다.
        case "ACCOUNT_PENDING_DELETION":
            return String(localized: "데이터 삭제를 신청한 계정이라 처음부터 새로 시작해요.")
        // 세션이 끊긴 셋. 앱은 같은 설치 식별자로 조용히 세션을 되찾는다(`AuthViewModel.recoverSession`) — 그 사이 문구가 뜨면
        // 다시 시도하라고만 말한다(다시 로그인할 화면이 없다).
        case "TOKEN_REVOKED", "AUTH_TOKEN_EXPIRED", "AUTH_USER_NOT_FOUND":
            return String(localized: "연결이 잠시 끊겼어요. 다시 시도해 주세요.")
        // 설치 식별자로 세션을 받지 못했다. 첫 화면(`SessionStartView`)이 이 문장과 '다시 시도' 를 그린다.
        case "INSTALL_ID_INVALID":
            return String(localized: "앱 정보를 확인하지 못했어요. 다시 시도해 주세요.")
        case "INSTALL_ALREADY_LINKED":
            return String(localized: "이 앱은 이미 다른 계정에 연결돼 있어요. 다시 시도해 주세요.")
        case "AUTH_INSTALL_FAILED":
            return String(localized: "시작하지 못했어요. 잠시 후 다시 시도해 주세요.")

        // ── 이용권 게이트 ─────────────────────────────────────────────────
        case "VOICE_FEATURE_REQUIRES_PAID_PLAN":
            return PaidGateCopy.message
        case "VOICE_LOCKED_FREE_PLAN":
            return String(localized: "무료 이용권으로 바뀌어 이 목소리를 쓸 수 없어요. 이용권을 다시 구독하면 돌아와요.")
        case "FREE_PLAN_PRESET_ONLY", "BASIC_VOICE_PRESET_ONLY":
            return String(localized: "기본 목소리로는 이 문구를 만들 수 없어요. 준비된 문구를 고르거나 직접 입력해 주세요.")
        case "MANUAL_TTS_QUOTA_EXCEEDED":
            return String(localized: "이번 달 직접 입력 문구 만들기 횟수를 다 썼어요. 다음 달에 다시 채워져요.")
        // 광고 시청 승인 세션(`docs/spec/ad-rewards.md` §3). 안드로이드 `ApiErrorMessages.kt` 와 같은 네 문장이다.
        case "AD_REWARD_MONTHLY_LIMIT":
            return String(localized: "이번 달 광고 보상을 다 받았어요. 다음 달 1일에 다시 받을 수 있어요.")
        case "AD_REWARD_SESSION_OPEN":
            return String(localized: "다른 기기에서 광고를 보고 있어요. 잠시 뒤 다시 시도해 주세요.")
        case "AD_REWARD_SESSION_INVALID":
            return String(localized: "광고 준비 시간이 지났어요. 다시 시도해 주세요.")
        case "AD_REWARD_UNAVAILABLE":
            return String(localized: "지금은 광고를 볼 수 없어요. 만들어 둔 음성과 기본 문구는 그대로 쓸 수 있어요.")
        // 같은 '음성 만들기' 가 아직 합성 중이다(같은 입력은 같은 `request_id`) — 잠시 뒤 다시 누르면 그 결과를 받는다.
        case "TTS_REQUEST_IN_PROGRESS":
            return String(localized: "아직 음성을 만들고 있어요. 잠시 뒤 다시 저장해 주세요.")
        // ⚠ 앱이 먼저 막지만 그 판정은 **캐시된 스냅샷**이라, 다른 기기에서 방금 Play
        //   구독을 시작한 경우를 못 본다 — 서버가 확정 시점에 한 번 더 보고 이 코드로
        //   거절한다. 사용자가 할 수 있는 일이 분명하므로 그것을 말한다.
        //   문장은 안드로이드 `msg_cross_store_renewal_active` 와 같고 스토어 이름만 반대다(띄어쓰기 "Google Play에서" — 2026-11-22).
        case "CROSS_STORE_RENEWAL_ACTIVE":
            return String(localized: "이 계정은 Google Play에서 결제 중이에요. Google Play 구독에서 먼저 해지한 뒤 다시 시도해 주세요.")

        // ── 목소리 ────────────────────────────────────────────────────────
        case "VOICE_CLONE_AUDIO_TOO_SHORT":
            return String(localized: "목소리를 만들 음성은 12초 이상이어야 해요.")
        case "VOICE_CLONE_AUDIO_TOO_LONG":
            return String(localized: "목소리를 만들 음성은 2분 이하로 준비해 주세요.")
        // 녹음에 말소리가 거의 없다 — 서버가 목소리를 만들기 전에 받아쓰기로 보고 거절했다. 아무것도 쓰지 않았고 이번 달
        // 등록도 그대로라, 할 일은 다시 녹음하는 것뿐이다. 등록 창은 이 거절에 음원 준비로 돌아가 그 녹음을 버린다
        // (`VoiceCloneUploadFlow.submitOutcome`).
        case "VOICE_CLONE_NO_SPEECH":
            return String(localized: "녹음에서 말소리를 거의 찾지 못했어요. 조용한 곳에서 문장을 또렷하게 읽으며 다시 녹음해 주세요.")
        case "INVALID_DURATION":
            return String(localized: "음성 길이를 확인하지 못했어요. 파일을 다시 선택해 주세요.")
        case "INVALID_AUDIO_MIME_TYPE":
            return String(localized: "지원하지 않는 오디오 형식이에요. 다른 파일로 다시 시도해 주세요.")
        case "VOICE_SLOT_EXHAUSTED", "VOICE_CAPACITY_EXHAUSTED":
            return String(localized: "지금은 목소리 생성 요청이 많아요. 잠시 후 다시 시도해 주세요.")
        // 무료 계정의 결제 전 미리듣기 안전 한도(24시간 3번) — 안드로이드 `api_error_voice_free_preview_limit` 와 짝이다.
        case "VOICE_FREE_PREVIEW_LIMIT_REACHED":
            return String(localized: "녹음으로 만드는 미리 듣기 목소리는 하루 3번까지예요. 내일 다시 시도하거나 플러스 이용권으로 지금 바로 목소리를 저장해 보세요.")
        case "VOICE_LIMIT_REACHED":
            return String(localized: "등록할 수 있는 목소리를 다 채웠어요. 쓰지 않는 목소리를 지워 주세요.")
        case "VOICE_NOT_READY":
            return String(localized: "목소리를 아직 만들고 있어요. 잠시 후 다시 시도해 주세요.")
        // 500 — 제공자(ElevenLabs) 장애·네트워크·서버 오류를 다 받는 갈래다. 녹음 탓으로 말하지 않는다(말소리가 없는
        // 녹음은 `VOICE_CLONE_NO_SPEECH` 가 따로 말한다). 같은 녹음으로 다시 시도하면 되는 실패다.
        case "VOICE_CLONING_FAILED":
            return String(localized: "목소리를 만들지 못했어요. 잠시 후 다시 시도해 주세요.")
        case "VOICE_MONTHLY_CHANGE_LIMIT_REACHED":
            return String(localized: "목소리는 한 달에 1번만 바꿀 수 있어요. 다음 달에 다시 시도해 주세요.")
        case "VOICE_PREVIEW_REQUIRED":
            return String(localized: "문구가 바뀌었어요. 새 문구를 끝까지 들어본 뒤 저장해 주세요.")
        // 목소리 높이는 등록 확정 요청에만 싣는다(스펙 voice-and-message §4-3). 앱이 범위·눈금을 먼저 맞추므로
        // 범위 밖(400)은 서버의 범위가 앱과 갈렸을 때뿐이고, 409 는 등록이 끝난 목소리에 다른 높이를 실었을 때다.
        // 문구는 화면의 이름(`톤 조절`)을 따라 '톤' 이라 부른다(2026-10-08 — 그전 이름 '목소리 높이'). 코드는 그대로다.
        case "INVALID_VOICE_PITCH":
            return String(localized: "톤 값이 올바르지 않아요. 다시 맞춰 주세요.")
        case "VOICE_PITCH_LOCKED":
            return String(localized: "톤은 목소리를 등록할 때만 정할 수 있어요.")
        case "CONSENT_REQUIRED":
            return String(localized: "목소리를 만들려면 음성 정보 활용 동의가 필요해요. 더보기 → 약관 및 동의에서 다시 동의해 주세요.")

        // ── 알람·문구 ─────────────────────────────────────────────────────
        case "TTS_GENERATION_FAILED":
            return String(localized: "음성을 만들지 못했어요. 잠시 후 다시 시도해 주세요.")

        default:
            return nil
        }
    }

    /// 화면 전용 문구가 없는 자리의 층 순서 — **공용 표 → 화면 폴백**. 안드로이드는
    /// `apiErrorMessage(context, apiErrorCode(error)) ?: userFacingError(error, fallback)` 이다.
    static func message(for error: Error, fallback: String) -> String {
        message(for: (error as? APIError)?.serverErrorCode) ?? userFacingErrorMessage(error, fallback: fallback)
    }
}
