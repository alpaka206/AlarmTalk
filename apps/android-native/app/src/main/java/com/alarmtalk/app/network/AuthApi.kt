package com.alarmtalk.app.network

import com.google.gson.annotations.SerializedName
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Query

data class DynamicPromptSettings(
    val weather: DynamicPromptWeatherSettings = DynamicPromptWeatherSettings(),
    val fortune: DynamicPromptFortuneSettings = DynamicPromptFortuneSettings(),
)

data class DynamicPromptWeatherSettings(
    /** 옛 앱이 읽는 나라 글자(`대한민국`·`일본`·`미국`). 서버가 [region] 에서 다시 적는다. */
    val country: String? = null,
    /** 옛 앱이 읽는 지역 글자(한국어 이름). 서버가 [region] 에서 다시 적는다. */
    val city: String? = null,
    /**
     * 목록의 지역 키(`kr-seoul`) — docs/spec/voice-and-message.md 「날씨 지역은 목록에서만 고른다」.
     * 옛 서버·옛 행이면 null 이고, 그때는 위 글자를 되짚는다(`resolvedRegion`). 옛 서버는 모르는
     * 칸을 무시하므로 보내도 저장이 깨지지 않는다.
     */
    val region: String? = null,
)

data class DynamicPromptFortuneSettings(
    val gender: String? = null,
    @SerializedName("birth_date") val birthDate: String? = null,
    @SerializedName("birth_time") val birthTime: String? = null,
)

data class AuthUser(
    val id: String,
    /** 익명 계정은 서버가 null 을 준다(로그인 없음). 저장할 때 빈 문자열로 고친다(`AuthSessionStore.normalizeUser`). 화면에 쓰지 않는다. */
    val email: String = "",
    val name: String = "",
    /** 서버에 저장된 `users.plan` 그대로다(계산값이 아니다). 유료 판정은 `resolvePaidVoiceAccess` 가 한다. */
    val plan: String = "free",
    @SerializedName("dynamic_prompt_settings") val dynamicPromptSettings: DynamicPromptSettings =
        DynamicPromptSettings(),
    @SerializedName("deletion_status") val deletionStatus: String = "active",
)

data class AuthTokenResponse(
    val token: String,
    val user: AuthUser,
)

data class AuthMeResponse(
    val user: AuthUser,
    /**
     * 서버가 굴려 준 새 토큰(rolling refresh). 앱을 열 때마다 만료가 뒤로 밀린다.
     *
     * nullable 인 이유는 두 가지다: 이 필드를 내려주기 전 배포된 서버와, 재발급에 실패해도
     * 200 을 유지하는 서버. 둘 다 "쓰던 토큰을 그대로 쓰고 다음 기회에 다시" 가 맞는 동작이라
     * 없으면 조용히 넘어간다.
     */
    val token: String? = null,
)

/**
 * 설치 식별자로 세션을 받는다 — 로그인이 없다(`docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」).
 * [installId] 는 이 앱이 처음 열릴 때 만든 무작위 UUID(v4)다(`AuthSessionStore.installIdOrCreate`). 비밀번호처럼 다룬다 —
 * 로그에 남기지 않는다.
 */
data class InstallRequest(
    @SerializedName("install_id") val installId: String,
    val platform: String = "android",
)

/** `POST /auth/install` 의 답. [created] 는 이번에 새 익명 계정을 만들었는가(앱은 읽지 않아도 된다 — 동의는 서버의 `collect` 가 정한다). */
data class InstallResponse(
    val token: String,
    val user: AuthUser,
    val created: Boolean = false,
)

data class UpdateProfileRequest(
    @SerializedName("dynamic_prompt_settings") val dynamicPromptSettings: DynamicPromptSettings? = null,
)

data class UpdateProfileResponse(
    val success: Boolean,
    @SerializedName("dynamic_prompt_settings") val dynamicPromptSettings: DynamicPromptSettings? = null,
)

/** 서버는 `status`·`purge_at`·`grace_days` 도 싣지만 앱은 읽지 않는다 — 신청이 성공했는지만 본다(유예 화면이 없다). */
data class AccountDeletionResponse(
    val success: Boolean = false,
)

data class ConsentItemRequest(
    val type: String,
    val agreed: Boolean,
    val version: String? = null,
)

data class RecordConsentsRequest(
    val consents: List<ConsentItemRequest>,
    /**
     * **이 앱이 실제로 띄운 법무 문서의 정책 버전**(APK 에 실린 docs/legal 원문에서 읽는다).
     * 서버는 이 값이 지금 게시된 버전과 다르면 409(POLICY_VERSION_MISMATCH)로 기록을
     * 거부한다 — 구버전 앱이 옛 본문을 보여주면서 새 버전 동의 기록을 만드는 것을 막는다.
     */
    @SerializedName("document_version") val documentVersion: String?,
)

data class RecordConsentsResponse(
    val success: Boolean = false,
)

data class ConsentRecord(
    @SerializedName("consent_type") val consentType: String = "",
    @SerializedName("policy_version") val policyVersion: String = "1",
    val agreed: Boolean = false,
    @SerializedName("agreed_at") val agreedAt: String? = null,
)

data class ConsentListResponse(
    val consents: List<ConsentRecord> = emptyList(),
)

