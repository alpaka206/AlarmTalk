package com.alarmtalk.app.data

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface AlarmDao {
    @Query("SELECT * FROM alarms ORDER BY hour ASC, minute ASC, createdAtMillis ASC")
    fun observeAlarms(): Flow<List<AlarmEntity>>

    @Query("SELECT * FROM alarms WHERE id = :id LIMIT 1")
    suspend fun getById(id: String): AlarmEntity?

    @Query(
        """
        SELECT * FROM alarms
        WHERE enabled = 1
        ORDER BY fireAtMillis ASC
        """,
    )
    suspend fun getEnabledAlarms(): List<AlarmEntity>

    @Query("SELECT * FROM alarms ORDER BY hour ASC, minute ASC, createdAtMillis ASC")
    suspend fun getAllAlarms(): List<AlarmEntity>

    // 사전렌더 '날씨' 버킷 알람(반복+일회성). 준비창 워커가 저장 위치로 서버에 조건을 resolve 해
    // contextVariantIndex 를 갱신한다. dismiss 로 enabled=0 된 일회성은 자동 제외.
    @Query(
        """
        SELECT * FROM alarms
        WHERE enabled = 1
          AND bucketId = 'weather'
          AND voiceProfileId IS NOT NULL
        ORDER BY fireAtMillis ASC
        """,
    )
    suspend fun getEnabledWeatherBucketAlarms(): List<AlarmEntity>

    // resolvedAtMillis 는 전용 게이트 컬럼(contextResolvedAtMillis). updatedAtMillis 를 건드리지 않아
    // (a) 인덱스 불변이어도 게이트가 전진하고 (b) 무관 편집이 날씨 재해결 시계를 리셋하지 않는다.
    // fireDateStart/End: variant 는 특정 타깃 날짜로 resolve 되므로, 네트워크 왕복 중 사용자가 시간·날짜를
    // 바꿔 fireAtMillis 가 그 날짜 범위를 벗어났으면 옛 날짜 결과를 쓰지 않는다(써 버리면 fresh 타임스탬프로
    // 12h 게이트가 전진해 올바른 재해결이 막힌다). 범위는 [start, end) 반개구간.
    @Query(
        """
        UPDATE alarms
        SET contextVariantIndex = :index, contextResolvedAtMillis = :resolvedAtMillis
        WHERE id = :id
          AND bucketId = 'weather'
          AND COALESCE(voiceProfileId, '') = :voiceProfileId
          AND TRIM(COALESCE(voiceWeatherCountry, '')) = :country
          AND TRIM(COALESCE(voiceWeatherCity, '')) = :city
          AND fireAtMillis >= :fireDateStartMillis
          AND fireAtMillis < :fireDateEndMillis
        """,
    )
    suspend fun updateContextVariantIndexIfContextMatches(
        id: String,
        index: Int,
        resolvedAtMillis: Long,
        voiceProfileId: String,
        country: String,
        city: String,
        fireDateStartMillis: Long,
        fireDateEndMillis: Long,
    ): Int

    /**
     * "한 시각에는 알람 하나" 정책의 충돌 개수. 대상은 **이 계정에 보이는 알람**으로 한정한다
     * ([AlarmRepository.observeAlarms] 와 같은 규칙).
     *
     * 로컬 알람은 로그아웃해도 남으므로, 소유자를 안 보면 앞 계정 A 의 07:00 알람 때문에 B 가
     * 07:00 을 못 쓴다 — 목록에는 안 보이니 지울 수도 없다. 게다가 교체 흐름으로 넘어가면
     * A 의 알람과 음성 캐시가 영구 삭제된다(내 알람은 서버에서 되받는 경로가 없다).
     */
    @Query(
        """
        SELECT COUNT(*) FROM alarms
        WHERE hour = :hour
          AND minute = :minute
          AND (:excludeId IS NULL OR id != :excludeId)
          AND (ownerUserId IS NULL OR ownerUserId = :callerUserId)
        """,
    )
    suspend fun countAtTime(hour: Int, minute: Int, callerUserId: String?, excludeId: String? = null): Int

    /** 같은 시각(HH:mm)의 기존 알람 1건. 중복 시각 교체 흐름에서 충돌 대상을 찾는 데 쓴다. */
    @Query(
        """
        SELECT * FROM alarms
        WHERE hour = :hour
          AND minute = :minute
          AND (:excludeId IS NULL OR id != :excludeId)
          AND (ownerUserId IS NULL OR ownerUserId = :callerUserId)
        LIMIT 1
        """,
    )
    suspend fun findAtTime(hour: Int, minute: Int, callerUserId: String?, excludeId: String? = null): AlarmEntity?

    /**
     * 이 캐시 키를 참조하는 행 수. **무료 잠금 보관본**(`preLockVoiceJson`)이 붙들고 있는 원래
     * 목소리의 오디오도 참조로 센다 — 안 세면 다른 알람을 지우거나 강등할 때 그 파일이 지워져,
     * 재결제 때 복원한 알람이 들을 소리가 없다. `LIKE` 의 `_` 는 한 글자 와일드카드라 더
     * 넓게만 맞는다(지우지 않는 쪽으로 틀린다).
     */
    @Query(
        "SELECT COUNT(*) FROM alarms WHERE audioCacheKey = :cacheKey " +
            "OR (preLockVoiceJson IS NOT NULL AND preLockVoiceJson LIKE '%' || :cacheKey || '%')",
    )
    suspend fun countByAudioCacheKey(cacheKey: String): Int

    @Upsert
    suspend fun upsertRow(alarm: AlarmEntity)

    /**
     * 전체행 저장. 소유자(ownerUserId)만은 DB 에 이미 박힌 값을 지킨다.
     *
     * 소유자는 세션이 끝날 때 한 번 새겨지는데([claimUnownedAlarms]), 하필 그 시점에
     * 편집기·스누즈·반복 알람 해제가 '소유자 없음' 스냅샷을 들고 있다가 나중에 커밋하면
     * 방금 새긴 소유자가 다시 null 로 돌아간다. 그러면 다음에 로그인한 다른 계정이 그
     * 알람을 자기 것으로 삼아 예약·발사한다 — 소유자를 새기는 이유 자체가 무력해진다
     * (Codex #650). 편집 커밋이 날씨 조건 자리를 옛 스냅샷으로 되돌리던 문제
     * ([upsertKeepingFreshWeatherVariant])와 같은 모양이라 방어도 같게 둔다.
     *
     * 되돌리는 방향(값 있음 → null)만 막는다. 신규 행은 DB 에 값이 없어 그대로 저장되고,
     * 소유자를 정하는 정상 경로(생성·claim)는 null 이 아닌 값을 들고 오므로 영향이 없다.
     */
    @Transaction
    suspend fun upsert(alarm: AlarmEntity) {
        if (alarm.ownerUserId != null) {
            upsertRow(alarm)
            return
        }
        val claimedOwner = getById(alarm.id)?.ownerUserId
        upsertRow(if (claimedOwner == null) alarm else alarm.copy(ownerUserId = claimedOwner))
    }

    /**
     * 사용자 편집 커밋용 전체행 upsert. 커밋 직전 같은 트랜잭션 안에서, 날씨 컨텍스트가 같으면 DB 의 최신
     * variant/freshness(`contextVariantIndex`·`contextResolvedAtMillis`)를 [updated] 에 병합한 뒤 저장한다.
     * 준비창 워커만 갱신하는 값을 편집이 읽은 stale 스냅샷으로 덮어쓰지 않는다.
     */
    @Transaction
    suspend fun upsertKeepingFreshWeatherVariant(updated: AlarmEntity) {
        val fresh = getById(updated.id)
        val merged = if (fresh == null) {
            updated
        } else {
            val preserveFreshWeatherVariant = updated.bucketId == "weather" &&
                !shouldResetWeatherVariant(
                    currentBucketId = fresh.bucketId,
                    nextBucketId = updated.bucketId,
                    currentVoiceProfileId = fresh.voiceProfileId,
                    nextVoiceProfileId = updated.voiceProfileId,
                    currentCountry = fresh.voiceWeatherCountry,
                    nextCountry = updated.voiceWeatherCountry,
                    currentCity = fresh.voiceWeatherCity,
                    nextCity = updated.voiceWeatherCity,
                    // 발사 날짜가 바뀐 편집/재활성화면 리셋된 null 을 fresh 의 옛 인덱스로 되덮지 않는다.
                    currentFireAtMillis = fresh.fireAtMillis,
                    nextFireAtMillis = updated.fireAtMillis,
                )
            updated.copy(
                contextVariantIndex = if (preserveFreshWeatherVariant) {
                    fresh.contextVariantIndex
                } else {
                    updated.contextVariantIndex
                },
                contextResolvedAtMillis = if (preserveFreshWeatherVariant) {
                    fresh.contextResolvedAtMillis
                } else {
                    updated.contextResolvedAtMillis
                },
            )
        }
        upsert(merged)
    }

    /**
     * 울림 화면의 ＋/− 가 고른 다시 울림 간격.
     *
     * ⚠ **건드릴 컬럼만 쓴다.** 행을 읽어 통째로 되쓰면 그 사이 다른 경로(준비창 워커·재바인딩)가 고친 칸을
     * 옛 스냅샷으로 덮는다(코덱스 #729).
     */
    @Query("UPDATE alarms SET snoozeMinutes = :minutes, updatedAtMillis = :updatedAtMillis WHERE id = :id")
    suspend fun updateSnoozeMinutes(id: String, minutes: Int, updatedAtMillis: Long)

    @Delete
    suspend fun delete(alarm: AlarmEntity)

    /**
     * 소유자 미기록 행에 계정을 새긴다. 반환값은 새긴 행 수.
     *
     * 읽고-고쳐-upsert 하면 안 된다: 세션 만료 처리 중에도 리시버(발사·스누즈)·동기화 워커·
     * 사용자 편집이 같은 행을 쓰므로, 스냅샷 전체를 되쓰면 그 사이의 변경(fireAtMillis·
     * enabled·state)이 옛 값으로 되돌아간다. 컬럼 하나만 원자적으로 바꾼다.
     *
     * updatedAtMillis 는 일부러 건드리지 않는다 — 소유자는 서버로 나가지 않는 로컬 전용
     * 개념인데, 여기서 시각을 올리면 AlarmSyncService 의 expectedUpdatedAtMillis 낙관적
     * 동시성이 '사용자 편집'으로 오인해 동기화 상태가 어긋난다.
     */
    @Query(
        """
        UPDATE alarms
        SET ownerUserId = :userId
        WHERE ownerUserId IS NULL
        """,
    )
    suspend fun claimUnownedAlarms(userId: String): Int

    /**
     * 한 계정의 알람을 다른 계정으로 옮긴다(소유자 컬럼 하나만 — [claimUnownedAlarms] 와 같은 이유로 행을 되쓰지 않는다).
     * 설치 식별자가 다른 계정의 세션을 돌려줬을 때 쓴다(`AlarmRepository.transferAlarmOwnership`). 반환값은 옮긴 행 수.
     */
    @Query(
        """
        UPDATE alarms
        SET ownerUserId = :toUserId
        WHERE ownerUserId = :fromUserId
        """,
    )
    suspend fun reassignOwner(fromUserId: String, toUserId: String): Int

    @Query(
        """
        UPDATE alarms
        SET state = :state, enabled = :enabled, updatedAtMillis = :updatedAtMillis
        WHERE id = :id
        """,
    )
    suspend fun setState(
        id: String,
        state: String,
        enabled: Boolean,
        updatedAtMillis: Long,
    )

    // updateDynamicVoiceAudio 는 지웠다 — 호출부가 없었고, 시그니처가 localAudioUri(non-null)에
    // audioCacheKey(nullable)를 짝지어 **참조 카운트로 지울 수 없는 음성 파일**을 만들 수 있는
    // 레포 유일의 API 였다(Codex #677 P1). 다시 필요해지면 두 값을 함께 non-null 로 둘 것.
}
