import Foundation
import Testing
@testable import AlarmTalk

struct AuthConsentLocalizationTests {
    private func bundle(_ language: String) throws -> Bundle {
        let path = try #require(Bundle.main.path(forResource: language, ofType: "lproj"))
        return try #require(Bundle(path: path))
    }

    /// 랜딩 화면(강조 단어 조합)은 2026-12-30 로그인과 함께 지웠다 — 탭 제목만 남는다.
    @Test("탭 제목은 번들에서 조회한다", arguments: ["en", "ja"])
    func tabTitle(language: String) throws {
        let bundle = try bundle(language)
        #expect(bundle.localizedString(forKey: "목소리", value: nil, table: nil)
                == (language == "en" ? "Voices" : "声"))
    }

    @Test("서버가 필수·선택을 지정하는 모든 동의 유형에 완성 문장이 있다", arguments: ["en", "ja"])
    func consentLabels(language: String) throws {
        let bundle = try bundle(language)
        for subject in ["만 14세 이상입니다", "이용약관 동의", "개인정보 처리방침 동의",
                        "음성 생체정보 처리 동의", "음성 AI 처리를 위한 국외 이전 동의", "광고성 정보 수신 동의"] {
            for optional in [false, true] {
                let key = (optional ? "[선택] " : "[필수] ") + subject
                let label = bundle.localizedString(forKey: key, value: nil, table: nil)
                let prefix = language == "en"
                    ? (optional ? "[Optional]" : "[Required]")
                    : (optional ? "［任意］" : "［必須］")
                #expect(label.hasPrefix(prefix))
                #expect(!label.contains(subject))
            }
        }
    }

    @Test("세션·데이터 삭제 안내와 동의 안내는 번들에서 조회한다", arguments: ["en", "ja"])
    func authAndConsentMessages(language: String) throws {
        let bundle = try bundle(language)
        for key in ["시작하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.", "연결이 잠시 끊겼어요. 다시 시도해 주세요.",
                    "데이터 삭제를 신청한 계정이라 처음부터 새로 시작해요.", "데이터를 삭제했어요. 처음부터 새로 시작해요.",
                    "구매한 계정을 불러왔어요. 그 계정의 이용권과 목소리를 쓸 수 있어요.", "필수 동의 내용", "선택 동의", "미동의",
                    "서비스 이용약관", "개인정보 처리방침", "항목 접기", "항목 펼치기"] {
            #expect(bundle.localizedString(forKey: key, value: nil, table: nil) != key)
        }
    }
}
