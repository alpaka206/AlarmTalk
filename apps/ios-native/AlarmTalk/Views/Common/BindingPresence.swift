import SwiftUI

extension Binding where Value == Bool {
    /// `item` 이 있는 동안 `true` 인 바인딩 — 알럿·시트의 `isPresented` 용. 닫히면(`false`) `item` 을 비운다.
    /// `Binding(get: { item != nil }, set: { if !$0 { item = nil } })` 를 자리마다 손으로 쓰던 것을 모았다.
    init<Item>(presenting item: Binding<Item?>) {
        self.init(
            get: { item.wrappedValue != nil },
            set: { if !$0 { item.wrappedValue = nil } }
        )
    }
}
