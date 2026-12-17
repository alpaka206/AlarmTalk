import XCTest
@testable import AlarmTalk

/// `PaidVoiceGate` — 유료 목소리 권한을 **예약 시점에** 재확인하는 게이트.
///
/// 안드로이드는 `RingingService` 가 울릴 때 같은 판단을 한다. iOS 는 발사 시점에 우리 코드가
/// 돌지 않아(AlarmKit 은 해제 시점의 `stopIntent` 뿐) 예약 시점으로 옮겼다.
///
/// **fail-open 이 이 파일의 핵심 계약이다.** 판단이 안 되면 강등하지 않는다 —
/// 잘못된 강등은 사용자가 기대고 자는 것을 흔든다.
final class PaidVoiceGateTests: XCTestCase {

    // MARK: - 헬퍼

    private func paidVoiceAlarm() -> LocalAlarmRecord {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        var record = LocalAlarmRecord(
            id: UUID().uuidString,
            label: "아침",
            hour: 7,
            minute: 0,
            fireAtMillis: now + 60_000,
            createdAtMillis: now,
            updatedAtMillis: now
        )
        record.playMode = AlarmPlayMode.voiceOnly.rawValue
        record.voiceProfileId = "clone-abc"          // 시스템 보이스 prefix 가 아니다 = 유료 클론
        record.audioCacheKey = "abcdef123456"
        record.ttsMessageId = "msg-1"
        return record
    }

    private func freeSystemVoiceAlarm() -> LocalAlarmRecord {
        var record = paidVoiceAlarm()
        record.voiceProfileId = systemVoiceIDPrefix + "000000000101"
        record.audioCacheKey = "stock_msg-1"
        record.localAudioUri = nil
        record.rawAudioUri = nil
        return record
    }

    private func subscription(status: String, expiresAt: String) -> BillingSubscription {
        BillingSubscription(
            id: "sub-1",
            planId: "plan-1",
            status: status,
            expiresAt: expiresAt
        )
    }

    private func snapshot(
        _ sub: BillingSubscription?,
        plan: BillingPlan? = nil,
        userPlan: String? = nil
    ) -> AccessSnapshot {
        AccessSnapshot(
            subscriptionResponse: BillingSubscriptionResponse(subscription: sub, plan: plan),
            storePlanKey: nil,
            storeEntitlementUntilMillis: nil,
            userPlan: userPlan
        )
    }

    // MARK: - fail-open

