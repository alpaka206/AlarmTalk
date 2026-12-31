# AlarmTalk — Claude Code 작업 노트

목소리 알람 앱(모노레포):
- `packages/backend` — Cloudflare Workers + Hono + Turso(libSQL). 라우트 `src/routes`, 마이그레이션 `src/lib/migrations.ts`.
- `packages/shared` — zod 스키마(`src/schemas`), 백엔드·클라 공용 계약.
- `apps/android-native` — Kotlin/Compose. dev/prod product flavor.
- `apps/ios-native` — SwiftUI. **2026-08-06 되살렸다**(develop 에 머지 완료).
  탭 구성·화면 구성 모두 안드로이드와 같다(알람/목소리/더보기) — 「iOS 는 안드로이드를
  원본으로 삼는다」 절 참조. 빌드·테스트는 XcodeGen(`project.yml`)으로
  `AlarmTalkNative.xcodeproj` 를 만든 뒤 시뮬레이터에서 돌린다 — 상세는 `docs/ios/`.
  **App Store 에 있다**(첫 게재 2026-09-22). 스토어 상태는 여기 말고 [`docs/qa/dev-test-handoff.md`](docs/qa/dev-test-handoff.md)
  「스토어 상태」 절이 최신이다 — **회차마다 바뀌는 값을 이 파일에 베끼지 말 것.**
  CI 는 2026-09-08 에 복구했다(`.github/workflows/ios-build.yml` — 유닛 테스트 + Release 빌드,
  **필수 체크는 아니다**). **Apple 개발자 계정은 이미 있다**(Team `<팀 ID>` — `Local.xcconfig`,
  gitignore). 제출 절차는 `docs/ios/APPLE-ACCOUNT-SETUP.md`.

## iOS 실기기 설치 (테스트 아이폰은 **WiFi** 로 붙는다)
- **아이폰은 케이블이 아니라 WiFi 로 페어링돼 있다.** 목록·설치 모두 `devicectl` 로 한다:
  `xcrun devicectl list devices` → `이스트의 iPhone (3)`(iPhone 14 Pro).
  안 보이면 케이블을 찾지 말고, 같은 WiFi 인지와 Xcode 의 기기 페어링이 살아 있는지 본다.
- 빌드(기기용, 서명 포함) → 설치:
  ```
  cd apps/ios-native && xcodebuild -project AlarmTalkNative.xcodeproj -scheme AlarmTalk \
    -configuration Debug -destination 'id=<UDID>' -skipPackagePluginValidation \
    -xcconfig Local.xcconfig -allowProvisioningUpdates -derivedDataPath DerivedData/Device build
  xcrun devicectl device install app --device <UDID> DerivedData/Device/Build/Products/Debug-iphoneos/AlarmTalk.app
  ```
- ⚠ `scripts/build-debug.sh` 는 `CODE_SIGNING_ALLOWED=NO` + `generic/platform=iOS` 라
  **기기에 설치할 수 없는 산출물**을 만든다. 컴파일 확인용이지 설치용이 아니다.
- ⚠ 시뮬레이터 테스트는 별도다(`-destination "id=2259AC9B-B807-494E-9D0B-1F79B48D1626"` — 이 맥의 iPhone 18 Pro,
  iOS 27.0. 2026-10-14 새 맥으로 옮기며 바뀌었다). 기기용 빌드와 파생 데이터를 섞지 말 것 — 서명 설정이 달라 재빌드가 길어진다.
- ⚠ 이 맥의 `xcodebuild` 에는 `-packageAuthorizationProvider netrc` 를 붙인다 — 없으면 SwiftPM 이 키체인 창을 기다리며 멈춘다.
- **산출물·로그·테스트 기록은 프로젝트 안의 기존 경로에 둔다**(2026-09-14 사용자 지시).
  iOS는 `apps/ios-native/DerivedData/` 아래에 기기·시뮬레이터·Release 경로를 나누고,
  Android는 기존 `apps/android-native/app/build/`를 쓴다. 임시 폴더로 빼지 않는다.
  시뮬레이터 테스트도 기존 CI처럼 ad-hoc 서명(`CODE_SIGN_IDENTITY=-`,
  `CODE_SIGNING_REQUIRED=NO`, `CODE_SIGNING_ALLOWED=YES`)과 `-testLanguage ko -testRegion KR`로 실행한다. 서명을 끄면
  Keychain을 사용하는 테스트가 entitlement 오류 `-34018`로 실패한다.
- `apps/landing` — 웹 랜딩.

## 배포 / 환경
- **dev 백엔드**: https://api-dev.alarm-talk.com — `develop` 푸시(=PR 머지) 시 자동 배포 + DB 마이그레이션(Deploy Backend 워크플로).
- **prod 백엔드**: https://api.alarm-talk.com — `main` 푸시 시 자동 배포 + DB 마이그레이션(같은 워크플로, 빌링 테스트용).
- ⚠ **prod DB 전체 초기화는 하지 않는다(2026-08-01 확정).** 베타 테스터 계정·데이터가 이미 들어 있다(대부분 무료 플랜).
  - 금지: DB 리셋·재생성으로 스키마를 맞추는 것. 스키마 변경은 **append-only 제자리 마이그레이션**으로만.
  - 허용: **안 쓰는 컬럼·인덱스는 실데이터가 있어도 `DROP`** 한다(그 컬럼 값만 사라지고 계정·알람 행은 보존된다). "어차피 지울 DB" 를 근거로 삼지는 말되, 사장 스키마를 남겨 둘 이유도 없다.
  - 순서: 되돌릴 수 없는 DDL 은 dev 배포로 먼저 검증하고 prod(`main`)는 그 뒤에 올린다.
- ⚠ **배포가 마이그레이션보다 먼저 돈다 — 새 컬럼을 쓰는 코드에는 창(window)이 있다.**
  마이그레이션은 **배포된 워커의** `POST /api/init-db` 로 실행된다(`packages/backend/scripts/run-remote-migrations.ts`).
  새 마이그레이션 코드가 워커에 올라가 있어야 돌릴 수 있으니 **순서를 뒤집을 수 없다** —
  CI 에 Turso 자격증명이 없어 DB 를 직접 마이그레이션하는 경로도 없다. 그래서 배포 직후
  최대 ~1분(워커 전파 대기 12회×5초 + 실행) 동안 **새 코드가 옛 스키마 위에서 돈다.**
  - **새 컬럼을 참조하는 경로는 반드시 fail-closed 로 둔다.** 컬럼이 없으면 트랜잭션이
    통째로 롤백돼 500 이 나야 한다 — 사용자는 재시도하면 되고 잃는 게 없다.
  - **"옛 스키마도 견디게" 만들지 말 것.** 쓰기 경로에서 새 컬럼만 빼고 진행하면 그
    한 번의 요청이 **영구히 잘못된 행**을 남긴다(예: 목소리 제자리 교체가 교체 표식
    `custom_audio_invalidated_at` 없이 프로필만 바꿈 → 푸시를 놓친 다른 기기의 직접 입력 알람이
    지운 목소리로 계속 운다). 재시도 가능한 실패를 영구 데이터 손실과 바꾸는 짓이다.
  - 읽기 경로는 클라가 이미 실패를 견디는지 확인한다(예: 진입 갱신 — 실패한 회차는 60초 창을
    열지 않아 다음 진입이 곧바로 다시 받는다).
  - 마이그레이션이 실패하면 워크플로가 **빨간불로 죽는다**(러너가 throw). 창이 조용히
    길어지지는 않는다.
- ⚠ **법무 문서 버전(`CURRENT_POLICY_VERSION`)은 앱 릴리스와 짝을 맞춰 올린다.**
  문서 전문은 **APK/IPA 에 실려** 있고(빌드 시 `docs/legal` 복사 → `BuildConfig.LEGAL_POLICY_VERSION`),
  앱은 그 값을 `document_version` 으로 보낸다. 서버가 먼저 올라가면
  `POST /user/consents` 가 **409 POLICY_VERSION_MISMATCH** 로 전부 거부하고, 앱은 그걸
  '업데이트 필요' 차단 화면으로 처리한다 — **받을 새 버전이 스토어에 없으면 신규 가입과
  재동의가 통째로 막힌다.**
  ⚠ **2026-10-16(버전 6)부터 순서가 반대다 — 서버 먼저.** 서버가 개정 동안 앞 버전도 받는다
  (`ACCEPTED_POLICY_VERSIONS` — `docs/spec/consent.md`): 새 버전 상수와 받는 목록을 **main 에 먼저** 내고, 그 뒤에
  새 문서를 실은 앱을 게재한다. 옛 앱은 앞 버전으로 계속 받히고, 새 앱도 게재되는 순간부터 받힌다. 앞 버전은 그
  문서를 실은 앱을 `minSupported` 로 막은 뒤 목록에서 지운다.
  ⚠ 재동의를 요구하는 개정(최소 버전을 올릴 때)도 **앱 먼저로 돌아가지 않는다** — ① 서버가 새 버전도 받게 하되 최소
  버전은 그대로 ② 새 문서를 실은 앱 게재·`minSupported` 로 옛 앱 막기 ③ 그 뒤에 최소 버전을 올리고 앞 버전을 목록에서
  지운다. 앱을 먼저 내면 옛 서버가 새 버전을 409 로 막고, ②보다 먼저 최소 버전을 올리면 옛 앱이 재동의를 못 낸다.
  (옛 규칙 — 앱 먼저: 새 문서를 번들한 앱을 **스토어에 먼저 올린 뒤** 서버의 버전 상수를 main 에 머지한다.)
  강제 업데이트로 구버전을 잘라낼 거면 `app-version.ts` 의 `minSupported` 상향도 **그 릴리스가
  게재된 뒤**여야 한다(안 그러면 받을 게 없는 강제 업데이트로 앱이 벽돌이 된다).
- **init-db 시크릿**: dev/prod 분리. GitHub `INIT_DB_SECRET_DEV`/`INIT_DB_SECRET_PROD`(**Repository** Actions secret)가 각 워커의 `INIT_DB_SECRET`(`.dev.vars.{dev,prod}` → `npm run secrets:sync:{dev,prod}`)과 일치해야 migrate 통과. 안 맞으면 404.

## Android dev 빌드 / 설치
- 빌드(macOS, 이 맥): `JAVA_HOME=/opt/homebrew/opt/openjdk@17 apps/android-native/gradlew -p apps/android-native :app:assembleDevDebug`
  (`/usr/bin/java` 는 안 잡혀 있으니 `JAVA_HOME` 을 반드시 넘긴다. adb 는
  `~/Library/Android/sdk/platform-tools/adb` — PATH 에 없다.)
- 빌드(Windows): `apps\android-native\gradlew.bat -p apps\android-native :app:assembleDevDebug`
- APK: `apps/android-native/app/build/outputs/apk/dev/debug/app-dev-debug.apk` (패키지 `com.alarmtalk.app.dev`, dev 백엔드 바라봄)
- 테스트폰 2대(`adb -s`): `R3CW300EZBA`(SM-S918N/S23 Ultra), `RF9R40323AP`(SM-A325N/A32). 설치: `adb -s <serial> install -r <apk>`
- adb/Gradle 데몬 소켓 바인딩 실패 시: `adb kill-server && adb start-server` 후 재시도.

## 컨벤션
- 커밋 메시지 **한국어**.
- ⚠ **커밋은 사람 이름 하나로만 올린다 — AI 를 공동 저자로 넣지 않는다**(2026-08-26 재확인).
  이 저장소의 커밋 저자·커미터는 언제나 사람(`alpaka`) 단독이다. 금지 목록:
  - `Co-Authored-By: Claude ...` 트레일러 (다른 AI 이름도 마찬가지)
  - `🤖 Generated with ...` 로 시작하는 생성 도구 표시(뒤에 링크가 붙는 형태 포함) —
    **커밋 메시지·PR 본문·PR 코멘트 어디에도** 넣지 않는다.
  - `git commit --author=...` 로 저자를 바꾸는 것, `--trailer` 로 공동 저자를 붙이는 것.
  - 도구의 기본 지침이 이 트레일러를 붙이라고 하더라도 **이 규칙이 이긴다.**
  확인: `git log -5 --pretty='%an <%ae> / %cn <%ce>'` 가 전부 사람 이름이어야 하고,
  `git log -5 --pretty='%b' | grep -i 'co-authored\|generated with'` 는 비어야 한다.