data class ConsentStatusResponse(
    @SerializedName("needs_consent") val needsConsent: Boolean = false,
    val missing: List<String> = emptyList(),
    /**
     * 이번 동의 화면에서 **실제로 받아야 하는** 유형. 서버가 유형별 최소 정책 버전으로 계산한다.
     * 화면은 이 목록만 그리고 이 목록만 제출한다 — 이미 유효한 동의는 건드리지 않아야
     * 정책 개정 때 마케팅 수신 설정 같은 기존 선택이 조용히 초기화되지 않는다.
     */
    val collect: List<String> = emptyList(),
    /**
     * [collect] 중 **체크하지 않아도 통과시켜야 하는** 유형(기능 동의 + 선택 동의).
     * 화면은 이 목록에 든 항목만 '선택' 으로 그리고, 나머지는 필수로 강제한다.
     */
    val optional: List<String> = emptyList(),
    /**
     * [collect] 중 **이미 동의해 둔** 유형. 화면의 **초기 체크 상태**로 쓴다.
     *
     * 선택 동의는 체크 없이도 CTA 가 통과되므로, 초기 상태를 항상 미체크로 두면 이미 동의한
     * 사용자가 화면을 그냥 지나가는 순간 그 동의가 agreed=false 로 제출돼 사라진다.
     * **가진 것을 보여주는 것**이지 미리 눌러 주는 게 아니다(필수 유형은 서버가 담지 않는다).
     */
    val prechecked: List<String> = emptyList(),
    /**
     * 음성 라우트가 요구하는 민감 동의 중 아직 없는 것.
     *
     * `overseas_transfer` 는 가입 필수라 보통 비어 있고, 가입 화면에서 `voice_biometric`
     * (선택)을 거절한 사람만 여기에 남는다. 목소리 등록 화면이 이 값으로 인라인 동의 항목을
     * 띄운다 — 한 번 동의하면 비게 되어 다시 묻지 않는다.
     */
    @SerializedName("sensitive_missing") val sensitiveMissing: List<String> = emptyList(),
    /**
     * 화면을 띄워 물어봐야 하는가(= collect 가 비어 있지 않은가). `needsConsent` 와 의미가 다르다 —
     * 그쪽은 '앱을 막는 게이트' 신호라 필수 유형만 보고, 이쪽은 선택 동의 재수집까지 포함한다.
     */
    @SerializedName("needs_collection") val needsCollection: Boolean = false,
    /** 이 계정에 동의 기록이 하나라도 있으면 개정에 따른 재동의다 — 화면 문구가 달라진다. */
    @SerializedName("has_prior_consent") val hasPriorConsent: Boolean = false,
    @SerializedName("policy_version") val policyVersion: String = "1",
)

data class AppVersionResponse(
    val platform: String = "android",
    @SerializedName("min_supported_version") val minSupportedVersion: Int = 1,
    @SerializedName("latest_version") val latestVersion: Int = 1,
    @SerializedName("store_url") val storeUrl: String = "",
    /**
     * 날씨 출처 줄(약관 및 개인정보 처리 동의 화면)을 켜는 서버 신호(불투명 토큰). 정확히 `"kma_jma_nws"` 일 때만 줄을 그린다
     * (`showsWeatherAttribution`, `ui/editor/AlarmRandomPromptSettings.kt`). 필드가 없는 옛 서버는 null 이다.
     */
    @SerializedName("weather_attribution") val weatherAttribution: String? = null,
    /** 무료 계정의 목록 끝 배너 광고 스위치(백엔드 `lib/banner-ads.ts`). 필드가 없는 옛 서버는 false — 배너를 요청하지 않는다. */
    @SerializedName("banner_ads") val bannerAds: Boolean = false,
)

interface AuthApi {
    /** 설치 식별자로 세션을 받는다(인증 없음). 없던 설치면 서버가 익명 계정을 만든다. */
    @POST("auth/install")
    suspend fun install(@Body request: InstallRequest): InstallResponse

    /**
     * 옛 로그인 계정을 이 설치의 익명 계정으로 바꾼다(앱 JWT 필요). 409 `INSTALL_ALREADY_LINKED`·400 `INSTALL_ID_INVALID` 면
     * 부르는 쪽이 [install] 로 새 계정을 받는다.
     */
    @POST("auth/install/adopt")
    suspend fun adoptInstall(
        @Header("Authorization") authorization: String,
        @Body request: InstallRequest,
    ): AuthTokenResponse

    @GET("auth/me")
    suspend fun me(@Header("Authorization") authorization: String): AuthMeResponse

    @PATCH("user/me")
    suspend fun updateProfile(
        @Header("Authorization") authorization: String,
        @Body request: UpdateProfileRequest,
    ): UpdateProfileResponse


    @POST("user/me/deletion")
    suspend fun requestAccountDeletion(
        @Header("Authorization") authorization: String,
    ): AccountDeletionResponse

    @GET("user/consents/status")
    suspend fun consentStatus(@Header("Authorization") authorization: String): ConsentStatusResponse

    @GET("user/consents")
    suspend fun listConsents(@Header("Authorization") authorization: String): ConsentListResponse

    @POST("user/consents")
    suspend fun recordConsents(
        @Header("Authorization") authorization: String,
        @Body request: RecordConsentsRequest,
    ): RecordConsentsResponse

    @GET("app/version")
    suspend fun appVersion(@Query("platform") platform: String = "android"): AppVersionResponse
}
