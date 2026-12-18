package com.alarmtalk.app.data

import android.content.Context
import androidx.annotation.RawRes
import androidx.annotation.StringRes
import com.alarmtalk.app.R
import com.alarmtalk.app.network.StockClip
import com.alarmtalk.app.network.VoiceProfile

/**
 * 백엔드 migration 43(system-stock-voices)에서 시드되는 시스템 스톡 보이스의
 * 고정 UUID prefix. 서버 응답이 전체 목록의 권위이며, 클라이언트는 첫 응답 전 카탈로그와
 * 오프라인 판정(무료 다운그레이드 시 로컬 알람 보존 등)에 이 값을 쓴다.
 */
const val SYSTEM_VOICE_ID_PREFIX = "70000000-0000-4000-9000-"

/**
 * 첫 서버 응답 전에도 즉시 그릴 수 있는 기본 목소리 카탈로그.
 *

 * ⚠ **표시 이름 '애니' 와 파일명 `narin` 이 다르다**(2026-09-03). 파일명·내부 식별자는
 *   일부러 바꾸지 않았다 — '애니' 를 그대로 쓰면 `voice_greeting_애니_ko` 처럼 한글
 *   리소스명이 되거나 `ani` 로 줄여야 하는데, 그 낱말은 코드 곳곳의 '애니메이션'
 *   (`애니메이션이 끝난 뒤`, `TimeWheelSettle` 등)과 검색에서 뒤섞인다.
 *   표시 이름은 제품이 정하고 식별자는 안정적으로 둔다.
 *
 * 개인 목소리는 절대 넣지 않는다. 서버 `GET /voice` 성공 응답이 오면 이 목록은
 * 전체 응답으로 교체된다. 백엔드 system-stock-voices 시드를 바꾸면 이 목록도 함께 맞춘다.
 */
fun bundledSystemVoiceProfiles(): List<VoiceProfile> =
    BundledSystemVoices.map { VoiceProfile(id = it.id, name = it.seedName, status = "ready", isSystem = true) }

/**
 * 기본(시스템) 목소리 한 칸 — 앱에 내장한 것의 **유일한 표**. 카탈로그([bundledSystemVoiceProfiles])·화면 이름
 * ([systemVoiceDisplayName])·내장 인사말([bundledSystemGreetingRes])·랜딩 미리듣기(`LandingScreen`)가 모두 이걸 읽는다.
 * 예전에는 네 id 를 세 함수와 랜딩이 각자 적었다.
 *
 * @property seedName 서버 시드의 저장 이름(한국어) — 첫 응답 전 카탈로그에 그대로 싣는다. 화면에는 [nameRes] 를 쓴다.
 * @property greetingKo 내장 인사말(res/raw) — 언어별 셋.
 * @property landingPreviewClip 랜딩 미리듣기의 한마디(`res/raw/landing_preview_<목소리>.mp3`).
 */
internal data class BundledSystemVoice(
    val id: String,
    val seedName: String,
    @StringRes val nameRes: Int,
    @RawRes val greetingKo: Int,
    @RawRes val greetingEn: Int,
    @RawRes val greetingJa: Int,
    @RawRes val landingPreviewClip: Int,
) {
    @RawRes
    fun greetingRes(appLanguage: String): Int = when (appVoiceLanguageOf(appLanguage)) {
        "en" -> greetingEn
        "ja" -> greetingJa
        else -> greetingKo
    }
}

/** 순서는 시우·미나·도현·애니 — 카탈로그·랜딩이 이 순서로 그린다. 백엔드 system-stock-voices 시드와 맞춘다. */
internal val BundledSystemVoices: List<BundledSystemVoice> = listOf(
    BundledSystemVoice(
        id = SYSTEM_VOICE_ID_PREFIX + "000000000101",
        seedName = "시우",
        nameRes = R.string.system_voice_name_siwoo,
        greetingKo = R.raw.voice_greeting_siwoo_ko,
        greetingEn = R.raw.voice_greeting_siwoo_en,
        greetingJa = R.raw.voice_greeting_siwoo_ja,
        landingPreviewClip = R.raw.landing_preview_siwoo,
    ),
    BundledSystemVoice(
        id = SYSTEM_VOICE_ID_PREFIX + "000000000102",
        seedName = "미나",
        nameRes = R.string.system_voice_name_mina,
        greetingKo = R.raw.voice_greeting_mina_ko,
        greetingEn = R.raw.voice_greeting_mina_en,
        greetingJa = R.raw.voice_greeting_mina_ja,
        landingPreviewClip = R.raw.landing_preview_mina,
    ),
    BundledSystemVoice(
        id = SYSTEM_VOICE_ID_PREFIX + "000000000103",
        seedName = "도현",
        nameRes = R.string.system_voice_name_dohyun,
        greetingKo = R.raw.voice_greeting_dohyun_ko,
        greetingEn = R.raw.voice_greeting_dohyun_en,
        greetingJa = R.raw.voice_greeting_dohyun_ja,
        landingPreviewClip = R.raw.landing_preview_dohyun,
    ),
    // 표시 이름 '애니' · 파일명 `narin` — 위 주석 참조.
    BundledSystemVoice(
        id = SYSTEM_VOICE_ID_PREFIX + "000000000104",
        seedName = "애니",
        nameRes = R.string.system_voice_name_aeni,
        greetingKo = R.raw.voice_greeting_narin_ko,
        greetingEn = R.raw.voice_greeting_narin_en,
        greetingJa = R.raw.voice_greeting_narin_ja,
        landingPreviewClip = R.raw.landing_preview_narin,
    ),
)

