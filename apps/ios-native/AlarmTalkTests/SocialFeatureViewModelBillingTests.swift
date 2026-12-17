import XCTest
@testable import AlarmTalk

@MainActor
final class SocialFeatureViewModelBillingTests: XCTestCase {

    func test_cancellationMode_matchesAndroidBackendContract() throws {
        XCTAssertEqual(CancellationMode.atPeriodEnd.rawValue, "at_period_end")
        XCTAssertEqual(CancellationMode.immediate.rawValue, "immediate")
        let body = try JSONEncoder().encode(CancelSubscriptionRequest(mode: .atPeriodEnd))
        XCTAssertEqual(String(decoding: body, as: UTF8.self), #"{"mode":"at_period_end"}"#)
    }

    func test_billingFailureMessage_matchesAndroidErrorCodeCopy() {
        XCTAssertEqual(
            SocialFeatureViewModel.billingFailureMessage(errorCode: "NO_ACTIVE_SUBSCRIPTION", fallback: "fallback"),
            "현재 적용된 이용권이 없어 새 이용권으로 적용할게요"
        )
        XCTAssertEqual(
            SocialFeatureViewModel.billingFailureMessage(errorCode: nil, fallback: "fallback"),
            "fallback"
        )
    }

    /// 해지는 결제 시작 전용 코드를 내지 않는다 — 표에 남기지 않는다(폴백으로 읽힌다).
    func test_billingFailureMessage_ignoresCheckoutOnlyCodes() {
        for code in ["SAME_PLAN", "PLAN_NOT_FOUND", "PLAN_INACTIVE", "FREE_NOT_BILLABLE"] {
            XCTAssertEqual(SocialFeatureViewModel.billingFailureMessage(errorCode: code, fallback: "fallback"), "fallback", code)
        }
    }

    /// 선물하기는 2026-10-14 에 없앴다(App Store 지침 3.1.1 두 번째 반려). 서버가 더는 내지 않는
    /// `GIFT_PERSONAL_ONLY` 를 표에 남기면 없는 기능("선물하기는…")을 말하게 된다.
    func test_billingFailureMessage_hasNoGiftBranch() {
        XCTAssertEqual(
            SocialFeatureViewModel.billingFailureMessage(errorCode: "GIFT_PERSONAL_ONLY", fallback: "fallback"),
            "fallback"
        )
        let gift = APIError.server(status: 400, message: "Gift is personal only", errorCode: "GIFT_PERSONAL_ONLY")
        XCTAssertEqual(SocialFeatureViewModel.billingErrorMessage(gift, fallback: "fallback"), "fallback")
    }

    func test_billingErrorMessage_readsApiErrorCodeOnly() {
        let direct = APIError.server(status: 404, message: "No active subscription", errorCode: "NO_ACTIVE_SUBSCRIPTION")
        XCTAssertEqual(
            SocialFeatureViewModel.billingErrorMessage(direct, fallback: "fallback"),
            "현재 적용된 이용권이 없어 새 이용권으로 적용할게요"
        )

        // 코드는 `error_code` 에서만 읽는다 — 문장 안의 코드 글자는 보지 않는다.
        let inMessage = APIError.server(status: 404, message: "PLAN_NOT_FOUND", errorCode: nil)
        XCTAssertEqual(SocialFeatureViewModel.billingErrorMessage(inMessage, fallback: "fallback"), "fallback")
    }

    func test_billingErrorMessage_usesFallbackWhenCodeIsUnknown() {
        let error = APIError.server(status: 400, message: "이미 처리된 요청이에요", errorCode: "UNKNOWN")
        XCTAssertEqual(
            SocialFeatureViewModel.billingErrorMessage(error, fallback: "fallback"),
            "fallback"
        )
    }

    func test_userFacingErrorMessage_usesFallbackForEnglishServerMessageLikeAndroid() {
        let error = APIError.server(status: 400, message: "User not found", errorCode: nil)
        XCTAssertEqual(
            userFacingErrorMessage(error, fallback: "이용권 정보를 불러오지 못했어요"),
            "이용권 정보를 불러오지 못했어요"
        )
    }

    func test_userFacingErrorMessage_usesFallbackLikeAndroid() {
        let error = APIError.server(status: 400, message: "이미 처리된 요청이에요", errorCode: nil)
        XCTAssertEqual(
            userFacingErrorMessage(error, fallback: "fallback"),
            "fallback"
        )
    }
}
