import java.io.DataOutputStream
import java.io.File
import java.util.Properties
import kotlin.math.PI
import kotlin.math.sin
import org.gradle.api.DefaultTask
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.TaskAction

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
    // FCM: google-services.json(app/src/{dev,prod}/) 을 읽어 Firebase 초기화 리소스를 생성.
    id("com.google.gms.google-services")
    // Sentry: 릴리스(R8) 빌드의 매핑 올리기 — 토큰이 있을 때만(아래 `sentry { }`).
    id("io.sentry.android.gradle")
}

abstract class GenerateAlarmToneTask : DefaultTask() {
    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun generate() {
        val rawDir = outputDir.get().asFile.resolve("raw")
        rawDir.mkdirs()

        val sampleRate = 44_100
        val durationSeconds = 2
        val samples = sampleRate * durationSeconds
        val dataSize = samples * 2
        val file = rawDir.resolve("voice_alarm_default.wav")

        DataOutputStream(file.outputStream()).use { out ->
            fun ascii(value: String) = out.write(value.toByteArray(Charsets.US_ASCII))
            fun intLe(value: Int) {
                out.write(value and 0xff)
                out.write(value shr 8 and 0xff)
                out.write(value shr 16 and 0xff)
                out.write(value shr 24 and 0xff)
            }
            fun shortLe(value: Int) {
                out.write(value and 0xff)
                out.write(value shr 8 and 0xff)
            }

            ascii("RIFF")
            intLe(36 + dataSize)
            ascii("WAVE")
            ascii("fmt ")
            intLe(16)
            shortLe(1)
            shortLe(1)
            intLe(sampleRate)
            intLe(sampleRate * 2)
            shortLe(2)
            shortLe(16)
            ascii("data")
            intLe(dataSize)

            for (i in 0 until samples) {
                val envelope = if (i % sampleRate < sampleRate / 2) 1.0 else 0.35
                val wave = sin(2.0 * PI * 880.0 * i / sampleRate)
                val sample = (wave * envelope * Short.MAX_VALUE * 0.45).toInt()
                shortLe(sample)
            }
        }
    }
}

