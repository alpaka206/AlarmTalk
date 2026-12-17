package com.alarmtalk.app

import com.alarmtalk.app.data.AlarmEntity
import com.alarmtalk.app.data.AlarmOrigins
import com.alarmtalk.app.data.AlarmPlayModes
import com.alarmtalk.app.data.AlarmStates
import com.alarmtalk.app.data.CHEER_BUCKET_ID
import com.alarmtalk.app.data.AlarmSyncStates
import com.alarmtalk.app.data.DefaultAlarmSounds
import com.alarmtalk.app.data.FORTUNE_BUCKET_ID
import com.alarmtalk.app.data.SAJU_FORTUNE_CATEGORY
import com.alarmtalk.app.data.SajuFortune
import com.alarmtalk.app.data.SnoozeRepeatLimits
import com.alarmtalk.app.data.VibrationPatterns
import com.alarmtalk.app.data.VoiceSources
import com.alarmtalk.app.data.bucketVariantIndex
import com.alarmtalk.app.data.cloneContentSupplementTheme
import com.alarmtalk.app.data.encodeBucketClipKeys
import com.alarmtalk.app.data.fortuneThemeIndex
import com.alarmtalk.app.data.hasCompleteSajuFortuneSet
import com.alarmtalk.app.data.stockCategoryForBucket
import com.alarmtalk.app.network.StockClip
import com.alarmtalk.app.sync.StockClipLanguageRebinder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.LocalDate
import java.time.ZoneId