    /// 스냅샷이 아예 없으면(한 번도 조회 못 함) **판단 불가 → 강등하지 않는다.**
    /// 여기서 강등하면 설치 직후·오프라인 사용자의 목소리가 통째로 사라진다.
    func test_noSnapshot_doesNotDowngrade() {
        XCTAssertFalse(
            PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: .empty)
        )
    }

    /// 만료 시각을 파싱하지 못해도 강등하지 않는다.
    func test_unparsableExpiry_doesNotDowngrade() {
        let snap = snapshot(subscription(status: "active", expiresAt: "언젠가"))
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snap))
    }

    // MARK: - 강등해야 하는 경우

    func test_expiredSubscription_downgrades() {
        let snap = snapshot(subscription(status: "active", expiresAt: "2020-01-01T00:00:00Z"))
        XCTAssertTrue(PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snap))
    }

    func test_canceledStatus_downgrades() {
        let snap = snapshot(subscription(status: "canceled", expiresAt: "2099-01-01T00:00:00Z"))
        XCTAssertTrue(PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snap))
    }

    /// 서버가 '본인 구독 없음' 이라고 답했고 `users.plan` 도 유료가 아니면 무료다. 가족 이용권은 없어졌다 —
    /// 남은 원시값(`family`)은 유료가 아니다.
    func test_noSubscription_downgradesUnlessUserPlanIsPaid() {
        XCTAssertTrue(PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snapshot(nil)))
        XCTAssertTrue(PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snapshot(nil, userPlan: "family")))
        XCTAssertFalse(
            PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snapshot(nil, userPlan: "plus")),
            "구독 행 없이 users.plan 으로 유료인 계정은 쓴다"
        )
    }

    // MARK: - 강등하면 안 되는 경우

    func test_activeSubscription_doesNotDowngrade() {
        let snap = snapshot(subscription(status: "active", expiresAt: "2099-01-01T00:00:00Z"))
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snap))
    }

    /// 회복형 상태(ON_HOLD/PAUSED)는 행으로는 권한을 회수하지 않는다 — 회수는 `users.plan` 이 가른다
    /// (`resolvePlanAfterSuspend` 와 같은 취급).
    func test_onHoldOrPaused_doesNotDowngrade() {
        for status in ["on_hold", "paused", "ON_HOLD", "PAUSED"] {
            let snap = snapshot(subscription(status: status, expiresAt: "2020-01-01T00:00:00Z"))
            XCTAssertFalse(
                PaidVoiceGate.shouldDowngrade(record: paidVoiceAlarm(), snapshot: snap),
                "\(status) 는 회복형이라 회수하지 않는다"
            )
        }
    }

    /// 콜드 스타트: 구독 스냅샷은 아직 없는데 세션의 plan 은 이미 free 다.
    /// 여기서 `.unknown` 을 돌려주면 낙관 규칙에 걸려 클론 목소리가 그대로 열린다.
    func test_knownFreePlan_beatsMissingSnapshot() {
        var snap = AccessSnapshot.empty
        snap.userPlan = "free"
        XCTAssertEqual(PaidVoiceGate.resolve(snapshot: snap), .notEntitled)
        // 스냅샷도 plan 도 없으면 그때가 진짜 '모름' — 잠그지 않는다.
        XCTAssertEqual(PaidVoiceGate.resolve(snapshot: .empty), .unknown)
    }

    /// 결제 보류로 서버가 `users.plan` 을 회수하면 **남아 있는 구독 행보다 그게 위다.**
    /// 서버는 회복을 위해 구독 행을 취소하지 않고 남기므로(`resolvePlanAfterSuspend`), 행부터 보면
    /// 결제가 밀린 사용자가 계속 유료로 읽힌다.
    func test_suspendedUserPlan_beatsRetainedSubscriptionRow() {
        let retained = subscription(status: "active", expiresAt: "2099-01-01T00:00:00Z")
        XCTAssertTrue(
            PaidVoiceGate.shouldDowngrade(
                record: paidVoiceAlarm(),
                snapshot: snapshot(retained, userPlan: "free")
            ),
            "users.plan 이 free 면 남은 행이 살아 있어도 권한이 없다"
        )
        XCTAssertFalse(
            PaidVoiceGate.shouldDowngrade(
                record: paidVoiceAlarm(),
                snapshot: snapshot(retained, userPlan: "plus")
            ),
            "정상 구독까지 막지는 않는다"
        )
    }

    /// 표시·게이트가 쓰는 `PlanTier.bestKnown` 도 같은 규칙이어야 한다 — 남아 있는 구독
    /// 행으로 등급을 올리면 결제가 밀린 사용자에게 유료 UI 를 보여 주고 서버가 거부할
    /// 액션을 유도한다. 단 스토어는 여전히 위다.
    func test_bestKnown_ignoresRetainedRowWhenPlanSuspended() {
        let plan = BillingPlan(id: "p", key: "personal", name: "개인", planType: "personal")
        let response = BillingSubscriptionResponse(
            subscription: subscription(status: "active", expiresAt: "2099-01-01T00:00:00Z"),
            plan: plan
        )
        XCTAssertEqual(
            PlanTier.bestKnown(serverSubscription: response, storeTier: .free, userPlan: "free"),
            .free
        )
        XCTAssertEqual(
            PlanTier.bestKnown(serverSubscription: response, storeTier: .free, userPlan: "plus"),
            .personal
        )
        XCTAssertEqual(
            PlanTier.bestKnown(serverSubscription: response, storeTier: .personal, userPlan: "free"),
            .personal,
            "스토어가 유효하다고 하면 서버의 free 로 뒤집지 않는다"
        )
    }

    /// 회귀: 서버가 "본인 구독 없음" 으로 답해도 `users.plan` 의 유료값을 믿는다.
    /// 예전에는 응답이 **도착하기 전에만** `users.plan` 을 봐서 여기서 무료가 됐다.
    func test_bestKnown_trustsPaidUserPlanWhenServerSaysNoSubscription() {
        let noSubscription = BillingSubscriptionResponse(subscription: nil, plan: nil)
        XCTAssertEqual(PlanTier.bestKnown(serverSubscription: noSubscription, userPlan: "plus"), .personal)
        // 가족 이용권은 없어졌다 — 남은 원시값(`users.plan = family`)은 유료가 아니다.
        XCTAssertEqual(PlanTier.bestKnown(serverSubscription: noSubscription, userPlan: "family"), .free)
        XCTAssertEqual(PlanTier.bestKnown(serverSubscription: noSubscription, userPlan: "free"), .free)
        XCTAssertEqual(PlanTier.bestKnown(serverSubscription: nil, userPlan: "plus"), .personal, "응답 전")
        let user = AuthUser(id: "u1", email: "a@example.com", plan: "plus")
        XCTAssertEqual(PlanTier.bestKnown(serverSubscription: noSubscription, user: user), .personal, "세션 사용자도 같은 답")
    }

    /// **추가 음성팩을 없앤 뒤의 옛 팩 목소리 알람**(내부 시험 기기에만 있다) — 그 목소리 id 는 이제 기본 목소리가 아니다.
    /// 무료 계정이면 예약할 때 기본 목소리로 바뀐다(유료 계정은 접근권 대조가 바꾼다 — `InaccessibleVoiceReconcileTests`).
    func test_retiredPackVoiceAlarm_isNotFree_andDowngradesForFreePlan() {
        var record = paidVoiceAlarm()
        record.voiceProfileId = "70000000-0000-4000-9100-0000000000aa"
        record.audioCacheKey = "pack_clip-1"
        record.bucketId = "cheer"
        XCTAssertFalse(PaidVoiceGate.usesFreeSystemVoice(record))
        XCTAssertFalse(record.isStockVoiceClip)
        XCTAssertTrue(record.isPaidVoiceForDowngrade)
        XCTAssertTrue(PaidVoiceGate.shouldDowngrade(record: record, snapshot: snapshot(nil, userPlan: "free")))
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: record, snapshot: snapshot(nil, userPlan: "plus")))
    }

    /// 무료 시스템 보이스는 애초에 강등 대상이 아니다 — 무료 플랜에서도 쓸 수 있다.
    func test_freeSystemVoice_neverDowngrades() {
        let snap = snapshot(nil)
        XCTAssertTrue(PaidVoiceGate.usesFreeSystemVoice(freeSystemVoiceAlarm()))
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: freeSystemVoiceAlarm(), snapshot: snap))
    }

    /// **기본 목소리 직접 입력 결과도 무료다**(2026-10-26, 무료 기본 목소리 직접 입력 월 3회 — `voice-and-message.md` §8).
    /// 예전에는 스톡 클립·프리셋만 무료로 봐서, 무료가 만든 직접 입력 알람이 예약 시점에 강등됐다.
    func test_systemVoiceManualAudio_isFree_andNeverDowngrades() {
        var record = paidVoiceAlarm()
        record.voiceProfileId = systemVoiceIDPrefix + "000000000101"
        record.audioCacheKey = "a1b2c3d4e5f6"            // 문구 해시 — 스톡 클립이 아니다
        record.localAudioUri = "file:///alarm-audio/manual.m4a"
        record.voiceRandomPrompt = false
        XCTAssertTrue(PaidVoiceGate.usesFreeSystemVoice(record))
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: record, snapshot: snapshot(nil)))
        // 등록(클론) 목소리는 그대로 유료다.
        XCTAssertFalse(PaidVoiceGate.usesFreeSystemVoice(paidVoiceAlarm()))
    }

    /// 목소리를 아예 안 쓰는 알람은 판단할 것이 없다.
    func test_alarmOnly_neverDowngrades() {
        var record = paidVoiceAlarm()
        record.playMode = AlarmPlayMode.alarmOnly.rawValue
        record.voiceProfileId = nil
        record.ttsMessageId = nil
        record.audioCacheKey = nil
        XCTAssertFalse(PaidVoiceGate.usesPaidVoice(record))
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: record, snapshot: snapshot(nil)))
    }

    // MARK: - 강등 결과

    /// **알람 자체는 그대로 울린다 — 기본 목소리로.** 목소리만 기본 목소리로 바꾸고 재생 방식은
    /// 그대로다(2026-09-29 dev 리허설 — 알람음으로 내린 모양이 안드로이드에서 무음으로 울렸다).
    /// 시각·요일·켜짐을 건드리면 그날 못 일어난다. 원래 행은 값 타입이라 그대로다(예약에만 쓴다).
    func test_substitute_keepsScheduleAndVoiceModeWithADefaultVoice() {
        let record = paidVoiceAlarm()
        let snap = snapshot(nil)
        XCTAssertTrue(PaidVoiceGate.shouldDowngrade(record: record, snapshot: snap))

        let substitute = DefaultVoiceSubstitute.substitutedForScheduling(
            record,
            voiceID: DefaultVoiceSubstitute.pickVoiceID(alarmVoiceID: record.voiceProfileId),
            binding: nil
        )

        XCTAssertEqual(substitute.playMode, AlarmPlayMode.voiceOnly.rawValue, "알람음으로 내리지 않는다")
        XCTAssertTrue(isSystemVoiceId(substitute.voiceProfileId))
        XCTAssertEqual(substitute.hour, record.hour)
        XCTAssertEqual(substitute.minute, record.minute)
        XCTAssertEqual(substitute.repeatDaysMask, record.repeatDaysMask)
        XCTAssertEqual(substitute.enabled, record.enabled)
        XCTAssertEqual(substitute.id, record.id)
        XCTAssertEqual(substitute.updatedAtMillis, record.updatedAtMillis, "예약 지문의 입력을 흔들지 않는다")
        XCTAssertNil(substitute.preLockVoice, "예약용 대체는 잠금이 아니다 — 보관본을 만들지 않는다")
        // 대체 행은 무료 기본 목소리 알람이라 다시 강등 대상이 아니다.
        XCTAssertFalse(PaidVoiceGate.shouldDowngrade(record: substitute, snapshot: snap))
    }

    // MARK: - 타임스탬프 파싱

    /// 서버는 ISO8601 과 SQLite `datetime('now')` 형식을 섞어 내려준다.
    func test_serverTimestamp_acceptsBothServerFormats() {
        XCTAssertNotNil(ServerTimestamp.parse("2026-08-06T01:02:03Z"))
        XCTAssertNotNil(ServerTimestamp.parse("2026-08-06T01:02:03.500Z"))
        XCTAssertNotNil(ServerTimestamp.parse("2026-08-06 01:02:03"))
        XCTAssertNil(ServerTimestamp.parse("아무거나"))
        XCTAssertNil(ServerTimestamp.parse(nil))
        XCTAssertNil(ServerTimestamp.parse("  "))
        // 시간대 표시가 없는 SQLite 꼴은 UTC 다 — ISO 의 Z 와 같은 순간이다.
        XCTAssertEqual(ServerTimestamp.parse("2026-08-06 01:02:03"), ServerTimestamp.parse("2026-08-06T01:02:03Z"))
        XCTAssertEqual(ServerTimestamp.parse(" 2026-08-06 01:02:03.500 "), ServerTimestamp.parse("2026-08-06T01:02:03.500Z"))
        XCTAssertEqual(ServerTimestamp.parse("2026-08-06T10:02:03+09:00"), ServerTimestamp.parse("2026-08-06T01:02:03Z"))
    }
}

