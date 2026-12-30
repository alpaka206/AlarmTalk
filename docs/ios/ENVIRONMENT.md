# iOS 개발 환경 — 실측 값 (2026-12-30 이 맥에서 확인)

이 문서는 **추정이 아니라 실제로 명령을 돌려 확인한 값**만 담는다.
맥 환경 준비는 끝났다. 설치할 것이 없다. 처음 되살릴 때(2026-08)의 첫 빌드 기록·당시 기준선은 git 이력에 있다.

## 툴체인

| 항목 | 값 | 확인 방법 |
|---|---|---|
| macOS | 27.2.1 (26B131), arm64, RAM 48GB | `sw_vers` |
| Xcode | **27.3** (Build 27C47) | `xcodebuild -version` |
| `xcode-select` | `/Applications/Xcode.app/Contents/Developer` ✅ | `xcode-select -p` |
| iOS SDK | 27.3 (device) / 27.3 (simulator) | `xcodebuild -showsdks` |
| **AlarmKit.framework** | device SDK·simulator SDK 양쪽에 존재 ✅ | SDK `System/Library/Frameworks` 직접 확인 |
| 시뮬레이터 런타임 | iOS 27.0 · 27.2 · 27.3 | `xcrun simctl list runtimes` |
| 시뮬레이터 기기 | `iPhone 18 Pro` (iOS 27.0) = `2259AC9B-B807-494E-9D0B-1F79B48D1626` — 2026-10-14 새 맥 | `xcrun simctl list devices` |
| Swift | 6.4.4 (swiftlang-6.4.4.3.6) | `xcrun swift --version` |
| XcodeGen | **2.48.0** (Homebrew) | `xcodegen --version` |
| Node / npm | v26.13.1 / 12.2.3 | — |
| Homebrew | 7.0.22 (`/opt/homebrew`) | — |

- 서명·실기기: Apple Developer 계정(팀 ID 는 `Local.xcconfig`, gitignore)과 WiFi 로 페어링된 iPhone 14 Pro 가 있다 —
  설치 절차는 `CLAUDE.md` 「iOS 실기기 설치」.
- **`GoogleService-Info.plist` 는 없고 필요 없다.** iOS 푸시는 Firebase 를 거치지 않는다 — 서버가 APNs 에 직접 쏜다
  (`packages/backend/src/lib/apns.ts` · `apps/ios-native/AlarmTalk/PushNotificationCoordinator.swift`).

## 빌드 / 테스트 명령 (검증된 것)

```bash
cd /Users/kimgyuwon/Desktop/AlarmTalk/apps/ios-native
xcodegen generate

# 빌드
xcodebuild -project AlarmTalkNative.xcodeproj -scheme AlarmTalk -configuration Debug \
  -destination "id=2259AC9B-B807-494E-9D0B-1F79B48D1626" -packageAuthorizationProvider netrc \
  -skipPackagePluginValidation -derivedDataPath DerivedData/Simulator CODE_SIGNING_ALLOWED=NO build

# 테스트 — ad-hoc 서명 필수
xcodebuild -project AlarmTalkNative.xcodeproj -scheme AlarmTalk -configuration Debug \
  -destination "id=2259AC9B-B807-494E-9D0B-1F79B48D1626" -packageAuthorizationProvider netrc \
  -skipPackagePluginValidation -derivedDataPath DerivedData/Simulator \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_REQUIRED=NO CODE_SIGNING_ALLOWED=YES \
  GENERATE_INFOPLIST_FILE=YES -testLanguage ko -testRegion KR test
```

`-packageAuthorizationProvider netrc` 가 없으면 이 맥의 SwiftPM 이 키체인 창을 기다리며 멈춘다(`CLAUDE.md`).

**함정 3가지 (전부 실제로 겪었다)**

1. `CODE_SIGNING_ALLOWED=NO` 로 **테스트**를 돌리면 엔타이틀먼트가 안 붙어
   `KeychainStore.saveSession` 이 `errSecMissingEntitlement` 로 죽는다. 위 ad-hoc 조합이 정답이며
   삭제된 CI(`git show 78424780^:.github/workflows/ios-build.yml`, 커밋 `0d6c276c`)에서 복원했다.
2. **같은 이름의 시뮬레이터를 새로 만들지 마라.** 같은 이름이 둘이 되면 이름으로 고른 destination 이
   `Unable to find a device ... multiple devices matched` 로 실패한다. 위 UDID 를 써라.
3. `apps/ios-native/scripts/build-debug.sh` 는 destination 이 `generic/platform=iOS`(**실기기**)라
   시뮬레이터 작업에 그대로 쓰면 안 된다.

## 밤샘 실행 (절전)

이 맥북은 절전 설정이 `sleep 1`(유휴 1분)이라 그냥 두면 몇 분 만에 잠든다.

```bash
# 화면은 꺼지되 시스템은 안 자게
caffeinate -i -s &
# 확인
pmset -g assertions | grep PreventUserIdleSystemSleep   # 1 이어야 함
```

- **화면 꺼짐·화면 잠금은 작업에 영향 없다.**
- ⚠ **덮개를 닫으면 `caffeinate` 와 무관하게 잠든다.** 열어 둘 것.
- ⚠ **전원 어댑터를 꽂을 것.** 배터리로는 컴파일 부하에서 밤을 못 넘긴다.
  (`-s` 는 AC 전원일 때만 적용된다.)