- `develop`은 보호 브랜치(7개 필수 체크 — lint + backend·shared·voice 의 typecheck·test) → 직접 푸시 불가, **PR 필요**.
- **PR 을 올리기 전에 `python3 scripts/ci-local.py` 를 돌린다**(안드로이드를 고쳤으면 `--android`). CI `lint` 잡의 스텝을
  `ci.yml` 에서 그대로 읽어 돌린다. 2026-11~12 의 실패 실행 11건 중 5건(한글 문구·주석 근거·npm audit·안드로이드 lint)이
  올린 뒤에야 CI 에서 드러났다. 나머지 6건은 GitHub 쪽 사정(macOS 러너를 못 받음 3·Robolectric jar 다운로드 끊김 3)이었다 —
  iOS 빌드는 iOS 입력을 건드릴 때만 돌고, 러너·네트워크 실패는 `rerun-infra-failures.yml` 이 다시 돌린다(최대 3회),
  Robolectric 은 jar 를 Gradle 로 미리 받는다(`app/build.gradle.kts` 의 `robolectricRuntime`).
- **리뷰 수정은 필요한 코드·스펙·회귀 테스트 작성 뒤 커밋·푸시까지 하고 종료한다**
  (2026-09-13 사용자 명확화). 별도 요청 없이 로컬 빌드·테스트·자체 전체 점검·추가 리뷰
  요청을 시작하지 않는다. 로컬 빌드는 **`develop → main` 머지가 끝난 뒤** 릴리스 작업에서 다룬다.
  **원격 CI는 실행해도 된다.** 로컬 빌드 제한을 CI에 적용해 취소하거나, CI 완료를 기다리며
  작업을 계속하지 않는다. 기존 워크플로와 보호 브랜치의 필수 체크는 유지한다.
  `ci` 라벨은 자동으로 붙이거나 재부착하지 않는다. 실행하지 않은 검사는 통과로 적지 않는다.
  보호 설정을 우회하거나 변경하지 않는다.

### 입력/SQL 보안 규약 (백엔드)
2026-07-01 입력·SQL 인젝션 전면 감사 결과 현행 코드는 이미 안전. 아래 패턴을 **회귀 방지 규약**으로 고정한다(신규 라우트 추가 시 코드리뷰 체크):
- **SQL은 항상 `?`-바인딩.** `db.execute({ sql, args })` 의 `sql` 문자열에 사용자 값을 `${}`/문자열 결합으로 넣지 **말 것**. 값은 예외 없이 `args` 배열로.
  - 동적 `${}`가 허용되는 경우는 **개발자 고정 조각뿐**: IN 절 플레이스홀더 생성기(`lib/caller-ids.ts`의 `inPlaceholders` 등, 값 개수만큼 `?` 생성), 화이트리스트 컬럼 조각(`voice-profile.ts`의 `updates.push('name = ?')`), 고정 리터럴 절/테이블명. 컬럼/테이블명을 사용자 입력에서 파생하지 말 것.
  - LIKE 검색: 절은 `LIKE ?`, 패턴 `%${q}%`는 **값으로만** 만들어 `args`에 push하고, 와일드카드(`%`,`_`)는 `ESCAPE`로 이스케이프.