/** 시스템 제공(스톡) 보이스 id 인지 — 무료 플랜에서도 사용할 수 있다. */
fun isSystemVoiceId(id: String?): Boolean = id?.startsWith(SYSTEM_VOICE_ID_PREFIX) == true

/**
 * 유료 목소리를 못 쓰게 된 알람이 넘어갈 **대체 기본 목소리 — 미나**. 대체는 전부 이 하나다:
 * 무료 잠금 · 울릴 때 대체 · 목소리를 **잃은** 알람(삭제 · 제자리 교체된 직접 입력) · 업데이트로 내
 * 알람이 된 받은 알람(`AlarmDatabase` 27→28). 알람이 이미 기본 목소리면 그 목소리를 그대로 둔다
 * ([pickDefaultSystemVoiceId]).
 *
 * 2026-09-29 사용자 결정 — "삭제했거나 공유가 해제된 알람은 기본 목소리로, 미나로 해 그냥", 이어서
 * "미나로 통일도 해". 그전 무료 잠금은 **마지막에 쓴 기본 목소리**를 골라, 같은 계정의 알람이 경로마다
 * 다른 목소리로 바뀌었다. 기억값을 보지 말 것 — 한 목소리로 정해 둔다.
 * 규칙: `docs/spec/billing-lifecycle.md` 「목소리를 못 쓰게 되면」. iOS 짝은 `substituteSystemVoiceID`.
 */
const val SUBSTITUTE_SYSTEM_VOICE_ID = SYSTEM_VOICE_ID_PREFIX + "000000000102"

/**
 * **직접 입력 문구로 합성한 음성 알람인가** — 서버 `messages.category = 'custom'` 의 로컬 짝.
 *
 * 제자리 목소리 교체는 프리셋(버킷) 알람을 **같은 message id 로 재렌더해 살리고**, 다시 만들 수
 * 없는 직접 입력만 내린다. 그래서 이 판정식을 넓히면 되돌릴 수 없이 프리셋 알람까지 벗긴다.
 * 판정 축은 CLAUDE.md 의 `!voiceRandomPrompt && 버킷 아님` 규약 그대로다. iOS 짝은
 * `LocalAlarmRecord.usesCustomMessageVoice` — **둘은 철자까지 같아야 한다.**
 */
fun AlarmEntity.usesCustomMessageVoice(): Boolean =
    !voiceRandomPrompt &&
        bucketId.isNullOrBlank() &&
        // ⚠ **`voiceCategory == "custom"` 만 보면 안 된다.** 버킷이 붙으면
        // `voiceRandomPrompt` 가 꺼지고 `activeVoiceCategory()` 가 "custom" 을 돌려주므로
        // (CLAUDE.md 「버킷이 붙으면…」), 버킷 없이 프리셋 클립 하나만 물린 **옛 행**은
        // 세 값이 직접 입력과 똑같아 보인다. 그 행은 캐시 키가 `stock_<messageId>` 라서
        // 갈라진다 — 직접 입력의 캐시 키는 문구 해시라 이 접두가 붙지 않는다.
        audioCacheKey?.startsWith(AlarmAudioStore.STOCK_CACHE_KEY_PREFIX) != true &&
        (voiceCategory == null || voiceCategory == "custom")

fun AlarmDraft.usesFreeSystemVoiceAlarm(): Boolean =
    usesFreeSystemVoiceAlarm(
        playMode = playMode,
        voiceSource = voiceSource,
        voiceProfileId = voiceProfileId,
        localAudioUri = localAudioUri,
    )

fun AlarmEntity.usesFreeSystemVoiceAlarm(): Boolean =
    usesFreeSystemVoiceAlarm(
        playMode = playMode,
        voiceSource = voiceSource,
        voiceProfileId = voiceProfileId,
        localAudioUri = localAudioUri,
    )

