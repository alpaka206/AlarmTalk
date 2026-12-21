import Foundation

/// 서버가 내려 주는 시각 문자열 → `Date`. **읽는 곳은 여기 하나**다(예전에는 다섯 곳이 제각각 읽었다).
///
/// 서버는 두 꼴을 섞어 쓴다 — ISO8601(소수 초가 있거나 없거나)과 SQLite `datetime('now')`
/// (`YYYY-MM-DD HH:MM:SS`, 시간대 표시 없이 **UTC** — `strftime('%f')` 로 쓴 칸은 뒤에 `.SSS` 가 붙는다).
/// 둘 다 받는다. 앞뒤 공백은 무시하고, 비었거나 못 읽으면 nil.
///
/// ⚠ 포매터를 static 으로 캐시하지 않는다 — `ISO8601DateFormatter`/`DateFormatter` 는 `Sendable` 이 아니라
/// Swift 6 에서 공유 가변 상태가 된다. 자주 부르는 자리가 아니라 매번 만들어도 무해하다.
enum ServerTimestamp {
    static func parse(_ raw: String?) -> Date? {
        guard let text = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = iso.date(from: text) { return date }
        iso.formatOptions = [.withInternetDateTime]
        if let date = iso.date(from: text) { return date }

        let sqlite = DateFormatter()
        sqlite.locale = Locale(identifier: "en_US_POSIX")
        sqlite.timeZone = TimeZone(identifier: "UTC")
        sqlite.dateFormat = "yyyy-MM-dd HH:mm:ss"
        if let date = sqlite.date(from: text) { return date }
        sqlite.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
        return sqlite.date(from: text)
    }
}
