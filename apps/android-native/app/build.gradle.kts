import java.io.File
import java.util.Properties
import javax.inject.Inject

plugins {
    id("com.android.application")
    // Kotlin 은 AGP 9 의 내장 Kotlin 이 돌린다 — `org.jetbrains.kotlin.android` 를 다시 걸지 말 것(AGP 9 는 그 플러그인과 함께 쓰면 빌드를 막는다).
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
    // FCM: google-services.json(app/src/{dev,prod}/) 을 읽어 Firebase 초기화 리소스를 생성.
    id("com.google.gms.google-services")
    // Sentry: 릴리스(R8) 빌드의 매핑 올리기 — 토큰이 있을 때만(아래 `sentry { }`).
    id("io.sentry.android.gradle")
}

// 개인정보 처리방침·이용약관 전문을 앱에 싣는다.
//
// 동의 화면에서 항목을 펼치면 앱 안에서 전문을 그대로 읽을 수 있어야 한다 — 브라우저로
// 내보내면 동의 흐름이 끊기고, 네트워크가 없으면 아예 못 읽는다.
//
// **사본을 만들지 않는다.** 랜딩(apps/landing/lib/legal-docs.ts)이 빌드 시 읽는 것과 같은
// docs/legal/*.md 를 그대로 복사하므로 단일 출처가 유지된다. 문서를 고치면 다음 빌드에
// 자동 반영되고, 앱만 옛 문안을 들고 있는 상태가 생기지 않는다.
val legalDocsDir = rootProject.file("../../docs/legal")

//
// AGP 9 는 소스 세트에 Provider(빌드 폴더)를 직접 더하지 못하게 한다 — 출력 폴더를 가진 작업을 변형 API 에 생성 자산으로
// 넘긴다(아래 `androidComponents`). 작업 의존도 그 연결이 함께 건다. 앱 안의 경로는 그대로 `assets/legal/*.md` 다.
abstract class CopyLegalDocs : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val docs: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @get:Inject
    abstract val fs: FileSystemOperations

    @TaskAction
    fun copy() {
        fs.sync {
            from(docs)
            into(outputDir.dir("legal"))
        }
    }
}

val copyLegalDocs = tasks.register<CopyLegalDocs>("copyLegalDocs") {
    docs.from(File(legalDocsDir, "privacy-policy.ko.md"), File(legalDocsDir, "terms-of-service.ko.md"))
    outputDir.set(layout.buildDirectory.dir("generated/assets/legal"))
}

/**
 * 앱에 실리는 법무 문서의 정책 버전. 동의를 기록할 때 '내가 실제로 보여준 문서' 로 함께
 * 보내고, 서버가 게시 중인 버전과 다르면 기록이 거부된다.
 *
 * 런타임에 마크다운을 파싱하지 않고 여기서 뽑는 이유: 파싱이 어긋나면 값이 null 이 되고,
 * 그러면 **모든 동의 기록이 거부돼 신규 가입이 통째로 막힌다.** 빌드가 실패하는 편이
 * 비교할 수 없이 낫다. 두 문서의 버전이 다른 것도 여기서 잡는다.
 */
val legalPolicyVersion: String = run {
    val re = Regex("""^정책 버전:\s*(\d+)\s*$""", RegexOption.MULTILINE)
    val versions = listOf("privacy-policy.ko.md", "terms-of-service.ko.md").associateWith { name ->
        val file = File(legalDocsDir, name)
        require(file.isFile) { "법무 문서를 찾을 수 없다: ${'$'}{file.absolutePath}" }
        re.find(file.readText(Charsets.UTF_8))?.groupValues?.get(1)
            ?: error("${'$'}name 에서 '정책 버전: N' 줄을 찾지 못했다. 문서 머리말을 확인할 것.")
    }
    val distinct = versions.values.distinct()
    require(distinct.size == 1) { "법무 문서 정책 버전이 서로 다르다: ${'$'}versions" }
    distinct.single()
}

fun String.asBuildConfigString(): String =
    "\"${replace("\\", "\\\\").replace("\"", "\\\"")}\""