private fun usesFreeSystemVoiceAlarm(
    playMode: String,
    voiceSource: String,
    voiceProfileId: String?,
    localAudioUri: String?,
): Boolean {
    if (playMode == AlarmPlayModes.ALARM_ONLY) return false
    // **직접 녹음은 유료 기능이 아니다**(2026-08-12 확정). 내 폰에 있는 파일을 그대로
    // 재생하는 것이라 서버 자산을 하나도 쓰지 않는다 — 클론 목소리·서버 생성 클립과 다르다.
    //
    // ⚠ 예전에는 여기서 `voiceSource == LOCAL_AUDIO` 를 곧바로 false 로 떨어뜨렸고, 이
    // 함수를 보는 **세 게이트가 전부** 막혔다: 저장(`voiceAlarmAllowed`), 무료 강등
    // 잠금(`lockPaidAlarmTalks`), 울림 강등(`ringTimePaidVoiceUnusable`).
    // 그래서 무료 사용자는 녹음을 다 해 놓고 저장 단계에서 거절당했다.
    //
    // `localAudioUri` 를 함께 보는 이유: `degradeMatchingLocalOwnedVoiceAlarms` 가 강등
    // 표식으로 `voiceSource=LOCAL_AUDIO + localAudioUri=null` 을 남기므로, 그 빈 껍데기를
    // '녹음' 으로 오인하면 안 된다.
    if (voiceSource == VoiceSources.LOCAL_AUDIO) return !localAudioUri.isNullOrBlank()
    // **기본(시스템) 목소리 알람은 무엇을 말하든 무료다**(2026-10-26, `docs/spec/voice-and-message.md` §8). 무료도 기본 목소리
    // 직접 입력을 월 3회 만들고, 이미 만든 기본 목소리 결과는 등급이 바뀌어도 계속 쓴다. 서버도 같다 — 알람 저장은 시스템
    // 목소리를 무료로 받고(`alarm-mutation.ts` 의 `usesOnlySystemStockVoice`), 오디오 라우트는 시스템 목소리 문구를 누구에게나
    // 준다. 예전에는 스톡 클립·프리셋만 무료로 보고 직접 입력 결과는 유료로 읽어, 무료가 만든 직접 입력 알람이 저장에서 막히고
    // 울릴 때 강등됐다. 유료 판정은 **등록(클론) 목소리**에만 남는다.
    return isSystemVoiceId(voiceProfileId)
}

/**
 * 스톡 클립 카테고리. greeting 은 목소리 창에서 "이 목소리 들어보기" 샘플 전용이라
 * 알람 에디터의 기본 제공 음성 목록에서는 제외한다.
 */
const val STOCK_GREETING_CATEGORY = "greeting"

/** 앱에 내장한 raw 리소스의 재생 주소(`android.resource://패키지/id`) — 파일 주소처럼 `MediaPlayer`·알람 행에 넘긴다. */
internal fun android.content.Context.rawResUri(@androidx.annotation.RawRes resId: Int): String =
    "android.resource://$packageName/$resId"

/**
 * 기본(시스템) 목소리 인사말 샘플은 앱에 내장한다(res/raw, 4보이스 × ko/en/ja) —
 * 온보딩·기본 목소리 선택 미리듣기가 스톡 매니페스트 로딩/네트워크에 의존해
 * '눌러도 아무 소리 안 남'이 되지 않도록 즉시·오프라인 재생한다. 내장본은 서버
 * 스톡 greeting(2026-07-19 확정 대사)과 동일 발화. 새 시스템 보이스가 추가되면
 * null 을 돌려 호출자가 기존 스톡 클립 다운로드 경로로 폴백한다.
 */
fun bundledSystemGreetingRes(voiceProfileId: String?, appLanguage: String): Int? =
    BundledSystemVoices.firstOrNull { it.id == voiceProfileId }?.greetingRes(appLanguage)

/**
 * 미리듣기용 greeting 스톡 클립 선택의 단일 출처. greeting 은 보이스당 3개 언어(ko/en/ja)가
 * 있고 서버 /tts/stock-clips 는 language ASC 정렬이라, 언어 필터 없이 firstOrNull 을 쓰면
 * 항상 영어(en)가 잡힌다. 반드시 앱 언어(appVoiceLanguageOf)로 고르고,
 * 앱 언어 클립이 없으면 ko → 아무 greeting → 그 보이스의 아무 클립 순으로 폴백한다.
 */
fun greetingStockClipFor(
    clips: List<StockClip>,
    voiceProfileId: String,
    appLanguage: String,
): StockClip? {
    val greetings = clips.filter {
        it.voiceProfileId == voiceProfileId && it.category == STOCK_GREETING_CATEGORY
    }
    return greetings.firstOrNull { (it.language ?: "ko") == appLanguage }
        ?: greetings.firstOrNull { (it.language ?: "ko") == "ko" }
        ?: greetings.firstOrNull()
        ?: clips.firstOrNull { it.voiceProfileId == voiceProfileId }
}

/** 저장 이름을 바꾸지 않고 기본 목소리 id에 맞는 화면 이름만 고른다. */
fun systemVoiceDisplayName(context: Context, id: String?, fallback: String): String =
    BundledSystemVoices.firstOrNull { it.id == id }?.let { context.getString(it.nameRes) } ?: fallback
