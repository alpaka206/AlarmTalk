import Foundation

enum LegalLinks {
    static var terms: URL { url(for: "terms", language: AppLanguage.current) }
    static var privacy: URL { url(for: "privacy", language: AppLanguage.current) }

    static func url(for page: String, language: String?) -> URL {
        URL(string: "https://alarm-talk.com/\(AppLanguage.resolve(language))/\(page)")!
    }
}