- **필터/식별자 검증 후 바인딩**: 식별자·날짜는 `lib/validate.ts`의 `UUID_RE`(`tts.ts`·`voice-profile.ts`), `holiday.ts`의 `DATE_RE`처럼 형식 검증 후 `?`-바인딩.
- **페이지네이션 상한**: `limit`/`offset`은 `Math.min(...,100)`/`Math.max(...,0)`로 클램프 후 바인딩(신규 리스트 엔드포인트 필수).
- **요청 입력 검증**: 바디는 `@alarmtalk/shared` zod 스키마로 `safeParse`, 경로/쿼리 파라미터도 검증·바운드.
- **IDOR 방어**: 클라 제공 id/code는 조회·수정·삭제 전 소유권 확인(`WHERE ... AND user_id = ?` 게이트, cross-tenant 참조는 조회 조건 안에서 판정). 예: `voice-profile.ts`의 목소리 조회·수정·삭제(`WHERE id = ? AND user_id = ?`).
- ⚠ **문구 오디오를 누가 받는가는 `GET /tts/messages/:id/audio` 한 곳이 정한다**(2026-10-29). 예전에는 알람 쓰기의 `messageBelongsToCaller`·`voiceProfileBelongsToCaller` 와 한 쌍이라 항상 같이 고쳤다(어긋나면 **들리는데 저장이 안 되거나**(2026-08-05 실기기) **저장은 되는데 받을 수 없는** 알람이 생겼다, Codex #685). 서버 알람 사본(마이그레이션 #147)과 함께 쓰기 쪽을 지워 이제 이 라우트가 유일한 판정이다. 허용 갈래는 **둘**이다: **내 문구**(그 목소리가 내 목소리이거나 시스템 목소리) / **시스템 스톡 프리셋**(초안 목소리의 문구는 어느 갈래로도 못 지난다). 거기에 플랜을 더 본다 — 시스템 목소리는 누구나, 내 목소리는 `hasPersonalVoiceAccess`(원시 `users.plan` 이 유료 — 스토어 구독뿐이다)일 때. 판정은 SQL 에 목록을 베끼지 말고 헬퍼로. 같은 플랜 그룹이 공유한 목소리의 갈래와 그 주인의 원시 플랜 규칙은 2026-10-20 커플·가족 이용권과 함께 지웠다 — 되살리지 말 것. 옛 앱(1.2.x)이 부르던 `POST/PATCH/DELETE /alarm` 은 1.3 강제 업데이트(안드로이드 39·iOS 15) 뒤 라우트째 지웠다(404) — 알람 쓰기 라우트를 되살리지 말 것. 막을 것은 재생이고 재생은 오디오 라우트가 막는다. 상세: `docs/spec/billing-lifecycle.md` 「목소리 기능의 유료 판정」.
- **R2 object key**: 사용자 파생 세그먼트는 `encodeURIComponent`+새니타이즈 또는 JWT `sub`+`crypto.randomUUID()`로 생성(경로 조작 차단).
- **길이 상한은 서버에도 둔다.** 클라의 `take(n)` 은 앱을 거칠 때만 유효하다 — 직접 호출하면
  거대한 문자열이 조회·쓰기 트랜잭션까지 그대로 흘러간다(`POST /code/register` 가 실제로 그랬다).

### 입력 규칙은 한 곳에서만 (앱 1차 · 서버 2차)

⚠ **계정 닉네임은 2026-10-29 에 없앴다**(오너 — 혼자 쓰는 앱이라 부를 이름이 필요 없다). 가입·구글·애플에서 이름을 받지 않고
두 앱에 닉네임 화면이 없다. `users.name` 칸도 지웠다(마이그레이션 #146). 옛 앱(1.2.x)을 위해 응답에 싣던 빈 `name` 과 옛 앱이
보낸 이름을 받던 갈래(가입 `name`·애플 `full_name`·`PATCH /user/me` 의 이름만 온 요청)도 1.3 강제 업데이트 뒤 지웠다 —
1.3.0 안드로이드는 없는 `name` 을 `AuthSessionStore.normalizeUser` 에서 빈 문자열로 채우고, iOS 는 그 칸을 읽지 않는다.
아래 규칙은 **목소리 프로필 이름·호칭**에 그대로 쓰인다(`normalizeDisplayName` 이 그 둘에 쓰인다).
같은 값에 규칙이 여러 개면 **가장 느슨한 경로가 실질 규칙**이 된다. 실제로 표시 이름이
가입 64자·trim 없음 / `PATCH /user/me` 30자 / 구글 로그인 무검증 으로 갈라져 있었다.

- **표시 이름**: `@alarmtalk/shared` 의 `normalizeDisplayName` 이 **글자
  규칙의** 유일 출처. 새 경로가 이름을 받으면 자체 `trim()`/`max()` 를 쓰지 말고 이걸 가져다
  쓴다. **외부 신원공급자(구글)가 준 이름도 외부 입력**이다.
- **길이 상한도 shared 에만 둔다**: 목소리 프로필 이름 `VOICE_NAME_MAX_LENGTH`(50) — 사람
  이름이 아니라 라벨("엄마 목소리(2024년 녹음)")이라 여유를 둔다(계정 닉네임의 30자 상한은 닉네임과 함께 지웠다).
  앱에도 같은 값의 `VoiceNameMaxLength` 를 두고 리터럴을 쓰지 않는다 —
  앱이 더 느슨하면 서버에서 거절당하고, 더 빡빡하면 서버가 허용하는 이름을 못 쓴다.
- **앱 1차 방어선**: `ui/components/CodeRedeemField.kt` 의 `sanitizeUserText` /
  `sanitizeDisplayName`. 새 입력창은 `onValueChange` 에서 이걸 통과시킨다.
- **거르는 것**: 제어문자(로그·CSV 를 깨고 TTS 낭독을 망친다), 제로폭(U+200B~, U+FEFF —
  눈에 같아 보이는데 다른 값이라 사칭에 쓰인다), 양방향 제어문자(U+202A~, U+2066~ — 보이는
  글자 순서를 뒤집는다). 줄바꿈·탭은 **지우지 않고 공백으로** 바꾼다(지우면 `김`+개행+`규원`
  이 "김규원" 으로 붙어 없던 한 단어가 된다). 길이는 **정리한 뒤** 센다.
- **남기는 것**: 따옴표·세미콜론·하이픈 등 문장부호. "O'Brien" 은 정당한 이름이고, 막는 건
  주입 방어가 아니라 이름을 못 쓰게 하는 것이다 — 주입은 `?`-바인딩이 막는다.
- **자를 때 서러게이트 쌍을 가르지 말 것.** JS `slice`·코틀린 `take` 는 UTF-16 코드 유닛
  단위라, 29자 뒤에 이모지가 오면 상한 30에서 앞쪽 절반만 남아 깨진 문자가 그대로 DB·JWT 에
  실린다. 앱은 `takeWithoutSplittingPairs` 를 쓴다(서버는 상한을 넘으면 자르지 않고 거부한다).
- **거부와 다듬기를 구분한다.** 사용자가 직접 친 값은 거부해 알려 주고, 외부에서 받은 값은 거부해 봐야
  알려 줄 사람이 없으니 다듬어 쓴다(예전의 구글 이름 — 닉네임과 함께 지웠다).
- **말없이 자르지 말 것.** 상한에서 입력은 막되(`takeWithoutSplittingPairs`), 넘겨 치는
  순간 입력창 아래에 이유를 띄운다(`auth_error_name_too_long`). 항상 켜진 카운터(7/30)는
  넘기 전까진 알려 줄 게 없어 두지 않는다. 주의: 잘라서 돌려준 값을 IME 가 그대로 되돌려
  보내므로, 경고 플래그는 **상한과 정확히 같을 때 건드리지 않아야** 곧바로 꺼지지 않는다.
- 회귀 방지 테스트: `apps/android-native/.../InputSanitizerTest.kt`, `packages/shared/test/schemas.test.ts`.

### 디자인 토큰 (Android Compose)
새 화면/컴포넌트는 **생 리터럴 대신 토큰**을 가져다 쓴다. 단일 출처 두 곳:
- **모서리 반경**: `ui/components/WakerDesign.kt` 의 `Waker*Shape` 토큰이 유일 출처.
  - `WakerTileShape`(12, 작은 타일·아이콘박스·인라인배너) / `WakerChipShape`(14, 칩·세그먼트·작은카드/행) / `WakerInputShape`·`WakerButtonShape`·`WakerPanelShape`(18, 입력·버튼·표준 카드/패널) / `WakerCardShape`(22, 큰 카드·다이얼로그 컨테이너) / `WakerHeroShape`(24, 히어로 카드) / `WakerDialogShape`(28, 대형 다이얼로그) / `WakerSheetShape`(상단만 28, 바텀시트 컨테이너) / `WakerPillShape`(999, 캡슐).
  - `RoundedCornerShape(n.dp)` 를 새로 박지 말 것. `MaterialTheme.shapes` 도 이 토큰에서 파생됨.
  - **예외(토큰화 안 함)**: `CircleShape`(원형 아바타/FAB/점), `AlarmRow` 스와이프 비대칭 shape, 타임휠 전용 컨테이너(34dp), `IosAlertDialog` 컨테이너(**34dp** — iOS 26 실측. 14 는 iOS 7~18 시절 값이라 되돌리지 말 것, 아래 「모달」 절 참조). (`RingingActivity` 는 예외가 아니다 — 슬라이더·스누즈까지 `WakerPillShape` 로 옮겼다.)
- **색**: `theme/AlarmTalkTheme.kt` 의 `colorScheme` 가 유일 출처. 항상 `MaterialTheme.colorScheme.*` 로 소비, **생 `Color(0x…)` 금지**.
  - 오버레이 스크림은 `WakerScrimColor`(WakerDesign.kt) 사용.
  - **`surfaceContainer*` 5종을 비워 두지 말 것**(Lowest/Low/기본/High/Highest, 라이트·다크 양쪽). 우리가 직접 그리는 화면은 `surface` 를 쓰니 티가 안 나지만, **프레임워크가 그리는 팝업**(드롭다운 메뉴 등)은 이 역할을 읽는다 — 비워 두면 M3 기본 무채색 회흑이 네이비 화면 위에 회색 상자로 얹힌다(2026-08-04 실제 발생).
  - 문서화된 예외: 알림 팩토리(Notification accent — `RingingNotificationFactory.kt`·`SocialNotificationFactory.kt`), 동의 화면 브랜드 비주얼(`ConsentScreen`), 배경 그라데이션(`WakerDesign.kt` 의 `HomeGradientDark/Light`·`homeGradientBrush()` — 로그인 딥네이비 감성을 모든 탭과 하위 전체화면에 재현, 라이트/다크 2종). (`RingingActivity` 는 더 이상 예외가 아니다 — 전부 `MaterialTheme.colorScheme` 로 옮겼다.)
- **카드 안의 행 구분선**: `WakerRowDivider`(글자색 8%, WakerDesign.kt) / iOS `theme.palette.rowDivider`. 카드는 테두리로 이미
  구분되므로 행 구분선을 `outlineVariant` 로 그리지 않는다 — 같은 세기면 선이 두 겹으로 읽힌다(2026-12-21 오너 선택). 들임은
  **행의 글자 시작선**에 맞춘다(설정 카드는 `SettingsRowDivider` / iOS `SettingsDivider`). 카드 테두리(`wakerCardBorder`)는
  옅게 하지 않는다 — 다크에서 유일한 카드 경계다. 카드 밖의 선(선택 시트·모달 머리·편집기 하단 바)은 `outlineVariant` 그대로다.
- **동작(애니메이션) 원칙**: 웹 쪽 가이드(ease-out 진입, 눌림 스케일, 중단 가능한 보간)를
  Compose 로 옮긴 것이다 — 코드가 아니라 원리로 번역한다.
  `ease-out` 진입 → `FastOutSlowInEasing` / `spring(DampingRatioNoBouncy)`,
  `scale(0.97) :active` → `interactionSource` + `graphicsLayer`(`wakerPressScale`, WakerDesign.kt),
  transition 의 보간·중단 가능성 → `Animatable`(`snapTo`/`animateTo` + `initialVelocity`),
  `prefers-reduced-motion` → 시스템 애니메이션 스케일 존중(기본 Compose 애니메이션은 자동).
  ⚠ 진입/퇴장을 같은 속도로 두지 말 것 — 퇴장이 더 빨라야 한다. 키보드처럼 **연타되는
  자리에는 애니메이션을 아예 넣지 않는다**(중간에 끊겨 더 어지럽다).
- **화면 전환**: `ui/app/AlarmTalkApp.kt` 의 `PushEnterTransition`·`PushExitTransition`·
  `PushPopEnterTransition`·`PushPopExitTransition` 네 짝이 유일 출처(220ms).
  - ⚠ **붙이는 자리는 `NavHost` 하나다 — 라우트마다 붙이지 말 것.** Navigation Compose 는
    들어오는 전환을 **목적지**에서, 나가는 전환을 **떠나는 화면**에서 가져온다. 하위 화면에만
    붙이면 탭 → 편집기에서 **편집기만** 밀려 들어오고 탭은 제자리에서 페이드해, 한 겹만
    움직이고 그 사이 두 화면이 겹쳐 비친다(2026-08-26 에 그렇게 두 번 만들었다).
  - **판정은 `isBottomBarTab()` 하나.** 하단바가 그리는 셋(알람·목소리·더보기)끼리는 페이드,
    나머지는 전부 push 다. 탭은 위계 없는 옆걸음이라 밀면 뒤로가기처럼 읽힌다.
    ⚠ **이용권은 `NativeTab` 값이어도 탭이 아니다** — 더보기에서 들어가는 하위 화면이라
    push 다(`navigateTopLevelTab` 이 그것만 `popUpTo` 없이 쌓는 것과 같은 이유).
  - 나가는 화면은 화면의 **1/4** 만 민다 — 전폭으로 밀면 되돌아올 때 튄다.
  - iOS 는 `NavigationStack` + `.navigationDestination` 의 **시스템 push** 를 그대로 쓴다
    (가장자리 스와이프 뒤로가기가 딸려 온다). 이 토큰은 그 결을 안드로이드에 맞춘 것이다.

### 디자인 토큰 (iOS)

같은 규약이 iOS 에도 적용된다. 값은 안드로이드와 **같은 숫자**다.

- **모서리 반경**: `AlarmTalkShapes` 하나다(환경 — `theme.shapes.*`). 환경을 안 받는 자리는
  `AlarmTalkShapes.default.*` 를 쓴다(정적 `AlarmTalkTheme.Shape` 는 쓰는 곳이 없어 2026-12-17 에 지웠다).
  - 매핑: `extraSmall`(12) / `small`(14 = `WakerChipShape`) / `medium`·`vocaButton`(18 =
    `WakerButtonShape`·`WakerInputShape`) / `vocaCard`(22 = `WakerCardShape`) / `large`(24) /
    `extraLarge`(28).
  - ⚠ **생 숫자(`cornerRadius: 14`)를 새로 박지 말 것.** 2026-08-07 전에는 iOS 가 47곳에서
    생값을 썼고, 안드로이드에 없는 10·16 같은 값이 섞여 **같은 카드가 화면마다 다른 반경**
    으로 그려졌다(카드 16 vs 22, 칩 10 vs 14).
  - **예외(토큰화 안 함)**: 진행바 채움처럼 4~8 짜리 장식 도형. 안드로이드에 대응이 없다.
- **색**: `theme.palette.*`(환경) 하나다. 환경을 안 받는 자리(AlarmKit tint 등)는 `AlarmTalkPalette.dynamic.*`,
  스크림은 `AlarmTalkTheme.scrim`(정적 `AlarmTalkTheme.primary`·`.text` 등은 2026-12-17 에 지웠다).
- ⚠ **"안드로이드가 더 커 보인다" 는 대개 토큰이 아니라 기기 설정이다**(2026-08-17 실측).
  같은 토큰인데 두 기기가 다르게 그리는 이유는 둘이 겹친 것이다:
  - **안드로이드는 `sp` 라 시스템 글꼴 크기를 곱한다.** 테스트폰(SM-A325N)은
    `settings get system font_scale` 이 **1.1** 이었다. 실제로 1.0 으로 바꿔 재보니
    같은 글자의 높이가 80→74px, 68→63px 로 줄었다(≈8%, 되돌려 놓았다).
  - **iOS 는 당시 설정을 아예 무시하고 있었다 — 2026-08-17 에 고쳤다.** `AlarmTalkTypography`
    가 `Font.custom(_, size:)` 를 `relativeTo:` 없이 쓰고 있어 **Dynamic Type 을 따르지
    않았다.** 그 아이폰은 `preferredContentSizeCategory` 가 **M**(기본 L 보다 한 칸
    작음)이라 시스템 `.body` 는 16pt 로 그려지는데, 우리 글자는 그대로 17pt 였다.
    지금은 두 오버로드 모두 `relativeTo:` 를 넘긴다(`AlarmTalkTypography.pretendard`) —
    **빼지 말 것.**
  즉 두 기기가 **두 칸 어긋난 채** 비교되고 있었다. **토큰을 깎아 맞추지 말 것** —
  그러면 1.0 인 기기에서 iOS 보다 작아지고, 사용자가 키운 글꼴을 앱이 도로 취소한다.
  맞춰 보려면 두 기기의 글자 크기 설정을 같은 칸에 두고 비교한다.
- **글자 크기가 자리를 넘칠 때**: 무조건 줄이지 않는다. 기준은 `WakerDesign.kt` 의
  `fitToWidthScale` 주석에 표로 있다 — **줄바꿈으로 흐를 수 없는 자리**(울림 시계·타임휠·
  하단 버튼 라벨)만 줄이고, 본문·제목·목록 행은 커지게 둔다. 전부에 걸면 사용자가 키운
  글꼴 설정을 앱이 도로 취소하는 셈이다.

### 입력 중 바깥을 누르면 입력이 끝난다 (양 앱)

**입력창을 누르는 것이 아니라면 어디를 누르든 편집이 끝난다**(2026-08-27 지시). 규칙은 두
쪽이고 **둘을 같이** 지켜야 한다 — 한쪽만 보면 반대편이 조용히 깨진다:
- 밖을 눌렀는데 키보드가 남으면 요청한 동작이 아니고,
- **입력칸을 눌렀는데 키보드가 내려가면 글자를 아예 못 친다.**

- **Android**: `ui/components/ClearFocusOnOutsideTap.kt` 의 `Modifier.clearFocusOnOutsideTap()`.
  ⚠ **`detectTapGestures` 로 만들지 말 것** — 그러면 입력칸 탭까지 부모가 받아 눌러도
  초점이 곧바로 풀린다. **Final 패스**에서 받는다.
  ⚠ **소비 여부로 가르지 말 것**(2026-08-28 정정). '아무도 소비하지 않은 탭' 만 받으면
  **버튼·슬라이더·목록 행을 눌렀을 때 키보드가 남는다** — 소비하는 건 입력칸만이 아니다.
  판정은 **입력칸이 스스로 찍는 표시**(`Modifier.textInputTapTarget()`, Initial 패스)로 한다.
  **새 입력칸에는 그 표시를 붙일 것** — 안 붙이면 그 칸을 눌러도 키보드가 내려간다.
  (읽기 전용 드롭다운 트리거처럼 입력칸이 아닌 것에는 붙이지 않는다.)
  ⚠ **뒤에 레이어를 까는 방식도 안 된다** — 스크롤 컨테이너가 탭을 소비해 닿지 않는다.
  거는 자리 다섯: `AlarmTalkApp`(본체) / `AuthBackdrop`(시작·동의) /
  `IosAlertDialog`(알럿은 **자기 창**이라 본체 제스처가 닿지 않는다) / `AlarmEditorScreen` /
  `VoiceProfileManagementPanel` 의 목소리 등록 `Dialog`(같은 이유 — 자기 창이다).
  ⚠ **새 `Dialog`·`ModalBottomSheet` 에 입력칸을 넣으면 거기에도 걸어야 한다.** 창이 다르면
  본체 제스처가 닿지 않는다 — 판정은 "그 입력칸이 본체 창 안에 있는가" 하나다.
- **iOS**: `KeyboardDismissGesture` — 창에 단 UIKit 탭 인식기가 **터치가 입력 컨트롤 위인지**를
  델리게이트에서 가른다(`cancelsTouchesInView = false`).
  ⚠ **`simultaneousGesture` 로 만들지 말 것** — 모든 탭에 함께 발화해 방금 focus 된 칸을
  도로 내려놓는다.
  ⚠ **`resignFirstResponder` 만으로는 부족하다.** `@FocusState` 를 쓰는 화면은 그 값이
  true 인 동안 SwiftUI 가 **곧바로 다시 focus** 한다 — `.alarmTalkEndEditing` 알림을 받아
  상태를 직접 풀어야 하고, 인라인 입력은 **칸 자체를 걷어내야** 한다(`TimeWheelPicker`).
- 회귀 테스트: `AlarmTalkUITests/TapOutsideEndsEditingUITests`.
  ⚠ 그 테스트에서 **타임휠 영역을 '바깥' 으로 고르지 말 것** — 거기 숫자를 누르면 입력이
  다시 열려서 고쳐도 실패한다(2026-08-27 에 그 좌표로 오판했다).

### 모달 = `IosAlertDialog` 하나 (Android)

알럿 껍데기는 **하나뿐**이다: `ui/components/IosAlertDialog.kt`. 새 모달을 만들 때 M3
`AlertDialog` 를 직접 쓰거나 전용 껍데기를 새로 만들지 말 것 — 2026-08-04 정리 전에는
껍데기가 셋이었고(`IosAlertDialog` / `VoiceFormDialog` / 화면별 M3 `AlertDialog`), 폭·모서리·
버튼 높이·글자 크기가 조금씩 달라 화면을 옮길 때마다 다른 앱처럼 보였다.

- **입력이 있는 알럿도 이걸 쓴다.** `content` 슬롯(메시지와 버튼 사이)에 `IosAlertField` 를 넣는다.
  적용된 곳: 스누즈 직접 입력·직접 문구·목소리 이름 변경. (유료 게이트의 코드 입력 알럿은
  2026-10-14 에 없앴다 — 아래 「유료 기능은 스토어 결제로만 연다」.)
- **`IosAlertField` 를 M3 `OutlinedTextField` 로 바꾸지 말 것.** 시도했다가 되돌렸다 — M3 는
  최소 높이 56dp 라 알럿 안에서 비율이 깨진다(`IosAlertField` 는 48dp).
- ⚠ **입력칸은 한 줄 캡슐 하나다 — 여러 줄 칸을 되살리지 말 것**(2026-11-22 오너 "빈칸 디자인도 통일").
  iOS 시스템 알럿 입력칸과 같다(실측 h=48·r=24, **테두리 없이** 알럿 바탕보다 한 단계 밝게 채움 — iOS 27).
  직접 입력이 높이 108 의 여러 줄 상자(테두리 있음)였을 때 두 앱의 칸이 다른 물건처럼 보였다.
- ⚠ **입력이 있는 알럿은 폼처럼 그린다**(2026-08-17). **입력칸은 글자 여백(30)이 아니라 버튼
  여백(16)** 을 쓰고(세로로 맞닿은 두 상자의 폭이 다르면 그 어긋남만 눈에 걸린다), 제목만 있어도
  왼쪽 정렬이다(입력칸 글자와 시작점을 맞춘다). 칸 아래 오류 줄도 왼쪽이다.
- ⚠ **정렬을 줄 수로 가르지 않는다 — 본문이 있으면 왼쪽, 제목 한 줄뿐이면 가운데**(2026-11-22
  오너 "통일"). 아이폰(iOS 27) 시스템 알럿이 그렇다(시뮬레이터 실측 — `-UIPreviewEditorAlert`).
  예전에는 iOS 26 실측(2026-08-11)대로 본문이 한 줄이면 가운데·여러 줄이면 왼쪽이라, 같은 제목의
  알럿이 본문 길이 하나로 가운데·왼쪽을 오갔다. iOS 는 시스템 `.alert` 그대로 둔다 — 정렬을 바꾸겠다고
  껍데기를 새로 만들면 오히려 원본에서 멀어진다(위 「iOS 는 안드로이드를…」 절).
- **버튼 2개는 가로, 3개 이상은 세로.** iOS UIAlertController 규칙 그대로.
- **닫기(X)를 버튼과 같이 두지 말 것.** '건너뛰기'/'닫기' 와 같은 일을 하는 버튼이 둘이면
  어느 쪽이 취소인지 매번 읽어야 한다. 취소 동작은 액션 하나로만 낸다.
- **취소와 같은 일을 하는 버튼을 두 개 두지 않는다.** 마이크 권한 요청은 '허용하기' 하나만 둔다 — 바깥 탭·뒤로가기가
  이미 취소라, 버튼을 또 그리면 눌러야 할 액션과 무게가 같아진다. ⚠ 알람 권한 게이트는 다르다(2026-11-16 오너) —
  **[닫기][허용하기]** 이고 닫기는 **앱을 끈다**. 바깥 탭·뒤로가기로 닫히지 않는다(`onDismiss` 를 비워 둔다 — 아래
  「알람 권한 3종이 없으면 앱에 들어가지 못한다」).
- **글자 크기는 `IosAlertType` 한 곳에서만** 정한다(Title/Message/Field/Action). 개별 모달에서
  `fontSize` 를 새로 박지 말 것.
- **액션 높이 48dp** — 2026-08-11 시뮬레이터 실측값이다. 44 는 옛 iOS 기준이라 되돌리지 말 것.
- **폼(입력 여러 개 + 저장)은 알럿이 아니다.** 운세 정보·목소리 등록처럼 필드가 여러 개인
  것은 지금대로 폼 모달로 둔다 — 알럿으로 욱여넣지 말 것.

### 알람 권한 3종이 없으면 **앱에 들어가지 못한다** (Android, 2026-11-16 오너)

`POST_NOTIFICATIONS` · `USE_EXACT_ALARM`(구형 기기는 `SCHEDULE_EXACT_ALARM`) ·
`USE_FULL_SCREEN_INTENT` 셋 중 하나라도 없으면(`PermissionSnapshot.alarmReady`), 로그인·동의를 지나 본 화면에
들어서는 순간 권한 게이트가 뜨고 셋이 다 채워질 때까지 닫히지 않는다(`AlarmTalkApp` 의 `alarmPermissionGateDue`).

- 버튼은 **[닫기][허용하기]** 이고 **닫기는 앱을 끈다**(`finishAndRemoveTask` — 취소가 아니다). 바깥 탭·뒤로가기로
  닫히지 않는다. 우회 액션은 두지 않는다(`PermissionGateDialog`).
- 2026-11-16 전에는 **알람 기능만** 막고(목소리 등록·이용권·설정은 권한 없이 썼다) 알람 목록 위 배너가 모자란 권한을
  말했다. 오너가 "진입 못하게 하면 알람 리스트 위에 표시 둘 필요도 없고 깔끔하다" 로 바꿨다 — 배너는 지웠다.
- **iOS 에는 두지 않는다.** 앱이 스스로 꺼지는 버튼과 권한을 앱 사용 조건으로 거는 것은 App Store 심사에 걸린다.
- 차단 게이트(강제 업데이트·교체)와 동의 화면이 먼저다 — 그 위에 겹쳐 뜨지 않는다. 마이크(`RecordAudio`) 요청은 녹음할
  때만 묻는 것이라 예전 그대로다(허용하기 하나, 바깥 탭·뒤로가기로 닫힌다).
- **게이트는 한 번에 하나씩**, 채워지면 다음 미허용 권한으로 자동으로 넘어가고 셋 다 채워지면 스스로 닫힌다
  (`AlarmTalkApp` 의 `permissionGateRequest` LaunchedEffect).
- 실무상 팝업이 뜨는 건 알림 권한뿐이다 — 나머지 둘은 정식 알람 앱이라 시스템이 자동
  부여한다(`USE_EXACT_ALARM` 은 사용자가 회수도 못 한다). 그래도 코드에서 빼지 말 것:
  회수 가능한 구형 기기와 사용자가 설정에서 끈 경우가 남는다.

**정책과 문구를 섞지 말 것.** '필수로 요구한다' 는 우리 규칙이고, '없으면 어떻게 되는가'
는 안드로이드의 사실이다. 둘은 다르다:

| 빠진 권한 | 실제 결과 | 어떻게 말하나 |
| --- | --- | --- |
| 알림 | **울린다.** 알림·헤드업이 안 뜰 뿐이다 — `RingingService` 는 알림 권한을 보지 않고 소리·진동을 시작한다. 단 **잠금 화면의 울림 화면은 알림(전체화면 인텐트)이 연다** — 알림 권한이 없으면 잠긴 채로는 소리만 나고 화면이 안 뜬다(아래 「잠금 화면 울림 화면」 절) | "알람 알림이 뜨지 않아요" |
| 정확한 알람 | `setAndAllowWhileIdle` 폴백으로 **울리되 수 분 늦을 수 있다** | "제때 울리지 않을 수 있어요" |
| 잠금 화면 | 소리는 나되 **잠금 화면을 못 덮는다** | "잠금 화면에 뜨지 않아요" |

**어떤 경우에도 "울리지 않아요" 라고 쓰지 말 것.** 셋 중 무엇이 빠져도 알람은 울린다.
안 울린다고 하면 사용자가 멀쩡히 울릴 알람을 없는 것으로 믿고 다른 알람을 또 맞춘다
(2026-08-04 에 "알림 권한 없으면 안 울린다" 로 잘못 적었다가 `RingingService` 코드로
반증됨 — Codex #671 P1). 그래서 **헤드라인은 언제나 남은 시간**이고, 무엇이 모자란지는
배너가 권한 이름과 함께 말한다.

**알람 행의 스위치는 저장된 `enabled` 에만 묶는다.** 권한이 모자라다고 꺼진 것처럼 그리면
탭이 '켜기' 가 되어 게이트가 뜨고 **끌 수가 없다**. 권한이 돌아오면 꺼진 줄 알았던 알람이
울리기도 한다(같은 리뷰 P1).

게이트 제목은 정책을 말하므로 권한별로 "…권한을 허용해야 알람을 설정할 수 있어요" 로
통일한다. 권한의 결과를 말할 일이 생기면(설명·도움말) 위 표대로 **사실**을 말한다(홈 배너는 2026-11-16 에 지웠다).

### 동의 화면 규약 → [`docs/spec/consent.md`](docs/spec/consent.md)

⚠ **미체크를 철회로 읽지 말 것.** 민감 동의는 선택이라 그냥 통과해도 `agreed=false` 가
제출되는데, 그걸 철회로 처리하면 **ElevenLabs 보이스와 R2 원본이 영구 삭제된다.**
판별·필드 표·재동의 레버는 전부 스펙에 있다.

⚠ **한 번 받은 동의는 다시 묻지 않는다 — 약관이 바뀌어 다시 받아야 할 때만 예외**
(2026-08-26 확정). 앱을 처음 쓸 때 받았든 첫 목소리를 등록할 때 받았든 한 번이면 끝이고,
두 번째·세 번째 등록에서는 묻지 않는다. 판정은 **서버가** 한다(`collect`·`sensitive_missing`)
— 클라가 기억해서 숨기는 구조가 아니다. 짝 규칙은 **묻지 않은 것은 기록하지 않는다**.
- **문서 버전(`CURRENT_POLICY_VERSION`)을 올리는 것만으로는 아무도 다시 묻지 않는다.**
  재동의 레버는 `CONSENT_MIN_POLICY_VERSION` 하나이고, **그 유형의 동의 내용이 실제로
  바뀐 경우만** 올린다.
- **번호를 새로 태우는 기준은 "그 버전이 이미 `main` 에 있는가" 다.** 아직이면 그 번호의
  본문은 배포된 적이 없어 동의자가 0명이니 **제자리에서 고친다**(`docs/legal/README.md`).

### 1회성 오버레이·게이트 → [`docs/spec/gates-and-overlays.md`](docs/spec/gates-and-overlays.md)

⚠ **응답 전 기본값 `false` 는 '아니오' 가 아니다.** 그 틈에 1회성 오버레이가 뜨면
소진 플래그까지 태우고, 뒤늦게 온 차단 화면이 그 위를 덮는다 — 사용자는 본 적도 없이
잃는다. 같은 모양의 버그가 PR #660 에서만 네 번 났다. 준비 신호 목록은 스펙에 있다.

### 유료 기능은 **스토어 결제로만** 연다 — 코드를 쳐서 여는 길은 **없다** → [`docs/spec/plan-gates.md`](docs/spec/plan-gates.md) 「선물 코드 — 폐지」·「커플·가족 이용권 — 폐지」

App Store 가 지침 3.1.1 로 **두 번** 반려했다 — 1.2.11 은 프로모 코드, 1.2.12 는 선물 코드. 첫 번째 때 사례(프로모)만
지우고 같은 종류(선물)를 남긴 것이 두 번째의 원인이다. 애플이 막는 것은 결제 수단이 아니라 **코드를 쳐서 여는 것**이다.

- 코드로 유료 기능을 얻는 길은 **하나도 없다.** 마지막으로 남았던 초대 코드(INV- — 주인이 결제한 커플·가족 그룹에
  합류)도 2026-10-20 커플·가족 이용권과 함께 지웠다. 선물·프로모·쿠폰·체험·라이선스·초대 코드와 **코드를 발급하는
  1회성·소모성 상품**을 새로 만들지 않는다. 할인·무료 이용은 스토어 오퍼 코드(App Store 오퍼 코드·Play 프로모션
  코드)로 준다.
- **앱에 코드 칸을 두지 않는다** — 이용권 화면·유료 게이트는 물론 더보기에도. 옛 앱의 '초대 코드 등록' 라우트도
  2026-10-26 강제 업데이트(안드로이드 36·iOS 14) 뒤 지웠다 — 없는 경로라 404 `NOT_FOUND` 다.
- **스토어 설명·출시 노트·심사 노트에 코드로 유료 기능을 연다고 쓰지 않는다** — 1.2.12 는 설명과 심사 노트가 선물
  코드를 직접 내보였다.
- **무료·할인 이용은 스토어 장치로만 준다**(App Store 첫 구독 할인·오퍼 코드, Play 프로모션 코드·무료 체험). 신규
  가입자의 **1개월 무료도 스토어 무료 체험**이다(해지하지 않으면 자동 결제 — 2026-10-26 오너 결정). **스토어 밖
  예외는 없다**(2026-11-23 오너 — "무료 체험 한 달 한 번 빼고는 없애도 돼"). 서버가 켜고 끄던 기간 한정 개인 플랜(2026-10-31
  종료)과 관리자 기간 지급(운영에 나가기 전)을 지웠다 — 서버가 결제 없이 플러스를 여는 길(무료 기간·지급·코드·링크)을
  다시 만들지 않는다. 목소리 **저장(확정)** 도 플러스(체험 포함)에서만 된다 — 결제 전 미리듣기(초안)는 무료에도 열려 있고
  1시간 뒤 지운다(2026-12-06, `docs/spec/voice-and-message.md` §4-1).
- 막는 것은 서버다(옛 앱이 남는다). 강제: `scripts/check-paid-unlock-codes.py`(CI lint — 화면·스토어 문구의
  선물·프로모·쿠폰·초대 코드 어휘, 앱·서버 코드의 은퇴한 상품 id·`GIFT-` 형식·초대 코드 형식, 유료 게이트의 입력 칸).

### 사용 기록은 **적는 것과 보내는 것이 다른 물건**이다 → [`docs/spec/usage-events.md`](docs/spec/usage-events.md)

⚠ **울림 경로에서 네트워크를 부르지 말 것.** 알람이 울릴 때 남기는 기록도 **로컬 큐에
적기만** 하고, 전송은 앱이 열릴 때·주기 워커가 한다. 이 앱의 첫 번째 원칙(OS 스케줄 +
로컬 오디오)이 깨지는 자리라 기록기와 전송기를 아예 갈라 두었다.

- `id` 는 **기기가 만든 UUID** 이고 서버 PK 다 — 재전송이 멱등이라 실패한 배치를 그대로
  다시 보낸다. 앱은 **성공한 배치만** 지운다.
- **문구 원문을 기록에 넣지 말 것.** 식별자만 넣는다 — 사본을 만들면 목소리 삭제·동의
  철회 때 지워야 할 곳이 하나 더 늘어난다.
- **보관 1년.** 이 숫자는 개인정보 처리방침 3장 표와 `USAGE_EVENT_RETENTION_DAYS` 두 곳에
  있고 **반드시 같아야 한다**(회귀 테스트가 고정한다).

### 에러 코드는 **계약**이다 → [`docs/spec/error-codes.md`](docs/spec/error-codes.md)

서버는 모든 4xx/5xx 에 `error_code` 를 싣고, 앱은 **그 코드로** 문구를 고른다. 목록의 단일
출처는 `packages/shared/src/schemas/error-codes.ts` 이고, 백엔드는 `jsonError`
(`lib/api-error.ts`)로만 코드를 내보낸다 — `code` 가 `ErrorCode` 타입이라 목록에 없는 값은
컴파일이 막는다.

- ⚠ **이미 나간 코드의 이름을 바꾸지 말 것.** 스토어의 구버전 앱이 그 문자열로 분기한다 —
  이름을 고치면 그 분기가 통째로 죽는다. 새 코드를 **추가**하고 옛 코드를 한동안 함께
  내려보낸 뒤, 강제 업데이트가 끝난 회차에서 지운다.
- **기록은 전부, 경보는 골라서.** 나가는 모든 4xx/5xx 는 `middleware/errorCode.ts` 가 한 줄로
  남기고(`at: "api_error"`), Sentry 로는 `ALERTING_ERROR_CODES` + 5xx 만 올린다. 오타·형식
  오류까지 보내면 진짜 사고가 그 사이에 묻힌다.
- ⚠ **기록 지점은 응답 쪽 한 곳이다.** 라우트마다 손으로 심으면 새 라우트가 빠지고, 빠진
  줄도 모른다. 예전에는 **의도한 4xx 에 아무 흔적이 없어서**("한도로 막았다") 한도를
  조정할 근거조차 없었다.
- **앱의 문구 표는 두 앱이 짝이다**(`network/ApiErrorMessages.kt` / `APIErrorMessages.swift`).
  한쪽에만 코드를 더하면 같은 실패가 두 앱에서 다르게 읽힌다.

### Compose 콜백에 **지역 함수 참조**를 넘기지 않는다 (Android, 회귀 방지)

`onBack = ::saveResolvedSettings` 처럼 지역 `fun` 의 **참조**를 컴포저블 인자로 넘기면,
그 함수가 캡처한 **콤포지션 지역 `val` 이 첫 콤포지션 값으로 굳는다.**
함수 참조는 캡처가 달라도 서로 `equals` 라, Compose 가 "인자가 그대로" 로 보고 그
컴포저블을 **건너뛰기** 때문이다 — `BackHandler`·`WakerTopBar` 처럼 나머지 인자가 늘
같은 자리에서는 **매번** 건너뛴다. 람다(`{ ... }`)는 캡처가 바뀌면 인스턴스가 새로
만들어지므로 이 문제가 없다.

- 2026-09-06 실기기: 문구 화면에서 '약' 을 고르고 뒤로가기를 눌러도 **옛 종류(날씨)가
  저장됐다.** `draft*` 는 상태 델리게이트라 최신인데 정규화 결과만 굳어 있었고, 화면은
  '약' 이 선택된 채였다 — 고른 것이 **아무 말 없이 사라지는** 증상이라 발견이 늦었다.
- 규칙 둘: **콜백 안에서 값을 다시 계산한다**(`resolvedContext()`), 넘길 때는 **람다로**
  감싼다(`onCheckedChange = { setAll(it) }`).

### 저장 뒤 검은 화면 (회귀 방지)

`NavHostController.popBackStack()` 은 **마지막 남은 목적지까지 팝하고 `true` 를 돌려준다.** 백스택이 비면 NavHost 가 아무것도 안 그리고, `currentTab` 이 null 이 되며, 그걸 보는 `showAppChrome` 이 꺼져 하단바·＋FAB 까지 사라진다 — **되돌릴 수 없는 검은 화면**이다.

- `popBackStackOrHome()` 은 **바닥에서 팝하지 않는다**(`previousBackStackEntry == null` 이면 홈으로). 반환값으로 판단하지 말 것.
- 실제로 이걸 밟는 경로는 '두 번 팝' 이다: 저장은 비동기라 그 사이 저장/취소를 한 번 더 누르거나 시스템 뒤로가기를 누르면, 화면은 이미 팝됐는데 저장 완료 콜백이 또 팝한다.
- 그래서 **저장 중에는 버튼이 잠겨야 한다.** 편집기 로컬 플래그만으로는 부족하다 — 음성 생성 없이 저장하는 빠른 경로(알람 전용·녹음·오디오 재사용)는 편집기 입장에선 순식간이지만 뷰모델에는 Room 쓰기와 날씨 조회(네트워크)가 남아 있다. 판정은 언제나 `generating || saving`(`MainViewModel.alarmSaving`)이고, `alarmSaving` 은 **성공·실패 모두에서** 내린다(실패로 편집기가 남았는데 켜진 채면 다시 저장할 길이 없다).
- 새 게이트를 추가하면 **준비 신호도 함께 만든다.** 상태 하나만 추가하면 이 버그가 다섯 번째로 재현된다.
- ⚠ **잠그는 것은 '저장 중' 일 때뿐이다.** '저장할 수 없는 사유' 로는 버튼을 죽이지 않는다 — 항상 누를 수 있게 두고, 누르면 **왜 안 되는지 알럿으로 말한다**(`SaveBlockReason`). 죽은 버튼은 이유를 알려 주지 않아 고장으로 읽힌다. 상세는 [`docs/spec/alarm-editor.md`](docs/spec/alarm-editor.md).

### 재생 방식은 **둘뿐**이고, 소리는 **첫 샘플부터 제 크기**다 (양 앱)

**재생 방식 = 알람 / 목소리.** '알람 + 목소리'(`alarm_voice`)를 되살리지 말 것.
- 안드로이드에서 그 모드는 톤이 울리고 **해제할 때** 목소리가 한 번 났는데, 알림을 밀어서
  없애면 건너뛰었다(`ACTION_DISMISS_SILENT`). 목소리를 들으려면 알람을 꺼야 하는 구조라
  발견 자체가 어려웠고 "목소리가 안 나온다" 문의가 반복됐다.
- iOS 는 AlarmKit 에 넘길 사운드가 **1개**라 '톤 먼저, 목소리 나중' 이 구조적으로 불가능했다.
  재생 코드도 `!= .alarmOnly` 하나로만 갈라져 '목소리만' 과 완전히 같게 동작했다 —
  픽커의 아이콘·설명만 달랐고 **없는 기능을 광고하고 있었다.**
- 저장된 옛 값은 **목소리로 읽는다**(`AlarmPlayModes.normalize` / `AlarmPlayMode.decode`).
  그 모드를 고른 사람은 목소리를 만들어 둔 사용자다 — 알람음으로 옮기면 애써 만든 목소리를
  못 듣게 된다. 서버 `wake_mode` 계약(`voice_only` vs `sound_then_voice`)은 그대로 둔다.

⚠ **'끌 때까지 반복' 같은 선택지를 두지 않는다**(2026-08-27 지시). 목소리는 **항상 반복**한다 —
한 번 나고 그치면 그것은 알림이지 알람이 아니다. 저장값(`voiceRepeat`)은 계속 true 로
왕복시키되 화면에는 컨트롤을 두지 않는다(양 앱).

**커지게 만들지 말 것 — 페이드인도, 반복 증폭도.** 예전에는 첫 재생을 target 의 15%(하한 10%)에서 시작해
6초에 걸쳐 올렸다. 그 6초가 TTS 한 문장보다 길어 **문장 전체가 램프 구간**이었고, 첫 1초가
-16.5dB(체감 1/3)라 "소리가 안 난다" 로 읽혔다. 도입 커밋에 본문도 주석도 없어 무엇을
지키려던 것인지 아무도 알 수 없었다. 클릭 노이즈 걱정은 없다 — 게인은 `start()`/`play()`
**이전에** 확정된다. 같은 커밋에 있던 **반복 증폭**(두 번째 재생부터 `LoudnessEnhancer`
+6dB)도 2026-08-27 에 지웠다 — 실기기 로그(`Enabled repeat voice loudness enhancer
gainMb=600`)로 확인했고, 사용자가 맞춘 음량이 첫 회만 지켜지는 것은 그 음량이 아니다.

**음량 규약**
- 하한은 **10%**, 0 은 슬라이더로 만들 수 없다. 0 은 '무음' 이라는 별개의 뜻이라 스위치로만
  표현한다 — 끝값으로 두면 실수로 닿아 알람이 조용히 안 울린다.
- ⚠ **곱하지 말 것.** 목소리 슬라이더 = 목소리 게인, 알람음 슬라이더 = 톤 게인. iOS 는 예전에
  둘을 곱했는데, 그 경로는 OS 톤을 함께 울리므로 알람 음량을 낮추면 **줄일 수 없는 톤은
  그대로인 채 목소리만 묻혔다** — 의도와 정반대다.
- **안드로이드는 울릴 때 기기 알람 볼륨을 맞춘다**(`AlarmStreamVolume`). `MediaPlayer.setVolume`
  은 스트림 볼륨에 곱해지는 상대값이라 기기 볼륨이 낮으면 100% 로 맞춰도 작게 울린다.
  ⚠ **원복이 그 클래스의 존재 이유다** — 원래 값을 올리기 **전에** SharedPreferences 에 적고,
  프로세스가 죽어도 다음 실행이 되돌린다. 안 그러면 사용자의 알람 볼륨이 영구히 고정된다.
  ⚠ **그때 넘기는 퍼센트에 슬라이더를 쓰지 말 것 — 곱셈이 된다**(2026-08-28 정정).
  슬라이더는 이미 **플레이어 게인**으로 걸리므로(`applyAlarmVolume`·`applyVoiceVolume`),
  스트림에도 같은 값을 넘기면 두 번 곱해진다 — 목소리 10% 알람이 낮은 기기 볼륨 위에서
  ~1% 가 되어 **안 들린다.** 스트림은 **중립(가득)** 으로 올리고 크기는 게인 한 곳에서만
  정한다. (하루 전 여기에 반대로 적었다가 리뷰에서 잡혔다. "목소리 크기가 안 먹는다" 의
  실제 원인은 스트림이 아니라 **반복 증폭**이었다 — 아래 문단.)
- **iOS 에는 알람 음량 슬라이더를 두지 않는다.** AlarmKit 이 OS 톤을 소유해 아무것도 제어하지
  못한다. 못 움직이는 컨트롤을 두면 값을 바꿔 보고 저장하고 확인하기를 반복하게 된다.
- ⚠ **미리듣기는 울림과 같은 스트림(USAGE_ALARM)이어야 한다.** 기본값(USAGE_MEDIA)이면
  미리듣기는 미디어 볼륨, 알람은 알람 볼륨으로 나가 같은 설정인데 크기가 다르게 들린다 —
  폰으로 검증하는 사람이 문제를 영영 못 잡는다.

### 동작 스펙은 **`docs/spec/`** 에 있다 (양 앱 + 백엔드 공통)

⚠ **화면 동작·규칙을 고치기 전에 거기부터 읽는다.** 플랫폼마다 문서를 따로 두다가 같은
규칙이 세 벌로 갈라졌고, 갈라진 줄 모른 채 한쪽만 고쳐 사고가 반복됐다. 이제 **동작은
스펙이 유일 출처**이고 코드는 구현이다 — 다르면 구현이 틀린 것이다.

| 스펙 | 다루는 것 |
| --- | --- |
| [`docs/spec/alarm-ringing.md`](docs/spec/alarm-ringing.md) | **잠김=전체화면 / 앱 보임=전체화면 / 다른 앱=배너**(OS 가 가른다), **벗어나면=해제**, 스와이프=해제, 타임아웃 없음, 소리·음량, 권한별 사실 |
| [`docs/spec/alarm-editor.md`](docs/spec/alarm-editor.md) | 편집기 — 타임휠(튕기면 굴러간다·숫자 탭은 **그 자리 입력**), 재생 방식 세그먼트, 모달 **세 형태** |
| [`docs/spec/voice-and-message.md`](docs/spec/voice-and-message.md) | 직접 입력 월 한도(무료 3·플러스 30, **새로 만들 때만** 깎임), 재생 방식 2택, **문구 목록은 하나**(등급으로 안 자른다), 직전 선택 유지, 버킷 선다운로드, 월 등록 한도 — **다 썼으면 초안부터 만들지 않는다**, 말소리가 거의 없는 녹음은 **등록하지 않는다**(다시 녹음은 횟수 제한 없음) |
| [`docs/spec/plan-gates.md`](docs/spec/plan-gates.md) | 로그인·이용권 게이트 **3상태**와 상태별 액션, 코드로 여는 길 **없음**, 커플·가족 이용권 **폐지**(옛 앱 호환 응답·강제 업데이트 계획) |
| [`docs/spec/session-and-auth.md`](docs/spec/session-and-auth.md) | **로그인 없음(1.5~) — 앱 설치 식별자로 익명 계정**, 옛 로그인 계정은 첫 실행에 바뀌고 소셜 연결을 끊는다, 구매 복원이 결제한 계정을 데려온다, 로그인 유지 — TTL 365일 + **백그라운드 갱신**, 끊는 경우(1.5 에는 로그아웃이 없다), 데이터 삭제 — **30일 뒤 파기·철회 없음**(같은 설치로 새 계정), 앱을 지운 무료 계정 정리, 푸시 등록 — **스스로 낫는다**, 옛 앱(1.4.x)용 로그인 서버 계약(2단계에서 지운다) |
| [`docs/spec/billing-lifecycle.md`](docs/spec/billing-lifecycle.md) | 구독 해지·만료 — **스토어가 권위**, 애플은 서버가 못 끊는다, 목소리를 못 쓰게 되면 **기본 목소리(미나)**, 업데이트 전에 받아 둔 가족 알람은 **내 알람으로** |
| [`docs/spec/ad-rewards.md`](docs/spec/ad-rewards.md) | 광고 보상 — 무료는 기본 목소리 직접 입력 **월 3회**, 다 쓰면 **보상형 광고 한 번 = 한 번 더**(광고로 월 10번), 적립은 **AdMob 서버 확인(SSV)으로만**, **울림 화면에는 광고를 넣지 않는다** |
| [`docs/spec/consent.md`](docs/spec/consent.md) | 동의 화면 — **미체크 ≠ 철회**, 재동의 레버 |
| [`docs/spec/gates-and-overlays.md`](docs/spec/gates-and-overlays.md) | 게이트·1회성 오버레이의 **준비 신호** |
| [`docs/spec/alarm-lifecycle.md`](docs/spec/alarm-lifecycle.md) | 알람의 **행 vs 예약** 두 겹, 서버에는 **알람이 없다**(2026-10-29 사본 삭제), 계정을 떠날 때 끄기, `.failed` 낙인 규칙 |
| [`docs/spec/usage-events.md`](docs/spec/usage-events.md) | 사용 기록 — **울릴 때 네트워크 금지**(로컬에 적고 나중에 전송), 재전송 멱등, 보관 1년 |
| [`docs/spec/error-codes.md`](docs/spec/error-codes.md) | 에러 코드 — **목록은 하나**(shared), 나간 코드는 **바꾸지 않는다**, 기록은 전부·경보는 골라서, 앱 Sentry 묶음 키(코드 + 호출 자리) |
| [`docs/spec/localization.md`](docs/spec/localization.md) | 앱 화면 번역 — 용어·저장값과 표시·오류·언어 변경 |
| [`docs/spec/admin-console.md`](docs/spec/admin-console.md) | 관리자 콘솔(`/admin`) — 사용 현황, 앱 빌드 기록은 **동의 검사 앞**·90일, 알림은 **시험 발송 먼저**·걸음으로 나눠 보내고 기록에 받는 사람을 적지 않는다, 광고는 동의자·08~21시 |
| [`docs/spec/forms-and-buttons.md`](docs/spec/forms-and-buttons.md) | 입력 검사는 **칸을 떠날 때** 처음 보인다(고치면 바로 지운다) · 기다리는 버튼은 **잠그고 스피너 + 진행 문구**(「저장 중」 — 두 앱 같은 표) |
| [`docs/spec/tts-render-and-budget.md`](docs/spec/tts-render-and-budget.md) | 합성 렌더 지문 — 지금 설정이면 **캐시 키 그대로**, 서비스가 설정을 바꿔 다시 구우면 **세지 않는다**, 예산은 **정하지 않으면 없다**(대량 작업 dry-run), 사용량 장부·다시 구울 목록 |

각 스펙 문서 끝에 **「구현 지도」** 표가 있다 — 규칙 한 줄이 세 구현의 어디에 사는지
적어 둔 것이라, **한 곳만 고치는 사고**를 막는다. 동작을 바꾸면 스펙을 먼저 고친다.

### 알람 편집기 기본값 = **직전 선택 유지** (회귀 방지)

새 알람 편집기의 목소리·문구 종류·무료 테마(버킷)는 **하드코딩 기본값이 아니라 그 계정이 마지막에 고른 값**이다. "기본값으로 초기화" 로 되돌리는 변경은 전부 회귀다 — 사용자가 반복해서 요청한 동작이고, 문서가 없어 여러 번 되돌아갔다.

- **단일 출처(둘 다 계정별 키, SharedPreferences)**
  - 목소리: `DefaultVoicePreferenceStore` (`default_voice_<userId>`). 클래스·키 이름의 `default_` 는 **이력상 남은 이름**이고 뜻은 last-used 다. 이름만 보고 사장된 저장소로 판단해 지우지 말 것.
  - 문구 종류·무료 테마·직접 입력 문구: `DynamicPromptPreferenceStore` (`last_message_context_<userId>`, `last_free_bucket_<userId>`, `last_manual_text_<userId>`).
- **기록 시점은 알람 저장 성공 시 한 곳뿐** — `MainViewModel.rememberVoiceUsed` / `rememberMessageChoiceUsed`(`MainViewModelAlarmActions` 의 create/update `onSuccess`). 편집기에서 눌러만 보고 취소한 것은 기억하지 않는다. 선택 즉시 저장하는 코드를 다시 넣지 말 것.
- ⚠ **버킷이 붙으면 `voiceRandomPrompt` 가 꺼진다 — 그때 문구 종류를 떨어뜨리지 말 것.** 이 규약이
  **가장 자주 깨진 지점**이다(2026-08-05 에도 재발). 저장 직전 `setBucketAudio` 가 사전렌더 클립을
  바인딩하면서 랜덤 생성을 끄는데, 유료 클론은 문구 5종이 **전부** 버킷으로 매핑되므로
  (`clonePrerenderBucketCategoryFor`) 사실상 **모든 저장**이 이 경로다. 그래서 `!voiceRandomPrompt`
  하나만 보고 판단하면 결과가 "가끔 안 된다" 가 아니라 "라이브 생성 폴백일 때만 된다" 가 된다.
  - ⚠ **질문이 셋이고, 각각 이름이 하나다**(2026-09-02 정리). 예전에는 이 셋을 호출부마다
    `!voiceRandomPrompt && …` 로 **손으로 조립**했고, 그래서 철자가 셋으로 갈라져 여덟 자리에
    흩어졌다 — 같은 사고가 다섯 번 재발했다(2026-07-21·08-05·08-12·08-16·08-31).
    이제 조립하지 말고 **이름을 부른다**(`AlarmEditorState`):

    | 질문 | 이름 | 재생 방식을 보는가 | 클립 바인딩을 보는가 |
    | --- | --- | --- | --- |
    | 울릴 때 클립을 쓰는가 | `isActiveBucketAlarm()` | ✅ | ✅ |
    | 지금 클립이 묶여 있는가 | `hasBucketMessageChoice()` | ❌ | ✅ |
    | 종류를 골랐는가 | `hasChosenBucketKind()` | ❌ | ❌ |

    조립본도 이름이 있다: **표시**는 `isManualForDisplay()`, **저장**은 `isManualForSave()`,
    **저장 갈래 가르기**는 `hasMessageKindChoice()`, **직접입력을 실제로 쳤는가**는
    `hasTypedManualText()`, **문구가 하나도 없는가**(= 빈 직접 입력으로 보이는 상태)는
    `hasNoMessageChoice()`. 호출부에서 `!voiceRandomPrompt && …` 를 새로 쓰지 말 것.
  - ⚠ **표시와 저장은 답이 다를 수 있다**(2026-08-16 분리). `isActiveBucketAlarm()` 은 첫 줄에서
    `playMode == ALARM_ONLY` 면 false 다 — "**울릴 때** 클립을 쓰는가" 로는 맞지만, 그걸
    **문구 종류 표시**에 쓰면 재생 방식을 '알람' 으로 바꾸는 것만으로 요약 행이 `약` →
    `직접 입력` 으로 뒤집힌다(실기기 확인: `bucket=medication` 은 그대로인데 `active` 만 false).
    그래서 표시는 `isManualForDisplay()`, 저장은 `isManualForSave()` 다.
    회귀 테스트 `AlarmEditorStateTest.alarmModeDoesNotChangeChosenMessageKind`.
  - **iOS 도 같은 규약이다.** 대응 판정식은 `AlarmEditorSheet.currentMessageContext` 의
    `!randomPrompt && !isActiveStockClipAlarm` 이고, 저장은 `saveFlow` 의 스톡 분기다.
    ⚠ iOS 는 2026-08-12 까지 그 저장이 `voiceRandomContext = nil` 로 **종류를 통째로 버렸다** —
    안드로이드에서 네 번 난 사고를 iOS 는 처음부터 깔고 있었다. 역매핑
    `RandomPromptContext.forBucket` ↔ `bucketCategory` 는 **한 쌍**이고 회귀 테스트는
    `MessageContextMemoryTests`.
  - 저장에서 종류를 잃으면 증상이 둘로 갈라져 보인다: **새 알람이 매번 '기본 인사말'** 이고,
    **그 알람을 다시 열면 '직접 입력'** 이다. 같은 원인이다.
  - 종류를 떨어뜨리던 시절의 옛 행은 종류가 null 이라, 열 때 `randomPromptContextForBucket(bucketId)`
    으로 되짚는다(`clonePrerenderBucketCategoryFor` 의 역 — 한쪽만 고치지 말 것).
  - `rememberMessageChoiceUsed` 는 값이 비면 **조용히 아무 일도 하지 않는다.** 그래서 이 버그는
    저장 시점이 아니라 한참 뒤 "새 알람이 매번 기본 인사말" 로만 드러난다. 회귀 테스트는
    `AlarmEditorStateTest`(저장 시 종류 보존·옛 행 복구·직접 입력은 그대로 null).
- **적용 대상은 새 알람뿐.** 기존 알람을 열 때는 저장된 자기 값만 쓴다(열기만 해도 문구가 바뀌면 안 된다). `AlarmEditorState.from` 이 직전 선택을 `alarm == null` 일 때만 쓰고, 테마 이어받기는 `followsLastMessageChoice` 로 한 번 더 막는다.
  - ⚠ **예외 하나 — 문구가 없던 알람을 목소리 문구로 옮기는 순간**(2026-09-29 실기기 보고). 알람 전용·직접 녹음 알람은 문구 필드를 비워 저장하므로(iOS 알람 전용은 테마만 남긴다 — 스펙 §4), '알람' → '목소리'(또는 직접 녹음 → 목소리)로 바꾸면 **빈 직접 입력**이 됐다 — 저장도 못 하고 고치려면 한도가 걸린 직접 입력을 쳐야 했다. 그때만 새 알람과 같은 규칙으로 잇는다(`adoptLastMessageChoiceIfUnset` — 판정 `hasNoMessageChoice()`, 양 앱). 그래서 `AlarmTalkApp` 은 **기존 알람 라우트에도** 직전 선택을 넘긴다. 문구가 하나라도 있으면 아무것도 바꾸지 않는다. **빈 직접 입력으로 되돌리지 말 것.**
    - ⚠ 직접 녹음 → 목소리는 **판정을 목소리 교체 전, 잇기를 뒤**에 한다(`AlarmEditorState.selectTtsVoice`). 교체 뒤에 판정하면 기본 목소리 교체가 비운 테마를 '문구 없음' 으로 읽어 테마 알람을 직전 선택으로 덮는다.
  - 빈 직접 입력으로 저장을 누르면 **요청 전에** 전용 사유로 막는다(`SaveBlockReason.MANUAL_TEXT_MISSING` / iOS `manualTextMissing`). '준비 중' 으로 뭉개지 말 것 — 기다려도 안 풀린다. 상세 `docs/spec/voice-and-message.md` §4.
- **목소리 프리셀렉트는 마지막에 쓴 것이 그룹보다 우선**(`VoiceAudioCard`). 그룹(내 클론 → 기본)을 먼저 보면, 클론을 가진 사람이 기본 목소리를 골라 저장해도 매번 클론으로 되돌아간다.
- **한 번도 고른 적 없을 때만** 폴백: 문구는 `preset`(기본 인사말), 기본 목소리 경로는 **응원**(`FirstRecommendedBucket`, 2026-10-26 — 클립이 없으면 추가 입력이 필요 없는 `FreeBucketOrder` 첫 값). `FreeBucketOrder` 는 최후 폴백 순서일 뿐 "항상 적용되는 기본값" 이 아니고, 목록 자체는 `EditorMessageContexts` 에서 유도된다(손으로 적지 않는다 — '직접 입력' 과 '기본 인사말' 만 빠진다. 이유는 `docs/spec/voice-and-message.md` §2).
- **직접 입력은 문구까지 기억한다**(2026-08-06 변경. 그전에는 아예 기억하지 않았다).
  - 바뀐 이유: 종류만 이어받으면 새 알람이 **빈 직접입력**으로 열려 저장이 막힌다 — 그게 예전에 '기억하지 않는다' 를 택한 실질적 근거였다. 문구를 함께 이어받으면 글자가 같아 `AlarmAudioStore` 입력 캐시에 걸려 **서버 호출도 월 한도 차감도 없이** 곧바로 저장된다(오프라인 포함). 근거가 사라졌으니 규칙도 바뀐다.
  - ⚠ **기억되는 값은 입력 원문이 아니라 서버 표시 문구다.** 알람에 저장되는 게 그 값이라서다(`setGeneratedTtsAudio` — 잠금화면 문구와 음성을 맞추려고 일부러 그렇게 한다). 번역이 켜진 기기(앱 언어 ≠ ko)에서는 둘이 갈라지므로, 생성 후 **표시 문구 키로도 `linkTtsInput` 을 남긴다**. 안 그러면 다음 새 알람이 표시 문구로 열려 입력 캐시를 빗나가고, 위의 '재생성·한도 차감 없음' 약속이 조용히 깨진다(Codex #685).
  - **마지막 선택은 하나다.** 생성형을 저장하면 `saveLastMessageContext` 가 직접 입력 기록을 **지운다** — 별도 '어느 쪽이 마지막' 플래그를 두지 않는다(플래그와 값이 어긋나는 상태 자체를 없앤다). 그래서 `last_manual_text` 가 차 있다 = 마지막이 직접 입력이었다.
  - ⚠ **요약 행에는 문장을 싣지 않는다**(2026-08-15 변경. 그전에는 반대였다). 편집기 본문의 문구 행은 **무엇을 골랐는지**(`직접 입력 문구` / `약` / `날씨 · 서울`)만 말하고, 알람이 읽어 줄 문장은 **문구 화면**에서 본다. 양쪽 다(`VoiceAudioCard.MessageModeSummaryRow` / `MessageSettingsPane.MessageModeSummaryRow`).
    - 바뀐 이유: 편집기 본문에 문장이 있으면 재생 방식을 '알람' 으로 바꿀 때 사라지는 카드에 실려 잠깐 읽힌다("문구 잔재"). 세 번 지적됐다.
    - 잃는 것을 알고 택했다 — 새 알람은 직전 직접입력 문구를 이어받으므로, 종류만 보이면 **어제 문구를 그대로 물고 온 것**을 요약 행에서는 알아챌 수 없다. 확인하려면 문구 행을 눌러 들어가야 한다(상세 카드에 전문이 있다).
  - 기존 알람을 편집할 때는 당연히 자기 문구가 그대로 남는다(delivery 태그 제거가 이걸 깎아먹지 않도록 `DeliveryTags.kt` 는 **우리가 내보낸 태그만** 벗긴다).
- **이미 등록한 정보는 다시 묻지 않는다**(문구 화면). 지역(날씨 — 나라 → 지역 목록, 직접 입력 없음)·운세 사주·직접 입력 문구는 값이 **없을 때만** 고르는 순간 선택창·입력창이 뜬다. 이미 있으면 선택만 되고, 고치는 길은 리스트 아래 상세 카드의 '변경하기' 하나다(`RandomPromptDetailRow` 의 `onChange`). 이 액션을 지우면 등록한 값을 영영 못 바꾼다.
- **모달은 자기만 닫는다.** 날씨·운세·직접 입력 다이얼로그는 확인해도 문구 목록을 닫지 않는다(예전에는 확인이 곧 `onSaveSettings` 라 목록까지 닫혀, 지역 하나 바꾸려다 화면 밖으로 튕겼다). 최종 반영은 문구 화면의 저장 버튼 **한 곳**이다.
- **삭제는 데이터 삭제(탈퇴)에서만**(`clearCurrentDefaultVoicePreferences`). 자동 401 되찾기(`clearSessionKeepingAlarms` — 같은 설치 식별자로 같은 계정을 다시 받는다)에서 지우면 취향을 잃는다(Codex #646 회귀). 로그아웃은 2026-12-30 로그인과 함께 없앴다.
- 이어받는 것은 **선택 값 하나**뿐이다. 회전 인덱스·클립 키(`bucketRotationIndex`/`bucketClipKeysJson` 등)는 알람별 상태라 절대 따라가지 않는다. 무료 버킷 **회전**(울릴 때마다 클립 순차 이동)과는 다른 축이라 서로 충돌하지 않는다.

### iOS 는 안드로이드를 **원본**으로 삼는다 (2026-08-06 전수 대조)

두 앱을 나란히 놓고 124건을 대조해 iOS 를 안드로이드에 맞췄다. 다시 갈라지지 않도록
고정할 규약만 남긴다. **화면을 만들 때 안드로이드 대응 파일을 먼저 열 것.**

- **주석의 '안드로이드 미러' 근거를 믿지 말고 확인할 것.** 틀린 근거가 계속 나왔다 —
  `WakerBrandHeader:156-166`(존재하지 않음), `StockClipDropdown`(없음), `MenuScreen`(없음),
  `SettingsToggleRow`(없음), `SharedVoiceViewerInfoDialog`(없음),
  `editor_label_alarm_name`(문자열 자체가 없음), `AlarmTalkBottomBar.kt:117-121
  isDarkScheme 분기`(이미 없앤 옛 디자인), 타임휠 `itemHeight = 72.dp`(실제 92).
  **안드로이드가 이미 지운 화면을 베낀 주석이 그대로 남아 있었다.**
  - **없는 동작을 근거로 쓴 주석이 더 위험하다.** 2026-08-07 당시 무료 테마 주석 2곳이
    "클립이 울릴 때마다 순차 회전한다" 고 적었지만 그때 iOS 에는 그 회전이 없었다
    (`clips.first` 하나만 썼다) — 코드가 아니라 주석이 기능을 광고하고 있었다.
    (지금은 iOS 에도 회전이 있다 — `AlarmSoundResolver.rotatedBucketClipKey` +
    `LocalAlarmStore.advancedBucketRotationIndex`. **이 서술 자체가 낡을 수 있다는 예다.**)
  - **새 주석에는 줄번호를 쓰지 말 것.** 어차피 썩는다 — `ui/editor/Foo.kt` 처럼 경로와
    심볼 이름만 적는다.
  - 회귀 방지: `scripts/check-cross-platform-refs.py`(CI lint 잡에 포함). 주석이 대는
    파일·줄·심볼이 실재하는지 검사한다.
- **조사·요약을 원문 대신 인용하지 말 것.** 2026-08-12 에 "안드로이드는 테마를 고르는
  순간 클립 11개를 받는다" 고 사용자에게 말했다가 반증됐다. `bindStockBucketClips` 는
  `getCachedAudio(cacheKey) ?: 다운로드` 로 **캐시 우선**이고, 그 함수 주석도 "이미 있으면
  재사용" 이라고 정확히 적고 있었다. 코드도 주석도 맞았는데, 조사 보고의 요약 문장을 —
  **같은 세션에서 그 함수를 직접 읽고도** — 그대로 옮겼다.
  - 앞의 '주석을 믿지 말 것' 과 같은 종류다. 근거의 출처가 주석이든 테스트든 조사
    보고든, **읽지 않은 것을 근거로 말하지 않는다.**
  - ⚠ **"안드로이드에 없다" 는 파일 하나로 말하지 말 것.** 안드로이드는 규칙이 화면이
    아니라 **저장소·DAO·워커**에 사는 경우가 많다 — 로그아웃 알람 취소를 `ViewModel`
    에서만 찾고 "양쪽 다 빠졌다" 고 단정했는데 `AlarmRepository.detachAlarmsOnSignOut`
    이 있었다(2026-08-19). 확인 절차는 [`docs/spec/README.md`](docs/spec/README.md)
    「"안드로이드는 이렇게 한다" 고 말하기 전에」 절에 있다.
  - 특히 위험한 형태: "A 는 X 를 한다" 로 요약된 문장. 조건부 폴백(`?: 다운로드`)이
    무조건 경로로 납작해지기 쉽다. **분기를 직접 볼 것.**
  - 두 앱이 다르다고 말하기 전에 특히 확인한다 — 「iOS 는 안드로이드를 원본으로 삼는다」
    때문에 그 판단은 곧바로 "고쳐야 한다" 로 이어진다. 없는 차이를 만들어 내면 멀쩡한
    쪽을 망가뜨린다.
- **테스트가 틀린 값을 지키고 있을 수 있다.** 클론 최소 길이 60초, 진동 12종,
  "isDraft 는 더 이상 보내지 않는다(draft 플로우가 사라졌다)" — 셋 다 회귀 테스트가
  잘못된 상태를 고정하고 있었다. 서버 라우트와 안드로이드를 근거로 삼는다.
- **번역 카탈로그(`Localizable.xcstrings`)도 함께 고친다.** 소스만 고치면 en·ja 기기에
  옛 문구가 그대로 남는다.
- **iOS 가 안드로이드와 달라야 하는 곳은 딱 두 갈래다.**
  1. **AlarmKit 제약**: 울림 화면을 우리가 못 그린다(시스템 ALERT UI 소유). 알람 음량
     슬라이더도 두지 않는다 — 못 움직이는 컨트롤이라서. 대신 alert 제목과 Live Activity
     에 **시각**을 넣어 정보량을 맞춘다.
     - **진동도 같다(2026-08-17).** iOS 에는 진동 행·패턴 목록이 **없다.** 프레임워크가
       받는 것은 `sound:` 하나뿐이고 SDK 인터페이스에 vibration·haptic 이라는 낱말이
       나오지 않는다 — 예전 17종 목록은 무엇을 골라도 실제 알람이 같았고, 화면은 "실제
       알람에서는 이 패턴이 반복돼요" 라고 **없는 기능을 광고**했다. 값(`vibrationPattern`)
       은 계속 왕복시킨다 — 안드로이드에서 고른 패턴이 iOS 에서 알람을 고쳤다는 이유로
       사라지면 안 된다. 안드로이드는 자체 울림을 소유하므로 목록이 그대로 있다.
  2. **플랫폼 표준**: 확인 알럿은 시스템 `.alert` 를 쓴다(안드로이드의 `IosAlertDialog`
     이 그걸 흉내 낸 것이므로, iOS 에서 껍데기를 새로 만들면 오히려 원본에서 멀어진다).
  3. **글리프와 글자 크기 동작은 각 OS 것을 쓴다**(2026-08-17 지시).
     - **아이콘**: iOS 는 SF 심볼, 안드로이드는 머티리얼. **통일하는 것은 뜻과 자리**(어떤
       액션에 어떤 아이콘을 쓰는가)이지 글리프가 아니다. 예전에는 서로를 베끼고 있었다 —
       iOS 하단바의 알람이 머티리얼 도형을 손으로 그린 것(`MaterialAlarmShape`)이었고,
       안드로이드의 목소리·더보기 탭과 뒤로가기·미리듣기는 SF 심볼 모양의 자체
       드로어블이었다. 지금 남은 자체 드로어블은 **알림 아이콘
       (`ic_alarm_24`, 알림은 드로어블만 받는다)** 하나다(구글 로고 `ic_google_g` 는 2026-12-30 로그인과 함께 지웠다).
     - **글자 크기**: 두 앱 모두 **사용자의 시스템 글자 크기 설정을 따른다.** 안드로이드는
       `sp`(기본), iOS 는 `Font.pretendard` 의 `relativeTo:`. 상한은 iOS 만 둔다
       (`AlarmTalkApp` 의 `.dynamicTypeSize(...accessibility1)`) — 안드로이드는 이미
       `fitToWidthScale`·타임휠 클램프로 큰 글씨를 견딘다.
  그 외에는 **다르면 iOS 가 틀린 것**으로 본다.
- **오디오 스테이징은 `AVAssetExportSession` 으로 하지 않는다.** `AVAssetExportPresetAppleM4A`
  는 `.caf` 를 못 내므로 staging 이 **항상** 실패하고, 잠금화면·앱 종료 상태에서 목소리가
  아예 안 울린다. `AVAssetReader`→`AVAssetWriter` 로 CAF(LPCM)를 직접 쓰고,
  `AVChannelLayoutKey` 를 반드시 넣는다(없으면 파일은 생기는데 열리지 않는다).
  회귀 테스트: `AlarmSoundStagingCapabilityTests`.
- **Keychain 저장 실패로 세션 반영을 버리지 않는다**(`AuthViewModel.persistSession`).
  저장에 실패하면 잃는 건 재시작 시 자동 로그인뿐이지만, 갱신을 버리면 rolling refresh
  가 죽어 **토큰 수명(365일)이 다하는 날** 조용히 로그아웃된다. (90일은 수명이 아니라
  갱신을 시작하는 임계값이다 — `docs/spec/session-and-auth.md`.)
- **화면 확인 모드**: `-UIPreviewSeed`(가짜 세션·알람·목소리) + `-UIPreviewTab
  alarms|voices|menu` + `-UIPreviewEditor`(+ `-UIPreviewEditorPane voiceOutput|alarmSound|message|manual`, `-UIPreviewEditorAlert voice_missing|voice_unavailable|…` — 저장 막힘 알럿, `-UIPreviewEditorAlarm weekday|morning` — 새 알람 대신 표본 알람) + `-UIPreviewStartScreen consent|failure`(첫 실행 — 동의 화면·세션 받기 실패) + `-UIPreviewUpdateRequired`
  + `-UIPreviewConsentSheet voice_biometric`(목소리 등록 동의 시트 — 물을 민감 동의 유형을 쉼표로).
  + `-UIPreviewVoiceClone details`(목소리 등록 화면을 그 단계로 — `source`·`details`·`creating`, 함께 `-UIPreviewTab voices`).
  DEBUG 전용이고 서버·권한 팝업을 모두 건너뛴다. 시뮬레이터를 스크립트로 탭할 방법이
  없어서 만든 진입점이다.

### 잠금 화면 울림 화면은 **알림의 전체화면 인텐트**가 연다 (Android, 회귀 방지)

서비스에서 `startActivity` 로 울림 화면을 띄우는 것은 **앱에 보이는 액티비티가 있을 때만**
된다. Android 14+ 는 그 외(잠금 화면·다른 앱·홈)에서 예외 없이 조용히 막는다 — 2026-09-22
S23 Ultra(Android 16) logcat: `Background activity launch blocked! … callingUidProcState:
FOREGROUND_SERVICE … (BAL_BLOCK) result code=102`. 그래서 2026-09-09 의 "언제나 직접 띄운다"
설계로는 **잠금 화면에서 소리만 나고 화면이 없었다**(양 테스트폰, 사용자 보고와 일치).

- 잠긴 기기에서 화면을 여는 **유일한 공식 경로**는 HIGH 채널 알림의 `setFullScreenIntent` 다.
  알림은 **처음부터** 갈래를 정해 올린다(`RingingNotificationFactory.initialVariant` — 판정은
  "앱에 보이는 액티비티가 있는가" 하나): 없으면 ALERTING(HIGH·무음·전체화면 인텐트),
  있으면 QUIET(LOW, 배너 없음 — 우리가 직접 띄우니 겹치면 안 된다).
  판정은 `VisibleActivityTracker` 로 한다 — `ProcessLifecycleOwner` 는 마지막 액티비티가 멈춘 뒤
  700ms 동안 STARTED 라, 알람 직전에 홈·전원을 누른 경우를 '보인다' 로 잘못 읽는다(코덱스 #788).
- ⚠ **"안 뜨면 같은 알림을 승격" 으로 되돌리지 말 것.** 같은 알림 id 를 갱신하는 승격은
  전체화면을 **한 번도 열지 못했다** — SystemUI 는 새로 추가된 알림에만 전체화면 인텐트를
  검사한다. 승격이 필요하면(QUIET 로 시작했는데 안 뜸) **다른 id(1002)의 새 알림**으로 올린다.
- ⚠ **열기 인텐트에 `FLAG_ACTIVITY_CLEAR_TASK` 를 넣지 말 것.** 시스템과 우리가 같은 화면을
  연달아 열면 CLEAR_TASK 가 먼저 뜬 인스턴스를 파괴하고 그 `onStop` 이 '벗어났다' 로 읽혀
  알람이 2초 만에 꺼진다(2026-09-09 A32). `singleTask` + `onNewIntent` 가 답이다 —
  2026-09-22 A32 재확인: `START` 두 번, 인스턴스 하나, 자동 해제 없음.
- ⚠ **채널 importance 는 만든 뒤 못 바꾼다** — id 를 새로 붙이고 옛 id 를 지운다
  (`voice_alarm_ringing_v5` / `_quiet_v1`, 은퇴 목록은 `NotificationChannels`).
- 회귀 테스트: `RingingNotificationDismissTest`(갈래별 채널·전체화면 인텐트·플래그). **잠금
  화면에서 실제로 뜨는가는 실기기로만 확인된다** — `docs/spec/alarm-ringing.md` §1·「검증 방법」.

### 시스템이 큐를 정하는 콜백에 **메인 액터 클로저**를 넘기지 않는다 (iOS, 회귀 방지)

`BGTaskScheduler.register(..., using: nil) { task in ... }` 의 트레일링 클로저에 `@Sendable` 을
안 붙이면 **감싸는 `@MainActor` 클래스의 격리를 물려받는다.** `using: nil` 은 헤더 문서대로
"기본 **백그라운드** 큐" 라, Swift 6 이 클로저 진입부에 심는 동적 격리 검사가 배달 즉시 실패해
`dispatch_assert_queue(main)` 으로 **프로세스가 죽는다**.

- 2026-08-11~09-21 내내 그랬다(Sentry ALARMTALK-IOS-4, 6명·32건). **사용자 눈에는 안 보인다** —
  시스템이 task 배달하려고 백그라운드로 띄운 프로세스라서. 대신 `runAndSchedule` 안의 것이
  전부 죽은 코드였다(토큰 롤링 갱신·예약 회수·목소리 접근권 재확인·push/pull·리컨사일러).
  **알람 자체는 AlarmKit 예약이라 울렸다** — 그래서 아무도 몰랐다.
- 규칙: 그런 콜백은 `{ @Sendable ... }` 로 못 박고, 비-Sendable 인자는 `nonisolated(unsafe)` 지역
  상수로 받아 `Task { @MainActor in }` 으로 넘긴다. `expirationHandler` 도 같다.
- **SwiftUI 도 같다 — `TimelineView`·`Canvas` 의 클로저.** iOS 27 의 SwiftUI 는 `.animation` 타임라인을
  **그리기 전용 스레드**(`ViewGraphDisplayLink.asyncThread`)에서 갱신하기도 한다. `body` 안에서 표기 없이 쓴
  클로저는 메인 액터를 물려받아 거기서 트랩한다(2026-10-14 1.2.13 iPad — 같은 이슈 IOS-4, 랜딩 일출 씬).
  클로저는 `{ @Sendable ... in` 으로 열고, 그리는 코드는 `View` 밖 타입에 둔다(그 일출 장면은 2026-11-14 에 그림 배경으로 바꿔 지금은 없다).
- **URLSession 델리게이트도 같다**(2026-10-27, iOS 백그라운드 클립 받기 `BackgroundClipDownloader`). background 세션의 콜백은 시스템 큐에서 온다 — 델리게이트 타입을 `@MainActor` 로 두거나 `@preconcurrency` 로 채택하지 말고, 상태는 잠금으로 지킨다.
- 강제: `scripts/check-bgtask-handler-isolation.py`(CI lint — BGTask 콜백 + `TimelineView`·`Canvas` + URLSession 델리게이트). 회귀 테스트는 **비격리 테스트
  메서드**여야 한다 — `@MainActor` 클래스에 넣으면 이 버그를 구조적으로 못 잡는다
  (`AlarmTalkTests/BackgroundSyncTaskLaunchHandlerTests`).

### 테스트가 Sentry 로 쏘지 않게 한다 (양 앱)

로보렉트릭이 매니페스트의 `AlarmTalkApplication` 을 그대로 띄우고, iOS 유닛 테스트는 TEST_HOST 로
호스트 앱을 launch 한다 — **둘 다 프로덕션 초기화 경로를 탄다.** 2026-09-21 기준 Sentry 이벤트의
99%(안드로이드 두 이슈만 10,256건)가 이 맥의 유닛 테스트였다. 진짜 사고가 그 사이에 묻힌다.

- 안드로이드: `app/src/test/resources/robolectric.properties` 의 `application=android.app.Application`
  (1차) + `AlarmTalkApplication.shouldInitializeSentry`(2차). **기기 계측 테스트**는 `AlarmTalkTestRunner`
  (`app/src/androidTest`)가 같은 1차를 맡는다 — 운영 Application 을 띄우지 않는다(2026-10-26 녹음 계측 테스트가
  dev 앱 안에서 돌아 Sentry ANDROID-1Q 를 열었다).
- iOS: `AlarmTalkLog.shouldStartCrashReporting(dsn:isRunningTests:)`.
- ⚠ **예외 이름·메시지로 거르지 말 것.** 실기기에서 올라오는 것은 무엇이든 그대로 올라가야 한다
  (`WorkManager is not initialized` 는 실기기에서 나면 진짜 사고이고, 그 유일한 신호다).

### UI 테스트는 CI 에서 돌지 않는다 — **낡은 줄 아무도 모른다** (iOS)

`ios-build.yml` 은 유닛 테스트 + Release 빌드만 돌린다. `AlarmTalkUITests` 는 로컬에서만 도므로
화면에서 없앤 행을 계속 찾는 테스트가 조용히 남는다. 실제로 같은 테스트가 두 번 낡았다 —
'진동'(2026-08-17 삭제) → '다시 울림'(편집기에서 없앰) → 지금은 '목소리 크기'.
**행 이름으로 검사할 때는 그 행이 지금 있는지, 어떤 조건에서 그려지는지 먼저 확인할 것**
(예: '알람음' 행이 있는 '세부 설정' 카드는 `playMode != .voiceOnly` 일 때만 그려진다).

## 진행 중 작업 (세션 재개 시 먼저 읽을 것)
확인할 것(스토어 상태·실기기 확인·오너 할 일·남은 개발): **[`docs/qa/dev-test-handoff.md`](docs/qa/dev-test-handoff.md)** — 저장소의 유일한 확인 목록이다.
