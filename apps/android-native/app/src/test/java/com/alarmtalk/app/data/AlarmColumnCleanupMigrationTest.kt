package com.alarmtalk.app.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import java.lang.reflect.Modifier
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **Room 31→32 — 아무도 읽지 않는 `alarms` 칸 여섯을 지운다**(`AlarmDatabase.MIGRATION_31_32`).
 *
 * 틀리면 업데이트한 모든 사용자의 앱이 켜자마자 죽거나 알람이 사라진다(파괴적 폴백이 없다). 그래서 v31 파일 DB 를
 * **Room 이 만들던 CREATE 문 그대로** 세우고, 실제 등록(`AlarmDatabase.build`)으로 열어 Room 의 스키마 검증까지
 * 통과하는지 본다. 남는 칸은 **전부 그대로**여야 하고, 열은 **이름으로** 옮긴다(열 순서가 다른 기기).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlarmColumnCleanupMigrationTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val dbName = "alarm-column-cleanup-31-32.db"

    @Before
    fun setUp() {
        context.deleteDatabase(dbName)
    }

    @After
    fun tearDown() {
        context.deleteDatabase(dbName)
    }

    @Test
    fun `31에서 32로 올리면 남는 칸은 전부 그대로이고 지운 칸은 표에 없다`() {
        val rows = listOf(fullAlarm("a-1"), fullAlarm("a-2").copy(enabled = false, cheerMode = null, ownerUserId = null))
        createV31Database(V31_ALARMS_CREATE, rows)

        val migrated = openWithRealRegistration()

        assertEquals(rows.associateBy { it.id }, migrated)
        SQLiteDatabase.openDatabase(context.getDatabasePath(dbName).path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
            assertEquals(32, db.version)
            val columns = db.rawQuery("PRAGMA table_info(alarms)", null).use { cursor ->
                buildSet { while (cursor.moveToNext()) add(cursor.getString(cursor.getColumnIndexOrThrow("name"))) }
            }
            assertTrue("지운 칸이 남았다: ${columns intersect DROPPED_COLUMNS}", (columns intersect DROPPED_COLUMNS).isEmpty())
        }
    }

    @Test
    fun `열 순서가 다른 기기에서도 이름으로 옮긴다`() {
        val row = fullAlarm("a-1")
        createV31Database(reversedColumns(V31_ALARMS_CREATE), listOf(row))

        assertEquals(row, openWithRealRegistration().getValue(row.id))
    }

    // ── 도우미 ────────────────────────────────────────────────────────────

    private fun openWithRealRegistration(): Map<String, AlarmEntity> {
        val database = AlarmDatabase.build(context, dbName)
        return try {
            runBlocking { database.alarmDao().getAllAlarms() }.associateBy { it.id }
        } finally {
            database.close()
        }
    }

    /** v31 파일 DB — 세 표와 Room 의 신원 표, `user_version = 31`. */
    private fun createV31Database(alarmsCreate: String, rows: List<AlarmEntity>) {
        val file = context.getDatabasePath(dbName)
        file.parentFile?.mkdirs()
        SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
            db.execSQL(alarmsCreate)
            db.execSQL(V31_HOLIDAY_DATES_CREATE)
            db.execSQL(V31_USAGE_EVENTS_CREATE)
            db.execSQL("CREATE TABLE IF NOT EXISTS room_master_table (id INTEGER PRIMARY KEY,identity_hash TEXT)")
            db.execSQL("INSERT OR REPLACE INTO room_master_table (id,identity_hash) VALUES(42, '$V31_IDENTITY_HASH')")
            for (row in rows) db.insertOrThrow("alarms", null, row.toV31Values())
            db.version = 31
        }
    }

    /** 엔티티의 모든 칸 + 32 가 지우는 칸(서버에 올라간 행처럼 채운다). 열 이름은 필드 이름이다(Room 기본값). */
    private fun AlarmEntity.toV31Values(): ContentValues = ContentValues().apply {
        for (field in AlarmEntity::class.java.declaredFields) {
            if (Modifier.isStatic(field.modifiers) || field.isSynthetic) continue
            field.isAccessible = true
            when (val value = field.get(this@toV31Values)) {
                null -> putNull(field.name)
                is String -> put(field.name, value)
                is Int -> put(field.name, value)
                is Long -> put(field.name, value)
                is Boolean -> put(field.name, if (value) 1 else 0)
                else -> error("모르는 칸 타입: ${field.name}=${value::class.java}")
            }
        }
        put("remoteAlarmId", "server-$id")
        put("lastSyncedAtMillis", 1_699_997_000_000L)
        put("syncState", "synced")
        put("origin", "local_owned")
        put("targetDate", "2026-11-01")
        put("targetTimezone", "Asia/Seoul")
    }

    /** 칸을 **전부** 채운 알람 — 하나라도 비우면 '그대로 옮겨졌는가' 를 그 칸에서 못 본다. */
    private fun fullAlarm(id: String) = AlarmEntity(
        id = id,
        label = "출근",
        hour = 6,
        minute = 45,
        fireAtMillis = 1_700_000_000_000L,
        repeatDaysMask = 0b0111110,
        holidayOff = true,
        snoozeEnabled = true,
        snoozeMinutes = 7,
        snoozeRepeatLimit = SnoozeRepeatLimits.FIVE,
        snoozeCount = 1,
        vibrationPattern = "heartbeat",
        playMode = AlarmPlayModes.VOICE_ONLY,
        defaultAlarmSoundId = DefaultAlarmSounds.BUNDLED_DEFAULT,
        localAudioUri = "file:///audio/stock_clone-cheer-0.mp3",
        audioCacheKey = "stock_clone-cheer-0",
        rawAudioUri = "https://cdn.example.test/clone-cheer-0.mp3",
        voiceSource = VoiceSources.TTS_PROFILE,
        voiceProfileId = "clone-1",
        voiceListenerTitle = "우리 딸",
        voiceText = "힘내",
        voiceCategory = "custom",
        voiceLanguage = "ko",
        voiceRandomPrompt = false,
        voiceRandomContext = "cheer",
        voiceWeatherCountry = "KR",
        voiceWeatherCity = "서울",
        voiceFortuneGender = "female",
        voiceFortuneBirthDate = "1995-05-19",
        voiceFortuneBirthTime = "07:30",
        dynamicVoicePreparedForFireAtMillis = 1_699_999_000_000L,
        voiceRepeat = true,
        voiceVolumePercent = 80,
        ttsMessageId = "clone-cheer-0",
        bucketId = "cheer",
        bucketRotationIndex = 2,
        bucketClipKeysJson = "[\"stock_clone-cheer-0\",\"stock_clone-cheer-1\"]",
        bucketClipTextsJson = "[\"힘내\",\"잘했어\"]",
        contextVariantIndex = 1,
        contextResolvedAtMillis = 1_699_998_000_000L,
        alarmVolumePercent = 60,
        alarmSoundUri = "content://media/internal/audio/media/12",
        alarmSoundLabel = "Morning",
        alarmSoundEnabled = false,
        enabled = true,
        state = AlarmStates.SCHEDULED,
        createdAtMillis = 1_690_000_000_000L,
        updatedAtMillis = 1_699_990_000_000L,
        preLockPlayMode = AlarmPlayModes.VOICE_ONLY,
        preLockVoiceJson = "{\"voiceProfileId\":\"clone-1\"}",
        ownerUserId = "user-1",
        cheerMode = "pinned",
        cheerPinnedContentId = "cheer_v2_05",
        cheerHistoryJson = "[\"cheer_v2_01\"]",
        cheerSelectionJson = "{\"contentId\":\"cheer_v2_05\"}",
    )

    /** 같은 열 정의를 거꾸로 늘어놓은 CREATE 문(PRIMARY KEY 절은 끝에 둔다). */
    private fun reversedColumns(create: String): String {
        val open = create.indexOf('(')
        val primaryKey = create.lastIndexOf(", PRIMARY KEY")
        val columns = create.substring(open + 1, primaryKey).split(", `").map { if (it.startsWith("`")) it else "`$it" }
        return create.substring(0, open + 1) + columns.reversed().joinToString(", ") + create.substring(primaryKey)
    }

    private companion object {
        val DROPPED_COLUMNS = setOf("remoteAlarmId", "lastSyncedAtMillis", "syncState", "origin", "targetDate", "targetTimezone")

        /** Room 이 v31 에서 만들던 그대로(`AlarmDatabase_Impl.createAllTables`). 인덱스는 없다. */
        const val V31_ALARMS_CREATE =
            "CREATE TABLE IF NOT EXISTS `alarms` (`id` TEXT NOT NULL, `label` TEXT NOT NULL, " +
                "`hour` INTEGER NOT NULL, `minute` INTEGER NOT NULL, `fireAtMillis` INTEGER NOT NULL, " +
                "`repeatDaysMask` INTEGER NOT NULL, `holidayOff` INTEGER NOT NULL, `snoozeEnabled` INTEGER NOT NULL, " +
                "`snoozeMinutes` INTEGER NOT NULL, `snoozeRepeatLimit` INTEGER NOT NULL, " +
                "`snoozeCount` INTEGER NOT NULL, `vibrationPattern` TEXT NOT NULL, `playMode` TEXT NOT NULL, " +
                "`defaultAlarmSoundId` TEXT NOT NULL, `localAudioUri` TEXT, `audioCacheKey` TEXT, " +
                "`rawAudioUri` TEXT, `voiceSource` TEXT NOT NULL, `voiceProfileId` TEXT, `voiceListenerTitle` TEXT, " +
                "`voiceText` TEXT, `voiceCategory` TEXT, `voiceLanguage` TEXT, `voiceRandomPrompt` INTEGER NOT NULL, " +
                "`voiceRandomContext` TEXT, `voiceWeatherCountry` TEXT, `voiceWeatherCity` TEXT, " +
                "`voiceFortuneGender` TEXT, `voiceFortuneBirthDate` TEXT, `voiceFortuneBirthTime` TEXT, " +
                "`dynamicVoicePreparedForFireAtMillis` INTEGER, `voiceRepeat` INTEGER NOT NULL, " +
                "`voiceVolumePercent` INTEGER NOT NULL, `ttsMessageId` TEXT, `bucketId` TEXT, " +
                "`bucketRotationIndex` INTEGER NOT NULL, `bucketClipKeysJson` TEXT, `bucketClipTextsJson` TEXT, " +
                "`contextVariantIndex` INTEGER, `contextResolvedAtMillis` INTEGER, `remoteAlarmId` TEXT, " +
                "`lastSyncedAtMillis` INTEGER, `syncState` TEXT NOT NULL, `origin` TEXT NOT NULL, " +
                "`alarmVolumePercent` INTEGER NOT NULL, `alarmSoundUri` TEXT, `alarmSoundLabel` TEXT, " +
                "`alarmSoundEnabled` INTEGER NOT NULL, `enabled` INTEGER NOT NULL, `state` TEXT NOT NULL, " +
                "`createdAtMillis` INTEGER NOT NULL, `updatedAtMillis` INTEGER NOT NULL, `preLockPlayMode` TEXT, " +
                "`preLockVoiceJson` TEXT, `ownerUserId` TEXT, `cheerMode` TEXT, `cheerPinnedContentId` TEXT, " +
                "`cheerHistoryJson` TEXT, `cheerSelectionJson` TEXT, `targetDate` TEXT, `targetTimezone` TEXT, " +
                "PRIMARY KEY(`id`))"

        const val V31_HOLIDAY_DATES_CREATE =
            "CREATE TABLE IF NOT EXISTS `holiday_dates` (`countryCode` TEXT NOT NULL, " +
                "`regionCode` TEXT NOT NULL, `epochDay` INTEGER NOT NULL, `localDate` TEXT NOT NULL, " +
                "`name` TEXT NOT NULL, `source` TEXT NOT NULL, `updatedAtMillis` INTEGER NOT NULL, " +
                "PRIMARY KEY(`countryCode`, `regionCode`, `epochDay`))"

        const val V31_USAGE_EVENTS_CREATE =
            "CREATE TABLE IF NOT EXISTS `usage_events` (`id` TEXT NOT NULL, `type` TEXT NOT NULL, " +
                "`occurredAtMillis` INTEGER NOT NULL, `alarmId` TEXT, `voiceProfileId` TEXT, `messageId` TEXT, " +
                "`detail` TEXT, `userId` TEXT, `schemaVersion` INTEGER NOT NULL DEFAULT 1, `appVersion` TEXT, " +
                "`featureVersion` TEXT, `attemptId` TEXT, `propsJson` TEXT, PRIMARY KEY(`id`))"

        const val V31_IDENTITY_HASH = "37eaae16851b342812ac95c1a0d6e021"
    }
}
