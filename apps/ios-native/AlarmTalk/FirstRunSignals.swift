import Foundation

/// 로그인 뒤 첫 경험의 단계(`onboarding_step` — `docs/spec/usage-events.md` §7.1)를 **한 실행에 한 번씩** 적는다.
///
/// 화면이 다시 그려질 때마다 같은 단계가 쌓이면 건수가 뜻을 잃는다 — 분석은 "몇 명이 그 단계를 지났는가" 만 본다.
/// 안드로이드 `FirstRunSignals` 와 같은 규칙이다. 적기만 하고 보내지 않는다(전송은 큐가 따로 한다).
enum FirstRunSignals {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var recorded: Set<String> = []

    static func record(_ step: String, userID: String?) {
        let key = "\(userID ?? ""):\(step)"
        lock.lock()
        let inserted = recorded.insert(key).inserted
        lock.unlock()
        guard inserted else { return }
        UsageEventQueue.shared.record(.onboardingStep, props: UsageEventProps(step: step), userID: userID)
    }
}