/**
 * 사주 운세 묶음(`fortune_v2`)을 **언제 묶고, 묶은 알람은 어떻게 고르는가**(스펙 voice-and-message §5-1 「운세 — 사주 일진」).
 *
 * 옛 앱은 `fortune_v2` 를 몰라 옛 운세 5개를 계속 쓴다. 새 앱은 그 목소리·언어의 사주 묶음 20개가 빠짐없이 있을 때만
 * 그것을 묶고(알람의 bucketId 는 그대로 `fortune`), 묶은 클립이 20개면 일진으로 고른다.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SajuFortuneBindingTest {

    // 기본 목소리 id 는 `SYSTEM_VOICE_ID_PREFIX` 로 시작한다.
    private val voice = "70000000-0000-4000-9000-000000000002"

    private fun clip(category: String, variant: Int, voiceId: String = voice, language: String = "ko") = StockClip(
        messageId = "$category-$variant-$voiceId-$language",
        voiceProfileId = voiceId,
        category = category,
        language = language,
        variant = variant,
        text = "t$variant",
        audioUrl = "r2://x",
    )

    private val oldFortune = (0 until 5).map { clip(FORTUNE_BUCKET_ID, it) }
    private val sajuFortune = (0 until SajuFortune.VARIANT_COUNT).map { clip(SAJU_FORTUNE_CATEGORY, it) }

    @Test
    fun bindsSajuSetOnlyWhenAllTwentyArePresent() {
        assertEquals(SAJU_FORTUNE_CATEGORY, stockCategoryForBucket(FORTUNE_BUCKET_ID, oldFortune + sajuFortune, voice, "ko"))
        // 하나라도 빠지면 옛 운세 — 자리 번호가 곧 십신이라 빠진 묶음은 뒤 자리가 밀린다.
        val missingOne = oldFortune + sajuFortune.filterNot { it.variant == 7 }
        assertEquals(FORTUNE_BUCKET_ID, stockCategoryForBucket(FORTUNE_BUCKET_ID, missingOne, voice, "ko"))
        // 다른 언어·다른 목소리의 묶음은 세지 않는다.
        assertFalse(hasCompleteSajuFortuneSet(oldFortune + sajuFortune, voice, "en"))
        assertFalse(hasCompleteSajuFortuneSet(oldFortune + sajuFortune, "clone-1", "ko"))
        // 다른 테마는 그대로다.
        assertEquals("cheer", stockCategoryForBucket("cheer", oldFortune + sajuFortune, voice, "ko"))
    }

    @Test
    fun twentyBoundClipsPickByDayPillar_fiveKeepTheOldHash() {
        val fireAt = LocalDate.parse("2026-11-30").atTime(7, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val saju = alarm(clipKeys = (0 until 20).map { "stock_s$it" }, fireAtMillis = fireAt)
        assertEquals(
            SajuFortune.variantIndex("1994-03-02", "05:30~07:30", LocalDate.parse("2026-11-30")),
            saju.bucketVariantIndex(),
        )
        val old = alarm(clipKeys = (0 until 5).map { "stock_o$it" }, fireAtMillis = fireAt)
        assertEquals(
            fortuneThemeIndex("여성", "1994-03-02", "05:30~07:30", "2026-11-30", 5),
            old.bucketVariantIndex(),
        )
        // 생일을 못 읽으면 20개를 묶었어도 옛 셈으로 떨어진다(소리는 언제나 난다).
        val noBirth = alarm(clipKeys = (0 until 20).map { "stock_s$it" }, fireAtMillis = fireAt, birthDate = null)
        assertEquals(fortuneThemeIndex("여성", null, "05:30~07:30", "2026-11-30", 20), noBirth.bucketVariantIndex())
    }

    @Test
    fun oldFortuneAlarmsUpgradeAfterTheUpdate() {
        val clips = oldFortune + sajuFortune
        val old = alarm(clipKeys = oldFortune.map { "stock_${it.messageId}" })
        assertTrue(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(old, clips, "ko"))
        val live = clips.map { "stock_${it.messageId}" }.toSet()
        assertTrue(StockClipLanguageRebinder.shouldRebind(old, "ko", live, clips, expectedVariants = null))
        // 이미 사주 묶음을 문 알람·묶음이 덜 된 목소리·다른 테마·알람 전용은 건드리지 않는다.
        val upgraded = alarm(clipKeys = sajuFortune.map { "stock_${it.messageId}" })
        assertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(upgraded, clips, "ko"))
        assertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(old, oldFortune, "ko"))
        assertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(old.copy(bucketId = "cheer"), clips, "ko"))
        assertFalse(
            StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(old.copy(playMode = AlarmPlayModes.ALARM_ONLY), clips, "ko"),
        )
    }

    @Test
    fun newWeatherAndMedicationSetsReplaceTheOldOnesAfterTheUpdate() {
        val oldWeather = (0 until 9).map { clip("weather", it) }
        val newWeather = (0 until 9).map { clip("weather_v2", it) }
        val clips = oldWeather + newWeather + (0 until 2).map { clip("medication", it) } + (0 until 2).map { clip("medication_v2", it) }
        assertEquals("weather_v2", stockCategoryForBucket("weather", clips, voice, "ko"))
        assertEquals("medication_v2", stockCategoryForBucket("medication", clips, voice, "ko"))
        // 새 날씨가 하나라도 빠지면 옛 날씨 — 자리가 곧 날씨 조건이다.
        assertEquals("weather", stockCategoryForBucket("weather", oldWeather + newWeather.dropLast(1), voice, "ko"))
        // 옛 날씨를 문 알람은 갈아타고(크기가 같아도 키로 가른다), 새 날씨를 문 알람은 그대로다.
        val weatherAlarm = alarm(clipKeys = oldWeather.map { "stock_${it.messageId}" }).copy(bucketId = "weather")
        assertTrue(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(weatherAlarm, clips, "ko"))
        val upgraded = weatherAlarm.copy(bucketClipKeysJson = encodeBucketClipKeys(newWeather.map { "stock_${it.messageId}" }))
        assertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(upgraded, clips, "ko"))
        // 새 묶음이 없는 환경(공개 전·옛 서버)에서는 아무것도 하지 않는다.
        assertFalse(StockClipLanguageRebinder.needsUpdatedStockSetUpgrade(weatherAlarm, oldWeather, "ko"))
    }

    @Test
    fun cloneFortuneSavesAskForTheSajuSupplement() {
        val clone = alarm(clipKeys = emptyList(), voiceId = "clone-1")
        assertEquals(FORTUNE_BUCKET_ID, cloneContentSupplementTheme(clone, previous = null))
        assertEquals("cheer", cloneContentSupplementTheme(clone.copy(bucketId = "cheer"), previous = null))
        assertTrue(cloneContentSupplementTheme(clone.copy(bucketId = "cheer"), previous = null) == CHEER_BUCKET_ID)
        assertFalse(cloneContentSupplementTheme(clone, previous = null) == CHEER_BUCKET_ID)
        // 테마·목소리가 그대로인 저장(시각만 고침)은 다시 묻지 않는다. 기본 목소리·날씨는 보충이 없다.
        assertNull(cloneContentSupplementTheme(clone, previous = clone))
        assertNull(cloneContentSupplementTheme(alarm(clipKeys = emptyList()), previous = null))
        assertNull(cloneContentSupplementTheme(clone.copy(bucketId = "weather"), previous = null))
    }

    private fun alarm(
        clipKeys: List<String>,
        fireAtMillis: Long = 0L,
        birthDate: String? = "1994-03-02",
        voiceId: String = voice,
    ) = AlarmEntity(
        id = "a",
        label = "fortune",
        hour = 7,
        minute = 0,
        fireAtMillis = fireAtMillis,
        repeatDaysMask = 0,
        holidayOff = false,
        snoozeEnabled = true,
        snoozeMinutes = 5,
        snoozeRepeatLimit = SnoozeRepeatLimits.THREE,
        snoozeCount = 0,
        vibrationPattern = VibrationPatterns.DEFAULT,
        playMode = AlarmPlayModes.VOICE_ONLY,
        defaultAlarmSoundId = DefaultAlarmSounds.BUNDLED_DEFAULT,
        localAudioUri = "file://clip0.mp3",
        audioCacheKey = clipKeys.firstOrNull(),
        rawAudioUri = "r2://clip0.mp3",
        voiceSource = VoiceSources.TTS_PROFILE,
        voiceProfileId = voiceId,
        voiceListenerTitle = null,
        voiceText = "운세",
        voiceCategory = "custom",
        voiceLanguage = "ko",
        voiceRandomPrompt = false,
        voiceRandomContext = "wake_fortune",
        voiceWeatherCountry = null,
        voiceWeatherCity = null,
        voiceFortuneGender = "여성",
        voiceFortuneBirthDate = birthDate,
        voiceFortuneBirthTime = "05:30~07:30",
        dynamicVoicePreparedForFireAtMillis = null,
        voiceRepeat = true,
        voiceVolumePercent = 100,
        ttsMessageId = clipKeys.firstOrNull()?.removePrefix("stock_"),
        bucketId = FORTUNE_BUCKET_ID,
        bucketClipKeysJson = encodeBucketClipKeys(clipKeys),
        remoteAlarmId = null,
        lastSyncedAtMillis = null,
        syncState = AlarmSyncStates.LOCAL_ONLY,
        origin = AlarmOrigins.LOCAL_OWNED,
        alarmVolumePercent = 100,
        alarmSoundUri = null,
        alarmSoundLabel = null,
        enabled = true,
        state = AlarmStates.SCHEDULED,
        createdAtMillis = 0L,
        updatedAtMillis = 0L,
    )
}
