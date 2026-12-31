plugins {
    // AGP 9 는 Kotlin 을 직접 돌린다(내장 Kotlin) — `org.jetbrains.kotlin.android` 플러그인은 더 쓰지 않는다(2026-12-31).
    // Kotlin 판은 아래 Compose 컴파일러 플러그인 판이 정한다: 그 플러그인이 같은 판의 Kotlin Gradle 플러그인을 빌드
    // 클래스패스에 올리고, AGP 의 내장 Kotlin 이 그것을 쓴다(AGP 가 기본으로 끌어오는 판보다 높으면 높은 쪽이 이긴다).
    id("com.android.application") version "9.5.3" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    id("com.google.devtools.ksp") version "2.3.16" apply false
    // FCM(플랜·목소리·계정 신호)용 google-services 플러그인. app 모듈에서 apply.
    id("com.google.gms.google-services") version "4.6.0" apply false
    // Sentry: 릴리스(R8) 빌드의 mapping.txt 를 올려 스택을 되읽는다 — 설정과 이유는 app 모듈의 `sentry { }`.
    // 5.12.2 에 묶어 두었던 이유(6.x 가 Gradle 8.10 에 없는 `Exec` API 를 불러 매핑 올리기에서 죽었다)는 Gradle 9 로
    // 옮기며 없어졌다(2026-12-31). SDK 판은 이 플러그인과 무관하다 — 자동 설치를 꺼 두었고, 심는
    // `io.sentry.ProguardUuids` 는 앱의 `sentry-android-core` 가 그대로 읽는다.
    id("io.sentry.android.gradle") version "6.30.0" apply false
}