/** 환경(dev·prod)마다 다른 값 — BuildConfig 필드와 매니페스트 자리표시자를 한 곳에서 단다. 두 플레이버가 같은 이름을 갖는다. */
fun com.android.build.api.dsl.ApplicationProductFlavor.env(
    apiBaseUrl: String,
    sentryDsn: String,
    sentryEnvironment: String,
    admobRewardedAdUnitId: String,
    admobBannerAdUnitId: String,
    admobAppId: String,
) {
    buildConfigField("String", "VOICE_ALARM_API_BASE_URL", apiBaseUrl.asBuildConfigString())
    buildConfigField("String", "VOICE_ALARM_SENTRY_DSN", sentryDsn.asBuildConfigString())
    buildConfigField("String", "VOICE_ALARM_SENTRY_ENVIRONMENT", sentryEnvironment.asBuildConfigString())
    buildConfigField("String", "ADMOB_REWARDED_AD_UNIT_ID", admobRewardedAdUnitId.asBuildConfigString())
    buildConfigField("String", "ADMOB_BANNER_AD_UNIT_ID", admobBannerAdUnitId.asBuildConfigString())
    manifestPlaceholders["admobAppId"] = admobAppId
}

val releaseKeystoreProps = rootProject.file("keystore.properties")
    .takeIf { it.exists() }
    ?.let { propsFile ->
        Properties().apply { propsFile.inputStream().use { load(it) } }
    }

// dev 플레이버 디버그 서명을 팀 공용 키스토어로 고정한다. 이렇게 해야 어느 PC/CI 에서 빌드해도
// SHA-1 이 동일하게 유지되어 Google 로그인(OAuth Android 클라이언트의 SHA-1 매칭)이 항상 통과한다.
// 파일이 없으면(예: 외부 기여자) 기본 debug.keystore 로 폴백한다.
val devDebugKeystoreProps = rootProject.file("dev-debug-keystore.properties")
    .takeIf { it.exists() }
    ?.let { propsFile ->
        Properties().apply { propsFile.inputStream().use { load(it) } }
    }
    ?.takeIf { rootProject.file(it.getProperty("storeFile") ?: "").exists() }

