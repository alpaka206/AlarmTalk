import Foundation

/// `AppVersionGate` 가 의존하는 API 시그니처. 단위 테스트에서 mock 주입용.
protocol AppVersionProviding: Sendable {
    func appVersion(platform: String) async throws -> AppVersionResponse
}

extension AlarmTalkAPI: AppVersionProviding {}

/// 백엔드 최소지원버전 게이팅. 설치 버전이 `min_supported_version` 미만이면
/// `updateRequired=true` 로 두어 RootView 가 업데이트 차단 화면을 띄운다.
/// 로그인 여부와 무관하게 동작하며, 네트워크 실패 시에는 앱 사용을 막지 않는다.
/// Android `MainViewModel.checkAppVersion()` + `updateRequired`/`updateStoreUrl` 와 동등.
@MainActor
final class AppVersionGate: ObservableObject {
    @Published private(set) var updateRequired = false
    @Published private(set) var storeURLString = ""
    /// 서버가 알려 준 날씨 원천 토큰 — `GET /api/app/version` 의 `weather_attribution`. 지역 시트
    /// (`WeatherRegionPickerSheet`)가 출처 줄을 그릴지 이 값으로 정한다(`WeatherAttribution.showsLine`) —
    /// 앱이 원천을 스스로 단정하지 않는다. 저장하지 않고 새로 묻지도 않는다: 실행 때 한 번의 확인이 받아 온 값을
    /// 이 프로세스 동안만 들고, 확인이 실패하면 nil(숨김)이다. 안드로이드 `MainViewModel.weatherAttribution`.
    @Published private(set) var weatherAttribution: String?
    /// 서버의 배너 광고 스위치(`banner_ads`). 확인이 실패하면 false(숨김)다 — 누구에게 그릴지는 `BannerAdGate.shows`.
    @Published private(set) var bannerAdsEnabled = false

    /// 버전 확인이 **끝났는지**(성공·실패 무관). 안드로이드 `MainViewModel.versionChecked`.
    ///
    /// ⚠ **`updateRequired == false` 를 '업데이트 필요 없음' 으로 읽지 말 것.** 응답 전
    /// 기본값도 `false` 라 둘이 구분되지 않는다. 그 틈에 1회성 오버레이(옛 웰컴 코드 안내)가
    /// 뜨면 **소진 플래그까지 태우고**, 뒤늦게 온 강제 업데이트 화면이 그 위를 덮는다 —
    /// 사용자는 본 적도 없이 잃고, 플래그는 계정에 남아 앱을 다시 깔아도 안 돌아온다
    /// (CLAUDE.md 「1회성 오버레이는 확인이 끝난 뒤에만 판단한다」).
    ///
    /// ⚠ **실패해도 `true` 다.** 못 물어본 것이 앱을 못 쓰게 할 이유는 아니다 —
    /// 네트워크 실패로 영영 `false` 면 그 오버레이는 영영 안 뜬다.
    ///
    /// ⚠ **세션 정리에서 되돌리지 않는다.** 이건 앱·기기 단위 신호라 계정이 바뀐다고
    /// 설치 버전이 바뀌지 않는다(계정별 신호인 `consentStatusChecked` 와 다른 축).
    @Published private(set) var checked = false

    private let api: AppVersionProviding
    /// 설치된 앱의 빌드 번호(CFBundleVersion). Android `appVersionCode` 대응.
    let appVersionCode: Int

    init(
        api: AppVersionProviding = AlarmTalkAPI.shared,
        appVersionCode: Int = AppVersionGate.installedVersionCode()
    ) {
        self.api = api
        self.appVersionCode = appVersionCode
    }

    /// 앱 시작 시 1회 호출. 백엔드 정책을 조회해 강제 업데이트 여부를 판단한다.
    func checkAppVersion() async {
        do {
            let policy = try await api.appVersion(platform: "ios")
            storeURLString = policy.storeUrl
            // Android: appVersionCode in 1 until minSupportedVersion
            updateRequired = appVersionCode >= 1 && appVersionCode < policy.minSupportedVersion
            // 날씨 출처 줄(약관 및 개인정보 처리 동의 화면) — 서버가 지금 쓰는 원천을 말할 때만 그린다(`WeatherAttribution.showsLine`).
            weatherAttribution = policy.weatherAttribution
            bannerAdsEnabled = policy.bannerAds == true
        } catch {
            // 정책 조회 실패 시 앱 사용을 막지 않는다.
            updateRequired = false
            // 원천을 확인하지 못했으면 출처를 말하지 않는다 — 앞 응답의 값을 남기면 그 사이 원천을 되돌린
            // 서버에서도 옛 원천을 출처로 적는다.
            weatherAttribution = nil
            bannerAdsEnabled = false
        }
        // 성공·실패 모두 여기로 온다 — 위 `checked` 주석 참조.
        checked = true
    }

    /// 업데이트 버튼이 열 App Store URL. 백엔드 store_url 우선, 비어 있으면 App Store 앱 진입.
    var storeURL: URL {
        let trimmed = storeURLString.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty, let url = URL(string: trimmed) {
            return url
        }
        return URL(string: "https://apps.apple.com")!
    }

    /// 설치 빌드 번호(`CFBundleVersion`). 번들만 읽으므로 격리가 필요 없다 — API 의
    /// `X-App-Version` 헤더(`AlarmTalkAPI.applyAppMetadataHeaders`)도 이 값을 쓴다.
    nonisolated static func installedVersionCode() -> Int {
        Int(AppBuild.build ?? "1") ?? 1
    }
}

/// 설치된 앱의 번들 버전 — 읽는 자리(버전 게이트·Sentry 릴리스·사용 기록·더보기 버전 줄)가 같은 키를 각자 읽고 있었다.
/// 값이 없으면 nil 이고, 폴백은 부르는 자리가 고른다(자리마다 다르다).
enum AppBuild {
    /// 마케팅 버전(`CFBundleShortVersionString`, 예: 1.4.2).
    static var version: String? { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String }
    /// 빌드 번호(`CFBundleVersion`). 안드로이드 `versionCode` 대응.
    static var build: String? { Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String }
}
