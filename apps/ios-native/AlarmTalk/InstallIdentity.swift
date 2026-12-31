import Foundation

/// **설치 식별자** — 앱이 처음 열릴 때 한 번 만드는 무작위 UUID(v4). 로그인이 없는 앱의 계정 열쇠다
/// (`docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」).
///
/// - 서버는 이 값으로 익명 계정을 만들고(`POST /auth/install`), 세션이 끊겨도 같은 값으로 같은 계정에 돌아온다.
/// - ⚠ **기기 ID(identifierForVendor·광고 ID)를 쓰지 않는다.** 앱이 만든 값이어야 앱을 지우면 함께 사라진다.
/// - ⚠ **비밀번호처럼 다룬다** — 이것만 있으면 그 계정의 세션을 받는다. 그래서 세션과 같은 키체인 서비스에 두고
///   (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` — 백업·기기 이전에서 빠진다), 로그에 남기지 않는다.
/// - 앱을 지웠다 다시 깔면 새 식별자다 — 키체인은 앱 삭제로 지워지지 않으므로 새 설치 표시
///   (`KeychainStore.clearSessionIfFreshInstall`)가 세션과 함께 지운다.
///
/// 안드로이드 짝은 같은 스펙 절을 따른다(백업에서 뺀 저장소에 둔다).
enum InstallIdentity {
    private static let account = "install_identity"

    /// 키체인에 남기는 한 덩어리. 식별자와, **이 식별자로 서버가 붙여 준 계정**을 함께 둔다.
    private struct Record: Codable, Equatable {
        var id: String
        /// 이 식별자가 붙은 계정(`/auth/install`·`/auth/install/adopt`·구매 복원의 계정 이동이 돌려준 id).
        /// 저장된 세션의 계정이 이것과 다르면 아직 바꾸지 않은 **옛 로그인 세션**이다 — 첫 실행이 adopt 를 부른다.
        var linkedUserID: String?
    }

    private static func read() -> Record? {
        guard let data = KeychainStore.readData(account: account),
              let record = try? JSONDecoder().decode(Record.self, from: data),
              UUID(uuidString: record.id) != nil
        else { return nil }
        return record
    }

    @discardableResult
    private static func write(_ record: Record) -> Bool {
        guard let data = try? JSONEncoder().encode(record) else { return false }
        return KeychainStore.saveData(data, account: account)
    }

    /// 지금 식별자. 없으면 nil.
    static var currentID: String? { read()?.id }

    /// 식별자를 돌려준다 — 없으면 새로 만들어 저장한다.
    ///
    /// ⚠ **저장하지 못했으면 nil 이다.** 저장 못 한 값을 서버에 보내면 다음 호출이 또 새 값을 만들어 부를 때마다 익명
    /// 계정이 하나씩 생긴다(첫 잠금 해제 전 백그라운드 실행처럼 키체인을 못 쓰는 때). 호출부는 그 회차를 실패로 두고
    /// 다시 시도한다.
    static func ensure() -> String? {
        if let record = read() { return record.id }
        let id = UUID().uuidString.lowercased()
        guard write(Record(id: id, linkedUserID: nil)), read()?.id == id else { return nil }
        return id
    }

    /// 저장된 세션의 계정이 이 식별자에 이미 붙어 있는가. false 면 업데이트 전의 로그인 세션이다.
    static func isLinked(userID: String) -> Bool {
        guard let linked = read()?.linkedUserID?.nilIfBlank else { return false }
        return linked == userID
    }

    /// 서버가 이 식별자를 그 계정에 붙였다고 답했을 때 적는다.
    static func markLinked(userID: String) {
        guard let record = read(), record.linkedUserID != userID else { return }
        write(Record(id: record.id, linkedUserID: userID))
    }

    /// 식별자를 지운다 — 다음 `ensure()` 가 새 값을 만든다. 새로 깐 앱(`KeychainStore.clearSessionIfFreshInstall`)과 서버가
    /// 형식을 거절했을 때(`INSTALL_ID_INVALID`)만 부른다. ⚠ 데이터 삭제에서는 부르지 않는다 — 서버가 그 계정의 설치 행을
    /// 떼므로 같은 식별자로 받으면 새 계정이 온다(`AuthViewModel.leaveAccountForPendingDeletion`).
    static func reset() {
        KeychainStore.deleteData(account: account)
    }
}

/// **아직 옮기지 못한 알람 소유자 이전**(앞 계정 → 새 계정). 설치가 다른 계정의 세션을 받았는데 그때 알람 저장소가 로드 전이라
/// (`AuthViewModel.onAccountReplacedTransferAlarms` 의 기다림은 상한이 있다) 옮기지 못했을 때 남긴다. 저장소 로드가 끝나면
/// 앱 루트가 계정 정리(`cancelScheduledAlarmsNotOwnedBy`) **전에** 마저 옮긴다 — 안 그러면 그 정리가 앞 계정 것으로 남은 알람의
/// 예약을 내린다.
enum AlarmOwnerTransferStore {
    private static let key = "com.alarmtalk.app.pendingAlarmOwnerTransfer\(TestIsolation.storageSuffix)"

    struct Transfer: Codable, Equatable {
        var from: String
        var to: String
    }

    /// 남은 이전 — 여러 번 바뀌었으면 차례대로 다 적혀 있다(A→B, B→C).
    static var pending: [Transfer] {
        guard let data = UserDefaults.standard.data(forKey: key),
              let list = try? JSONDecoder().decode([Transfer].self, from: data) else { return [] }
        return list
    }

    static func append(from: String, to: String) {
        guard from != to else { return }
        var list = pending
        list.append(Transfer(from: from, to: to))
        if let data = try? JSONEncoder().encode(list) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: key)
    }

    /// 남은 이전을 차례대로 적용하고 비운다. 저장소가 로드된 뒤에만 부른다.
    @MainActor
    static func applyPending(to store: LocalAlarmStore) {
        let list = pending
        guard !list.isEmpty else { return }
        for transfer in list {
            store.transferOwnership(from: transfer.from, to: transfer.to)
        }
        clear()
    }
}