android {
    namespace = "com.alarmtalk.app"
    // 37.2(부 판) — Compose 1.13(BoM 2026.12)이 37.1 이상을 요구한다(AAR 메타데이터 검사). targetSdk 와는 따로다.
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.alarmtalk.app"
        minSdk = 26
        targetSdk = 36
        // 릴리스마다 versionCode +1(Play 는 이전 업로드보다 큰 값만 받는다), versionName 은 iOS 와 같은 값. 회차별 내용은
        // git 기록·출시 노트에 있다. ⚠ **강제 업데이트 하한이 되는 빌드**(`app-version.ts` 의 Android `minSupported`)는
        // Play 게재를 확인한 **뒤에만** 서버 하한을 올린다 — 받을 것이 없는 강제 업데이트로 앱이 벽돌이 된다(20 은 두 앱을 가리켜 하한으로 못 쓴다).
        versionCode = 45
        versionName = "1.4.5"

        testInstrumentationRunner = "com.alarmtalk.app.AlarmTalkTestRunner"

        // 지원 로케일을 한국어(기본)·영어·일본어로 선언한다. 기기 언어가 en/ja 면
        // values-en/values-ja 가, 그 외에는 기본 values(한국어)가 적용된다.
    }

    androidResources {
        localeFilters += listOf("ko", "en", "ja")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    defaultConfig {
        buildConfigField("String", "LEGAL_POLICY_VERSION", legalPolicyVersion.asBuildConfigString())
    }

    val alarmTalkDevApiBaseUrl = providers.gradleProperty("alarmTalkDevApiBaseUrl")
        .orElse("https://api-dev.alarm-talk.com/api/")
        .get()
    val alarmTalkProdApiBaseUrl = providers.gradleProperty("alarmTalkProdApiBaseUrl")
        .orElse("https://api.alarm-talk.com/api/")
        .get()
    val alarmTalkDevSentryDsn = providers.gradleProperty("alarmTalkDevSentryDsn")
        .orElse("")
        .get()
    val alarmTalkProdSentryDsn = providers.gradleProperty("alarmTalkProdSentryDsn")
        .orElse("")
        .get()
    // AdMob 보상형 광고(`docs/spec/ad-rewards.md`). 광고 SDK 는 앱 id 가 매니페스트에 **없으면 시작하자마자 죽으므로**
    // 앱 id 는 언제나 채운다 — 값이 없으면 Google 의 시험용 앱 id 다. 기능을 켜는 것은 광고 단위 id 하나이고, 비면
    // 광고 버튼을 그리지 않는다. dev 는 Google 의 시험용 보상형 단위가 기본이라 광고가 뜨는 것까지 볼 수 있다 — 단
    // 그 단위는 우리 서버로 확인 콜백을 보내지 않아 보상이 쌓이지 않는다. 보상까지 보려면 SSV 를 dev 서버로 둔 우리
    // 단위를 `alarmTalkDevAdmobRewardedAdUnitId` 로 넣는다.
    // ⚠ 빈 값도 '없음' 으로 읽는다(코덱스 #925) — `orElse` 는 속성이 **있으면** 빈 문자열이라도 그대로 두어, 빈 앱 id 가
    //   매니페스트에 들어가 SDK 가 시작 때 죽는다.
    fun admobProperty(name: String, fallback: String): String =
        providers.gradleProperty(name).orNull?.trim()?.takeIf { it.isNotEmpty() } ?: fallback
    val admobTestAppId = "ca-app-pub-3940256099942544~3347511713"
    val alarmTalkDevAdmobAppId = admobProperty("alarmTalkDevAdmobAppId", admobTestAppId)
    val alarmTalkProdAdmobAppId = admobProperty("alarmTalkProdAdmobAppId", admobTestAppId)
    val alarmTalkDevAdmobRewardedAdUnitId =
        admobProperty("alarmTalkDevAdmobRewardedAdUnitId", "ca-app-pub-3940256099942544/5224354917")
    val alarmTalkProdAdmobRewardedAdUnitId = admobProperty("alarmTalkProdAdmobRewardedAdUnitId", "")
    // 무료 계정의 목록 끝 배너(`docs/spec/ad-rewards.md` §2-1). 보상형과 같은 규칙이다 — dev 기본값은 Google 의 시험용
    // 적응형 배너 단위, 운영은 `~/.gradle/gradle.properties` 의 `alarmTalkProdAdmobBannerAdUnitId` 가 없으면 배너를 그리지 않는다.
    val alarmTalkDevAdmobBannerAdUnitId =
        admobProperty("alarmTalkDevAdmobBannerAdUnitId", "ca-app-pub-3940256099942544/9214589741")
    val alarmTalkProdAdmobBannerAdUnitId = admobProperty("alarmTalkProdAdmobBannerAdUnitId", "")

    signingConfigs {
        if (releaseKeystoreProps != null) {
            create("release") {
                storeFile = rootProject.file(releaseKeystoreProps.getProperty("storeFile"))
                storePassword = releaseKeystoreProps.getProperty("storePassword")
                keyAlias = releaseKeystoreProps.getProperty("keyAlias")
                keyPassword = releaseKeystoreProps.getProperty("keyPassword")
            }
        }
        if (devDebugKeystoreProps != null) {
            create("devDebug") {
                storeFile = rootProject.file(devDebugKeystoreProps.getProperty("storeFile"))
                storePassword = devDebugKeystoreProps.getProperty("storePassword")
                keyAlias = devDebugKeystoreProps.getProperty("keyAlias")
                keyPassword = devDebugKeystoreProps.getProperty("keyPassword")
            }
        }
    }

    flavorDimensions += "environment"
    productFlavors {
        create("dev") {
            dimension = "environment"
            applicationIdSuffix = ".dev"
            env(
                apiBaseUrl = alarmTalkDevApiBaseUrl,
                sentryDsn = alarmTalkDevSentryDsn,
                sentryEnvironment = "development",
                admobRewardedAdUnitId = alarmTalkDevAdmobRewardedAdUnitId,
                admobBannerAdUnitId = alarmTalkDevAdmobBannerAdUnitId,
                admobAppId = alarmTalkDevAdmobAppId,
            )
        }
        create("prod") {
            dimension = "environment"
            env(
                apiBaseUrl = alarmTalkProdApiBaseUrl,
                sentryDsn = alarmTalkProdSentryDsn,
                sentryEnvironment = "production",
                admobRewardedAdUnitId = alarmTalkProdAdmobRewardedAdUnitId,
                admobBannerAdUnitId = alarmTalkProdAdmobBannerAdUnitId,
                admobAppId = alarmTalkProdAdmobAppId,
            )
        }
    }

    buildTypes {
        debug {
            // 디버그 빌드를 공용 키스토어로 고정 서명 → 어느 PC/CI 에서 빌드해도 SHA-1 동일.
            // (Google 로그인은 패키지명 + SHA-1 매칭이라 dev OAuth 클라이언트에 등록된
            // 8E:05:92… 와 항상 일치해야 통과.) 파일이 없으면 기본 debug.keystore 폴백.
            if (devDebugKeystoreProps != null) {
                signingConfig = signingConfigs.getByName("devDebug")
            }
        }
        release {
            if (releaseKeystoreProps != null) {
                signingConfig = signingConfigs.getByName("release")
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            ndk {
                debugSymbolLevel = "SYMBOL_TABLE"
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests {
            // Robolectric 단위 테스트가 앱 리소스(strings.xml 등)에 접근할 수 있도록 한다.
            isIncludeAndroidResources = true
        }
    }
}


kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

composeCompiler {
    // 리스트·응답 모델을 stable 로 취급해 불필요한 리컴포지션을 막는다.
    // 무엇을·왜 넣었는지는 그 파일 주석에 있다. **거짓말을 적으면 화면이 안 갱신된다.**
    stabilityConfigurationFiles.add(
        rootProject.layout.projectDirectory.file("compose-stability.conf"),
    )
    // 리컴포지션 상태를 다시 재려면 아래 두 줄을 켜고 빌드한 뒤
    // `app/build/compose-reports/app_devDebug-composables.txt` 를 본다.
    // metricsDestination = layout.buildDirectory.dir("compose-metrics")
    // reportsDestination = layout.buildDirectory.dir("compose-reports")
}

// ── Sentry: 릴리스 빌드의 R8 매핑 올리기 ─────────────────────────────────────────────
//
// R8 이 클래스·메서드 이름을 줄이므로(`b5.o` 같은) 매핑이 없으면 Sentry 의 스택을 읽을 수 없다. 플러그인이
// 릴리스 빌드에 ProGuard UUID 를 심고(assets 의 `sentry-debug-meta.properties` — SDK 가 읽어 이벤트에 싣는다)
// 그 빌드의 mapping.txt 를 같은 UUID 로 올린다. 절차는 `docs/ops/environments.md` 「Android 배포 순서」.
//
// ⚠ **토큰이 있을 때만 한다.** 환경 변수 `SENTRY_AUTH_TOKEN` 이 없으면 플러그인은 어느 변형에도 작업을 걸지
//   않는다(UUID 도 심지 않는다) — 빌드는 그대로 되고 원격으로 나가는 것이 없다. 로컬·CI 의 평소 빌드가 그렇다.
// ⚠ **SDK 버전을 바꾸지 않는다** — 자동 설치를 끈다. SDK 는 아래 dependencies 의 `sentry-android-core` 한 줄이
//   정한다(루트 build.gradle.kts 의 플러그인 판과 무관하다).
// ⚠ **앱 코드를 바꾸지 않는다** — 바이트코드 계측(트레이싱)을 끈다. 소스 컨텍스트·네이티브 심볼·의존성 보고도
//   싣지 않고, 플러그인 자체의 사용 통계(telemetry)도 보내지 않는다.
// 디버그 빌드 유형은 언제나 제외한다 — dev 디버그 빌드는 이 플러그인이 없을 때와 같다.
val sentryAuthToken: String? = providers.environmentVariable("SENTRY_AUTH_TOKEN").orNull?.takeIf { it.isNotBlank() }

sentry {
    org.set("alarmtalk")
    // 이슈 이름이 ALARMTALK-ANDROID-* 인 프로젝트. 매핑은 UUID 로 찾으므로 dev 릴리스 빌드가 올려도 섞이지 않는다.
    projectName.set("alarmtalk-android")
    authToken.set(sentryAuthToken)
    includeProguardMapping.set(sentryAuthToken != null)
    autoUploadProguardMapping.set(sentryAuthToken != null)
    ignoredBuildTypes.set(if (sentryAuthToken != null) setOf("debug") else setOf("debug", "release"))
    autoInstallation { enabled.set(false) }
    tracingInstrumentation { enabled.set(false) }
    includeSourceContext.set(false)
    includeNativeSources.set(false)
    uploadNativeSymbols.set(false)
    includeDependenciesReport.set(false)
    telemetry.set(false)
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyLegalDocs, CopyLegalDocs::outputDir)
    }
}

// ⚠ Robolectric 은 기본으로 **테스트가 도는 중에** 안드로이드 런타임 jar(android-all-instrumented, 약 170MB)를
// Maven Central 에서 내려받는다. 그 다운로드는 재시도가 없어서 CI 에서 한 번 끊기면 그 JVM 의 테스트 클래스가
// 전부 `MavenArtifactFetcher` AssertionError 로 무더기 실패했다(2026-12 develop 푸시에서 여러 번 — 코드와 무관한 빨간불).
// 그래서 jar 를 **Gradle 의존성으로** 받게 하고(재시도·캐시가 붙는다), Robolectric 은 오프라인으로 그 폴더만 보게 한다.
// - 테스트가 쓰는 SDK 는 `@Config(sdk = [34])` 하나다 → 14 판 하나만 받는다. 다른 SDK 를 쓰는 테스트를 더하면
//   그 판을 여기에 더한다(오프라인이라 없으면 곧바로 실패해 알려 준다).
// - 판 이름 끝의 `-i7` 은 Robolectric 버전이 정한다. Robolectric 을 올리면 이 값도 함께 맞춘다.
val robolectricAndroidAll = "14-robolectric-10818077-i7"
val robolectricRuntime: Configuration = configurations.create("robolectricRuntime")
val robolectricJarsDir = layout.buildDirectory.dir("robolectric-jars")
val copyRobolectricJars = tasks.register<Copy>("copyRobolectricJars") {
    from(robolectricRuntime)
    into(robolectricJarsDir)
}
tasks.withType<Test>().configureEach {
    dependsOn(copyRobolectricJars)
    systemProperty("robolectric.offline", "true")
    systemProperty("robolectric.dependency.dir", robolectricJarsDir.get().asFile.absolutePath)
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")

    implementation(composeBom)

    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    // 앱 프로세스 포그라운드 복귀 감지(ProcessLifecycleOwner) — 복귀 시 계정 확인 워커를 건다.
    implementation("androidx.lifecycle:lifecycle-process:2.11.1")
    // FCM(플랜·목소리·계정 신호) — 앱이 백그라운드/종료여도 data push 를 받는다. BoM 으로 버전 통일.
    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("androidx.room:room-ktx:2.8.5")
    implementation("androidx.room:room-runtime:2.8.5")
    implementation("androidx.security:security-crypto:1.1.0")
    // ⚠ **2.10 아래로 내리지 말 것**(2026-10-11, ALARMTALK-ANDROID-Y). 기본 목소리 받기 워커가
    // `dataSync` 포그라운드 서비스를 올리는데(`sync/StockClipPrefetchWorker.kt`), Android 15 부터
    // 시스템은 그 서비스를 `Service.onTimeout` 으로 끝내라고 할 수 있다. 2.9.x 의
    // `SystemForegroundService` 는 그 콜백이 없어 서비스가 그대로 떠 있고, 시스템이 10초 뒤
    // **앱을 죽인다**(1.2.10 이 2.9.1 이었다). 2.10 부터 WorkManager 가 그 작업과 서비스를 스스로
    // 멈추고 작업은 다시 예약된다. 회귀 `sync/WorkManagerForegroundTimeoutContractTest`.
    // 2.11·2.12 가 요구하던 Kotlin 2.1.20 · 코루틴 1.9.0 · Room 2.7.0 은 2026-12-18 에 함께 올렸다.
    // 매니페스트의 `SystemForegroundService` 타입 합치기(`dataSync`)는 그대로 필요하다 — 라이브러리 매니페스트에
    // 타입이 없다.
    implementation("androidx.work:work-runtime-ktx:2.12.0")
    implementation("com.android.billingclient:billing-ktx:9.2.1")
    // Google Play In-App Updates(신 Play SDK). Play 설치본에서만 실제 트리거되고
    // debug/사이드로드에선 no-op(콜백에서 예외 방어). 구 com.google.android.play:core 미사용.
    implementation("com.google.android.play:app-update:2.1.0")
    // ⚠ 앱 코드는 Fragment 를 쓰지 않지만 지우지 말 것 — play-services-base(광고·위치·결제가 끌어온다)가 fragment 1.1.0 을
    // 끌어온다. 예전에는 play-services-auth 가 1.5.7 로 올려 두었는데 그걸 지우자 1.1.0 으로 내려가, release lint 가
    // `registerForActivityResult`(ui/app/InAppUpdateManager.kt)에 InvalidFragmentVersionForActivityResult 오류를 냈다 —
    // 1.3.0 아래의 Fragment 는 액티비티 결과 요청 코드를 망가뜨린다(2026-12-31 `:app:dependencies` 로 확인).
    implementation("androidx.fragment:fragment-ktx:1.9.2")
    // play-services-auth(구글 로그인 SDK)는 없다(2026-12-31). 로그인은 2026-12-30 에 없앴고, 마지막으로 남았던 옛 계정의
    // 구글 연결 끊기(`revokeAccess`)도 지웠다 — 남은 구글 승인은 OAuth 클라이언트를 지울 때 무효가 된다
    // (`docs/spec/session-and-auth.md` 「옛 로그인 계정 → 익명 계정」). 되살리지 말 것.
    // ⚠ 앱 코드는 위치 API 를 쓰지 않지만 지우지 말 것 — billing 8·9 가 이걸 19.0.0 으로
    // 끌어온다(9.2.1 도 그대로 — 2026-12-31 `:app:dependencies` 로 확인). 이 줄이 그 전이 의존을 최신(21.x)으로 올려 두고 있어, 지우면 APK 에서 빠지는 게
    // 아니라 19.0.0 으로 내려간다(2026-09-29 `:app:dependencies` 전후 비교로 확인).
    implementation("com.google.android.gms:play-services-location:21.4.0")
    // 보상형 광고 — 무료 사용자의 직접 입력 한 번(`docs/spec/ad-rewards.md`).
    // ⚠ 24.9.0 부터 Kotlin 2.3 메타데이터로 빌드됐다 — Kotlin 플러그인을 2.3 아래로 내리면 못 읽는다(2026-10-19 확인).
    implementation("com.google.android.gms:play-services-ads:25.6.0")
    // 광고 동의(UMP) — 광고 SDK 가 이미 끌어오는 판(3.2.0)을 직접 쓰므로 명시한다(`ads/RewardedAds.kt`).
    implementation("com.google.android.ump:user-messaging-platform:4.0.0")
    implementation("io.sentry:sentry-android-core:8.69.1")
    implementation("com.squareup.okhttp3:logging-interceptor:5.5.1")
    implementation("com.squareup.retrofit2:converter-gson:3.0.0")
    implementation("com.squareup.retrofit2:retrofit:3.0.0")

    ksp("androidx.room:room-compiler:2.8.5")

    debugImplementation("androidx.compose.ui:ui-tooling")

    testImplementation("junit:junit:4.13.2")
    // runTest 의 가상 시계 — 저장이 날씨 응답을 기다리는 상한(WeatherResolveTimeoutTest)을 8초
    // 실제로 기다리지 않고 검증한다. 버전은 앱이 실제로 쓰는 coroutines-core(1.9.0 — lifecycle 2.11 등이
    // 끌어오는 값, `:app:dependencies` 로 확인)와 맞춘다. core 와 test 가 어긋나면 내부 API 가 갈려 테스트 러너가 깨진다.
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    // Context/리소스가 필요한 라벨 함수의 단위 테스트용(앱 기본 로케일 = 한국어 리소스 로드).
    testImplementation("org.robolectric:robolectric:4.18.1")
    // Robolectric 이 테스트 도중에 내려받던 안드로이드 런타임 jar 를 Gradle 이 미리 받는다(아래 `robolectricRuntime`).
    robolectricRuntime("org.robolectric:android-all-instrumented:$robolectricAndroidAll") { isTransitive = false }
    testImplementation("androidx.test:core-ktx:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
}