val generateAlarmTone = tasks.register<GenerateAlarmToneTask>("generateAlarmTone") {
    outputDir.set(layout.buildDirectory.dir("generated/res/alarmTone"))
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

val copyLegalDocs = tasks.register<Copy>("copyLegalDocs") {
    from(legalDocsDir) {
        include("privacy-policy.ko.md", "terms-of-service.ko.md")
    }
    into(layout.buildDirectory.dir("generated/assets/legal/legal"))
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

// 카카오 네이티브 앱 키(카카오 앱 1500680). 정식 앱 키에는 iOS 번들·정식 패키지가, dev 키에는
// `com.alarmtalk.app.dev` 가 등록돼 있다 — 패키지와 키가 어긋나면 카카오가 로그인을 거절한다.
val KAKAO_PROD_NATIVE_APP_KEY = "5ff9bb2b1270702347556630be69905a"
val KAKAO_DEV_NATIVE_APP_KEY = "0389478fa308f9bfa024700eb5266fcd"

fun String.asBuildConfigString(): String =
    "\"${replace("\\", "\\\\").replace("\"", "\\\"")}\""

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
    compileSdk = 36

    defaultConfig {
        applicationId = "com.alarmtalk.app"
        minSdk = 26
        targetSdk = 36
        // 릴리스마다 수동으로 versionCode +1, versionName 갱신. (Play 는 업로드마다 더 큰
        // versionCode 를 요구 — 이전 업로드값보다 반드시 크게.) 1.1.3 = 18, 1.2.1 = 21.
        //
        // 20 은 건너뛴다. 7/29 에 20 을 찍은 빌드가 이미 Play 에 올라가 있는데, 클라가
        // document_version 을 보내기 시작한 건 그 다음날(7/30)이다. 즉 "versionCode 20" 이
        // 두 가지 앱을 가리켜서 강제 업데이트 하한으로 쓸 수 없다 — app-version.ts 의
        // minSupported 도 21 로 맞춰 두었다.
        // 25 = 1.2.5. 기본 목소리 4종 교체 릴리스다. ⚠ 이 빌드는 **강제 업데이트 하한**이
        // 되므로(`app-version.ts` 의 `minSupported: 25`) 스토어 게재 전에 서버를 올리면
        // 안 된다 — 받을 것이 없는 강제 업데이트로 앱이 벽돌이 된다.
        // 26 = 1.2.6. 울림/구독 동기화 안정화 릴리스다.
        // 27 = 1.2.7. 로그인 직후 동의 전 백그라운드 알람 동기화가 403 만 반복하던 것과,
        // 워커 취소·일시적 네트워크 실패를 Sentry 이슈로 올리던 것을 고친다(#749).
        // 28 = 1.2.8. 결제(애플 체인 소유권·확정 정직화)와 목소리 등록 진행률(생성+다운로드
        // 하나의 퍼센트)·등록 직후 목록 갱신 릴리스. iOS 와 같은 versionName 을 쓴다.
        // 29 = 1.2.9. Sentry 후속: 유닛 테스트가 프로덕션 Application 을 띄워 이벤트를 1만 건
        // 쏘던 것, 인증 워커가 폐기된 토큰으로 401 을 영원히 재시도하던 것, 로그인 이메일
        // 형식 판정이 서버보다 빡빡해 정당한 주소가 막히던 것을 고친다.
        // 30 = 1.2.10. 기간 한정 개인 플랜(서버 계산 plan·종료 안내)과 웰컴 코드 안내 폐지,
        // 목소리 등록의 '목소리 느낌'(자동·경쾌·차분) 선택 릴리스. iOS 와 같은 versionName 을 쓴다.
        // ⚠ 이 빌드는 **강제 업데이트 하한**이다(`app-version.ts` 의 Android `minSupported`).
        // 하한이 되는 빌드는 **Play 게재를 확인하기 전에** 서버를 올리면 안 된다 — 받을 것이 없는
        // 강제 업데이트로 앱이 벽돌이 된다. iOS 하한은 App Store 게재로 **따로** 간다.
        // 31 = 1.2.11. 목소리 등록의 '톤 조절'(높이 −10…+6반음 — 서버가 구워 알람까지 같은 높이),
        // 무음 알람 수정(유료 목소리를 못 쓰면 기본 목소리로 운다), 영어·일본어 화면, 날씨 출처 줄
        // 릴리스. 서버(develop→main)와 **동시에** 낸다 — 심사를 통과한 앱을 대기시켜 두고 머지 뒤 출시한다.
        // 32 = 1.2.12. 프로모 코드 등록을 없앤다 — iOS 1.2.11 이 App Store 지침 3.1.1(인앱 결제 외 수단으로
        // 유료 기능 해제)로 반려됐다. 이 빌드의 코드 칸은 선물·초대 코드를 받았다(선물은 33 에서 없앴다).
        // iOS 도 같은 내용으로 1.2.12 를 낸다.
        // 33 = 1.2.13. 선물 코드를 없앤다 — iOS 1.2.12 가 같은 지침 3.1.1 로 두 번째 반려됐다("선물 코드로
        // 디지털 기능을 연다"). 선물 구매(1회성 상품 `personal_gift_1m`)·선물 공유 문구·유료 게이트의 코드
        // 입력을 지웠고, 코드 칸은 초대 코드만 받는다(더보기 → 초대 코드 등록). iOS 와 같은 versionName 을 쓴다.
        // 34 = 1.2.14. 탈퇴 유예 화면을 없앤다 — 탈퇴 신청은 모든 기기에서 로그아웃하고, 30일 안에 다시 로그인하면
        //   서버가 탈퇴를 철회한다(#904). ⚠ 이 빌드는 **강제 업데이트 하한**이다(`app-version.ts` 의 Android
        //   `minSupported` 34 — Play 게재 확인 뒤 2026-10-16). 그때 서버의 옛 앱 호환 갈래를 지웠다. iOS 와 같은 versionName 을 쓴다.
        // 35 = 1.2.15. 목소리 등록 동의·재동의 뒤 동기화·목소리 대체 안내를 고친다.
        // 36 = 1.2.16. 커플·가족 이용권과 그것에만 딸린 기능(초대 코드·목소리 공유·가족 알람)을 없앤다(법무 문서 7).
        //   받아 둔 알람은 업데이트하며 내 알람으로 바뀐다(Room 28). ⚠ 이 빌드는 **강제 업데이트 하한**이 된다 — 옛 빌드는
        //   없앤 이용권과 코드 입력을 계속 보인다. 하한(`app-version.ts` 의 Android `minSupported` 36)은 **Play 게재를
        //   확인한 뒤** 올린다. 서버(정책 7·6 수락)가 이 빌드보다 먼저 나가야 한다. 광고 SDK 가 처음 실리는 빌드다.
        // 37 = 1.3.0. 법무 문서 8 을 싣는다(번들) — 서버(정책 8·7 수락)가 이 빌드보다 먼저 나가야 한다. Room 28→31(응원 칸·
        //   사용 기록 2판·날짜 지정 알람). ⚠ 이 빌드는 **강제 업데이트 하한**이 된다(`app-version.ts` 의 Android `minSupported` 37)
        //   — **Play 게재를 확인한 뒤에만** 올린다. 광고 노출은 꺼진 채다(운영 광고 단위 없음·서버 스위치 꺼짐).
        // 38 = 1.3.0 다시 올림(2026-11-30). 37 이 Play 사전 출시 로봇에서 카카오 SDK 의 리플렉션(`ClientErrorCause` 이름으로
        //   필드 찾기)이 R8 로 줄인 이름 때문에 실패해 앱이 죽었다(Sentry ALARMTALK-ANDROID-1W) — `proguard-rules.pro` 에
        //   카카오 공식 규칙을 더했다. 37 은 관리형 게시로 공개되지 않았다.
        // 39 = 1.3.0 다시 올림(2026-11-30). 38 도 사전 출시 로봇에서 R8 문제가 나왔다 — 사용 기록 칸(`UsageEventProps`) 중
        //   `@SerializedName` 이 없던 칸이 `a`·`b` 로 나가 서버가 배치째 400 을 내고 기록 큐가 멈췄다(Sentry ALARMTALK-ANDROID-1X).
        //   38 은 승인됐지만 게시하지 않았다. ⚠ 강제 업데이트 하한은 이제 **39** 다.
        // 40 = 1.4.0. 결제 전 목소리 미리듣기(저장하지 않으면 1시간 뒤 삭제), 등록 화면에서 관계·호칭 칸 삭제(등록 목소리는
        // 기본 문구를 읽는다), 무료 계정의 알람·목소리 목록 끝 배너 광고, 회원 탈퇴를 설정으로 옮김, 법무 문서 9 를 싣는다 —
        // 서버(정책 9·8 수락)가 이 빌드보다 먼저 나가야 한다. 강제 업데이트 하한은 아니다.
        // 41 = 1.4.1. 목소리 미리듣기를 듣지 않아도 저장할 수 있다(서버가 먼저 나가야 한다 — 옛 서버는 409 로 막는다),
        // 재동의 직후 홈에 남던 '필수 동의' 안내를 걷는다. 법무 문서는 9 그대로. 강제 업데이트 하한은 아니다.
        // 42 = 1.4.2. 받기 화면이 첫 알람에 쓸 목소리 하나만 기다린다, 직접 입력 칸 예문, 알람 목록의 미리듣기 안내 카드와
        // 첫 사용 단계 기록, 직접 입력 한도 안내의 '이용권 보기'. 서버·법무 문서 변경 없음. 강제 업데이트 하한은 아니다.
        versionCode = 42
        versionName = "1.4.2"

        testInstrumentationRunner = "com.alarmtalk.app.AlarmTalkTestRunner"

        // 지원 로케일을 한국어(기본)·영어·일본어로 선언한다. 기기 언어가 en/ja 면
        // values-en/values-ja 가, 그 외에는 기본 values(한국어)가 적용된다.
    }

    androidResources {
        localeFilters += listOf("ko", "en", "ja")
    }

    sourceSets["main"].res.srcDir(layout.buildDirectory.dir("generated/res/alarmTone"))
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/assets/legal"))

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
    val alarmTalkDevGoogleWebClientId = providers.gradleProperty("alarmTalkDevGoogleWebClientId")
        .orElse("")
        .get()
    val alarmTalkProdGoogleWebClientId = providers.gradleProperty("alarmTalkProdGoogleWebClientId")
        .orElse("")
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
            buildConfigField("String", "VOICE_ALARM_API_BASE_URL", alarmTalkDevApiBaseUrl.asBuildConfigString())
            buildConfigField(
                "String",
                "VOICE_ALARM_GOOGLE_WEB_CLIENT_ID",
                alarmTalkDevGoogleWebClientId.asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "VOICE_ALARM_SENTRY_DSN",
                alarmTalkDevSentryDsn.asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "VOICE_ALARM_SENTRY_ENVIRONMENT",
                "development".asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "ADMOB_REWARDED_AD_UNIT_ID",
                alarmTalkDevAdmobRewardedAdUnitId.asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "ADMOB_BANNER_AD_UNIT_ID",
                alarmTalkDevAdmobBannerAdUnitId.asBuildConfigString(),
            )
            manifestPlaceholders["admobAppId"] = alarmTalkDevAdmobAppId
            // 카카오 로그인 — dev 앱(`com.alarmtalk.app.dev`) 전용 네이티브 앱 키. 같은 카카오 앱(1500680)의 두 번째
            // 키라 서버의 앱 ID 대조는 그대로 통과한다. 네이티브 앱 키는 앱에 실리는 공개 식별자다(키 해시로 지킨다).
            buildConfigField("String", "KAKAO_NATIVE_APP_KEY", KAKAO_DEV_NATIVE_APP_KEY.asBuildConfigString())
            manifestPlaceholders["kakaoScheme"] = "kakao$KAKAO_DEV_NATIVE_APP_KEY"
        }
        create("prod") {
            dimension = "environment"
            buildConfigField("String", "VOICE_ALARM_API_BASE_URL", alarmTalkProdApiBaseUrl.asBuildConfigString())
            buildConfigField(
                "String",
                "VOICE_ALARM_GOOGLE_WEB_CLIENT_ID",
                alarmTalkProdGoogleWebClientId.asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "VOICE_ALARM_SENTRY_DSN",
                alarmTalkProdSentryDsn.asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "VOICE_ALARM_SENTRY_ENVIRONMENT",
                "production".asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "ADMOB_REWARDED_AD_UNIT_ID",
                alarmTalkProdAdmobRewardedAdUnitId.asBuildConfigString(),
            )
            buildConfigField(
                "String",
                "ADMOB_BANNER_AD_UNIT_ID",
                alarmTalkProdAdmobBannerAdUnitId.asBuildConfigString(),
            )
            manifestPlaceholders["admobAppId"] = alarmTalkProdAdmobAppId
            buildConfigField("String", "KAKAO_NATIVE_APP_KEY", KAKAO_PROD_NATIVE_APP_KEY.asBuildConfigString())
            manifestPlaceholders["kakaoScheme"] = "kakao$KAKAO_PROD_NATIVE_APP_KEY"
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
//   정한다. 플러그인 판(5.12.2)을 고른 이유는 루트 build.gradle.kts 에 있다.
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

tasks.named("preBuild").configure {
    dependsOn(generateAlarmTone)
    dependsOn(copyLegalDocs)
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.06.01")

    implementation(composeBom)

    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.core:core-ktx:1.18.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.10.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.10.0")
    // 앱 프로세스 포그라운드 복귀 감지(ProcessLifecycleOwner) — 복귀 시 계정 확인 워커를 건다.
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // FCM(플랜·목소리·계정 신호) — 앱이 백그라운드/종료여도 data push 를 받는다. BoM 으로 버전 통일.
    implementation(platform("com.google.firebase:firebase-bom:33.16.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("androidx.navigation:navigation-compose:2.9.8")
    implementation("androidx.room:room-ktx:2.8.5")
    implementation("androidx.room:room-runtime:2.8.5")
    implementation("androidx.security:security-crypto:1.1.0")
    // ⚠ **2.10 아래로 내리지 말 것**(2026-10-11, ALARMTALK-ANDROID-Y). 기본 목소리 받기 워커가
    // `dataSync` 포그라운드 서비스를 올리는데(`sync/StockClipPrefetchWorker.kt`), Android 15 부터
    // 시스템은 그 서비스를 `Service.onTimeout` 으로 끝내라고 할 수 있다. 2.9.x 의
    // `SystemForegroundService` 는 그 콜백이 없어 서비스가 그대로 떠 있고, 시스템이 10초 뒤
    // **앱을 죽인다**(1.2.10 이 2.9.1 이었다). 2.10 부터 WorkManager 가 그 작업과 서비스를 스스로
    // 멈추고 작업은 다시 예약된다. 회귀 `sync/WorkManagerForegroundTimeoutContractTest`.
    // 2.11·2.12 는 Kotlin 2.1.20 · 코루틴 1.9.0 · Room 2.7.0 을 요구한다(각 POM) — 이 앱은 Kotlin
    // 2.0.21 · 코루틴 1.7.3 · Room 2.6.1 이라 함께 올라가는 일이 된다. 따로 올리고 여기서는 2.10.x 에
    // 둔다(2.10.5 는 지금 풀리는 버전 그대로다 — `:app:dependencies` 전후 비교로 확인).
    // 매니페스트의 `SystemForegroundService` 타입 합치기(`dataSync`)는 그대로 필요하다 — 2.10.5 의
    // 라이브러리 매니페스트에도 타입이 없다.
    implementation("androidx.work:work-runtime-ktx:2.12.0")
    implementation("com.android.billingclient:billing-ktx:8.3.0")
    // Google Play In-App Updates(신 Play SDK). Play 설치본에서만 실제 트리거되고
    // debug/사이드로드에선 no-op(콜백에서 예외 방어). 구 com.google.android.play:core 미사용.
    implementation("com.google.android.play:app-update:2.1.0")
    implementation("com.google.android.gms:play-services-auth:21.6.0")
    // 카카오 로그인(카카오톡 앱 → 없으면 카카오계정). 저장소는 settings.gradle.kts 의 카카오 저장소.
    implementation("com.kakao.sdk:v2-user:2.26.0")
    // ⚠ 앱 코드는 위치 API 를 쓰지 않지만 지우지 말 것 — billing 8.0.0 이 이걸 19.0.0 으로
    // 끌어온다. 이 줄이 그 전이 의존을 21.3.0 으로 올려 두고 있어, 지우면 APK 에서 빠지는 게
    // 아니라 19.0.0 으로 내려간다(2026-09-29 `:app:dependencies` 전후 비교로 확인).
    implementation("com.google.android.gms:play-services-location:21.4.0")
    // 보상형 광고 — 무료 사용자의 직접 입력 한 번(`docs/spec/ad-rewards.md`).
    // ⚠ 24.9.0 부터는 Kotlin 2.3 메타데이터로 빌드돼 이 프로젝트의 Kotlin 2.0.21 컴파일러가 못 읽는다(2026-10-19 확인).
    //   올리려면 Kotlin 플러그인부터 올린다.
    implementation("com.google.android.gms:play-services-ads:24.9.0")
    // 광고 동의(UMP) — 광고 SDK 가 이미 끌어오는 판(3.2.0)을 직접 쓰므로 명시한다(`ads/RewardedAds.kt`).
    implementation("com.google.android.ump:user-messaging-platform:3.2.0")
    implementation("io.sentry:sentry-android-core:8.69.0")
    implementation("com.squareup.okhttp3:logging-interceptor:4.12.0")
    implementation("com.squareup.retrofit2:converter-gson:2.12.0")
    implementation("com.squareup.retrofit2:retrofit:2.12.0")

    ksp("androidx.room:room-compiler:2.8.5")

    debugImplementation("androidx.compose.ui:ui-tooling")

    testImplementation("junit:junit:4.13.2")
    // runTest 의 가상 시계 — 저장이 날씨 응답을 기다리는 상한(WeatherResolveTimeoutTest)을 8초
    // 실제로 기다리지 않고 검증한다. 버전은 앱이 실제로 쓰는 coroutines-core(1.9.0 — lifecycle 2.11 등이
    // 끌어오는 값, `:app:dependencies` 로 확인)와 맞춘다. core 와 test 가 어긋나면 내부 API 가 갈려 테스트 러너가 깨진다.
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    // Context/리소스가 필요한 라벨 함수의 단위 테스트용(앱 기본 로케일 = 한국어 리소스 로드).
    testImplementation("org.robolectric:robolectric:4.15.1")
    testImplementation("androidx.test:core-ktx:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
}
