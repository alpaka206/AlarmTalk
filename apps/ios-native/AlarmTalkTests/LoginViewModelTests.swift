import XCTest
@testable import AlarmTalk

/// 플랜 등급 매핑(`PlanTier`)의 단위 테스트. 로그인 화면의 입력 검증은 2026-12-30 로그인과 함께 지웠다.
final class LoginViewModelTests: XCTestCase {
    // MARK: - PlanTier mapping

    func testPlanTierMapsLegacyKeys() {
        XCTAssertEqual(PlanTier.from(nil), .free)
        XCTAssertEqual(PlanTier.from("free"), .free)
        XCTAssertEqual(PlanTier.from("personal"), .personal)
        XCTAssertEqual(PlanTier.from("plus"), .personal)
        // legacy iOS keys
        XCTAssertEqual(PlanTier.from("plus_monthly"), .personal)
        XCTAssertEqual(PlanTier.from("plus_yearly"), .personal)
        // 커플·가족 이용권은 없어졌다 — 남은 키는 유료가 아니다.
        XCTAssertEqual(PlanTier.from("couple"), .free)
        XCTAssertEqual(PlanTier.from("family"), .free)
        XCTAssertEqual(PlanTier.from("family_monthly"), .free)
        // unknown -> free
        XCTAssertEqual(PlanTier.from("enterprise"), .free)
    }

    func testPlanTierOrdering() {
        XCTAssertTrue(PlanTier.personal.isPaid)
        XCTAssertFalse(PlanTier.free.isPaid)
        XCTAssertEqual(PlanTier.allCases, [.free, .personal])
    }
}