// MARK: - 자원 없는 알람은 유료가 아니다 (2026-08-18 회귀)

extension PaidVoiceGateTests {
    /// ⚠ **한 번도 유료였던 적 없는 계정**이 "무료 이용권으로 바뀌었어요" 를 받은 원인.
    /// 재생 방식만 목소리이고 말할 자원(profileId·ttsMessageId·오디오)이 하나도 없는
    /// 알람이 유료로 분류돼 잠겼다. 실계정 `ronald@estsoft.com`(구독 이력 0건)의 07:30
    /// 알람이 서버에 `mode=sound-only` 로 박혀 있었다.
    func test_말할_자원이_없으면_유료_목소리가_아니다() {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        var record = LocalAlarmRecord(
            id: UUID().uuidString,
            label: "아침",
            hour: 7,
            minute: 30,
            fireAtMillis: now + 60_000,
            origin: AlarmOrigin.localOwned.rawValue,
            createdAtMillis: now,
            updatedAtMillis: now
        )
        record.playMode = AlarmPlayMode.voiceOnly.rawValue
        record.voiceProfileId = nil
        record.ttsMessageId = nil
        record.localAudioUri = nil
        record.rawAudioUri = nil

        XCTAssertFalse(PaidVoiceGate.usesPaidVoice(record), "자원이 없는데 유료로 잡혔다")
        XCTAssertFalse(record.isPaidVoiceForDowngrade, "자원이 없는데 강등 대상으로 잡혔다")
    }

    /// 반대 방향 — 자원이 있으면 그대로 대상이다(위 수정이 게이트를 뚫지 않았는지).
    func test_클론_목소리_알람은_여전히_강등_대상이다() {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        var record = LocalAlarmRecord(
            id: UUID().uuidString,
            label: "아침",
            hour: 7,
            minute: 30,
            fireAtMillis: now + 60_000,
            origin: AlarmOrigin.localOwned.rawValue,
            createdAtMillis: now,
            updatedAtMillis: now
        )
        record.playMode = AlarmPlayMode.voiceOnly.rawValue
        record.voiceProfileId = "clone-abc"
        record.ttsMessageId = "msg-1"

        XCTAssertTrue(PaidVoiceGate.usesPaidVoice(record))
        XCTAssertTrue(record.isPaidVoiceForDowngrade)
    }
}
