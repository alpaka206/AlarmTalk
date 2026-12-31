package com.alarmtalk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

// ─────────────────────────────────────────────────────────────────────────────
// 시작·동의·업데이트 화면 공통 비주얼 — 밤바다 톤의 고정 다크 배경이라 색은 테마 대신 고정이다(CLAUDE.md 「색」의
// 문서화된 예외 — 로그인/동의 브랜드 비주얼). 로그인·가입·비밀번호 찾기·랜딩 화면은 2026-12-30 에 없앴고(로그인 없음 —
// `docs/spec/session-and-auth.md`), 남은 화면이 함께 쓰던 조각만 여기 모았다.
// ─────────────────────────────────────────────────────────────────────────────

internal val AuthLine = Color(0x3DFFFFFF)
internal val AuthLineSoft = Color(0x29FFFFFF)
internal val AuthTextMuted = Color(0x99FFFFFF)

// 이 화면은 고정 다크 비주얼(문서화된 예외)이라 테마 error 대신 밝은 고정색을 쓴다 — 라이트 테마 기기에서도 남색 배경
// 위에서 안내가 보이도록.
internal val AuthErrorText = Color(0xFFFFB4AB)

/**
 * 인증 화면군 주 버튼([GradientCta])의 글자색 — 하늘색 바탕([BrandAccentOnScene]) 위의 남색. 대비 11.6:1.
 * 동의 화면 체크 칸의 체크 표시와 같은 색이다. iOS `AuthSceneColors.onAccent`.
 */
internal val TextOnBrandAccent = Color(0xFF0A1428)

/**
 * 인증 화면군의 입력 칸·버튼 높이 하나 — 주 버튼([GradientCta])이 이 값이다(로그인 화면의 칸·카카오·구글 버튼은 2026-12-30 에 없앴다).
 * 2026-11-22 오너("버튼 높이 안드로이드·아이폰 다른 것도 적절한 크기로 통일")로 52 로 맞췄다. 그전에는 안드로이드가 전부 56,
 * iOS 는 한 화면에 46·52·56 이 섞여 있었다. 실제 서비스를 재 보니 44~54 였고(무신사 칸 34·버튼 44, 오늘의집 칸 50·버튼 48,
 * 컬리 54, 쿠팡 칸 48·버튼 44), 애플 기본 44pt·머티리얼 누르는 영역 48dp 보다 넉넉하다. iOS `AuthControlHeight` 와 같은 값이다.
 */
internal val AuthControlHeight = 52.dp
// 밤하늘 위 유리 면 — '업데이트가 필요해요' 화면(`UpdateRequiredScreen`)이 쓴다. iOS `AuthSceneColors.glassFill`·`glassBorder`.
internal val GlassFill = Color(0x21FFFFFF)
internal val GlassBorder = Color(0x2EFFFFFF)
internal val TextOnScene = Color(0xFFF8FAFF)
internal val TextOnSceneDim = Color(0xC8E8EEFA)

/** 랜딩 강조(키워드·재생 표시)용 브랜드 포인트 — 다크 테마 brand primary 와 동일.
 *  배경이 항상 어두운 고정 그림이라 colorScheme 분기 없이 고정값 사용(라이트 테마
 *  primary #175FB0 은 어두운 바다 위에서 대비가 안 나온다). */
internal val BrandAccentOnScene = Color(0xFFA6D2FF)

/** 시작·동의 화면 공통 배경 — 은은한 네이비 그라데이션 + 상단 브랜드 글로우. */
@Composable
internal fun AuthBackdrop(content: @Composable BoxScope.() -> Unit) {
    SceneSystemBars(top = NavySceneTop, bottom = NavySceneBottom)
    Box(
        Modifier
            .fillMaxSize()
            // ⚠ **입력창 밖을 누르면 입력이 끝난다**(2026-08-27 지시).
            // 시작·동의·업데이트 화면이 모두 이 배경을 쓴다.
            // Final 패스에서 아무도 소비하지 않은 탭만 받는다(`clearFocusOnOutsideTap`).
            .clearFocusOnOutsideTap()
            .background(HomeGradientDark),
    ) {
        // 상단에 브랜드 빛이 아주 옅게 스며드는 글로우 — 밋밋함만 걷어낸다.
        Box(
            Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .fillMaxHeight(0.5f)
                .background(
                    Brush.radialGradient(
                        0f to BrandAccentOnScene.copy(alpha = 0.13f),
                        1f to Color.Transparent,
                    ),
                ),
        )
        content()
    }
}

/**
 * 블루 그라데이션 CTA(랜딩 브랜드 비주얼 예외). 시작·동의·업데이트 화면 공용.
 *
 * [busy] 면 잠기고(두 번 눌러도 아무 일 없다) 라벨 자리에 스피너 + [busyText] 가 선다([BusyButtonLabel]). 진행 중에는 흐리게
 * 하지 않는다 — 꺼진 버튼이 아니라 일하는 버튼이라, 스피너와 진행 문구가 또렷해야 눌린 줄 안다.
 */
@Composable
internal fun GradientCta(
    text: String,
    onClick: () -> Unit,
    enabled: Boolean = true,
    busy: Boolean = false,
    busyText: String = text,
) {
    Surface(
        onClick = onClick,
        enabled = enabled && !busy,
        modifier = Modifier
            .fillMaxWidth()
            // ⚠ 0.45 는 흰 글자까지 함께 흐려져 대비 3.4:1 이었다 — 0.6 으로 올린다
            // (2026-08-17). iOS `GradientCta` 도 같은 값이다.
            .alpha(if (enabled || busy) 1f else 0.6f),
        shape = WakerButtonShape,
        color = Color.Transparent,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                // ⚠ **`fillMaxSize()` 를 쓰지 말 것 — 버튼이 화면을 통째로 덮는다.**
                //
                // 높이 상한을 없앤 것(`height(56.dp)` → `heightIn(min = …)`)은 큰 글꼴에서
                // 라벨이 잘리지 않게 하려던 것이라 의도는 맞다. 문제는 **안쪽이 부모가 주는
                // 최대 높이까지 늘어난다**는 것이다: Column 은 weight 없는 자식을 **먼저**
                // 들어온 최대 제약으로 재므로, 여기서 `fillMaxSize()` 를 하면 CTA 가 화면
                // 전체를 가져가고 `weight(1f)` 로 잡아 둔 히어로 영역에 **0 이 남는다.**
                // 실제로 랜딩이 파란 버튼 하나만 남고 제목·문구·미리듣기 카드가 전부
                // 사라졌다(2026-08-10 S23 Ultra 실기기 재현, 뷰 트리에 텍스트 노드가
                // '시작하기' 하나뿐이었다).
                //
                // 그래서 **최소 높이는 여기서만** 정하고 세로는 내용에 맞춘다 — 한 줄이면
                // [AuthControlHeight](52), 글꼴이 커져 두 줄이 되면 그만큼만 자란다.
                .heightIn(min = AuthControlHeight)
                // ⚠ **하늘색 바탕에 남색 글씨다**(2026-11-16 오너, 캔버스 '고르기 · 업데이트 버튼' B안). 예전의 파랑→하늘
                // 그라데이션에 흰 글씨는 글자가 놓인 가운데 대비가 3:1 정도였다(오른쪽 끝 2.3:1). 이름은 옛 그대로 둔다.
                .background(BrandAccentOnScene),
            contentAlignment = Alignment.Center,
        ) {
            BusyButtonLabel(
                text = text,
                busy = busy,
                busyText = busyText,
                // 자랐을 때 글자가 위아래에 닿지 않도록.
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp),
                style = MaterialTheme.typography.titleMedium,
                color = TextOnBrandAccent,
                fontWeight = FontWeight.Bold,
                // 큰 글꼴에서는 두 줄로 자란다(위 `heightIn` 주석) — 한 줄로 자르지 않는다.
                maxLines = Int.MAX_VALUE,
            )
        }
    }
}

/**
 * **시작 화면** — 세션이 없을 때(처음 실행·데이터 삭제 직후) 설치 식별자로 세션을 받는 동안 그린다
 * (`ui/main/InstallSession.kt` 의 `ensureInstallSession`). 받는 중이면 스피너, 받지 못했으면(오프라인·서버 오류) 이유와
 * '다시 시도' — 막다른 화면이 되지 않게. 받으면 약관 동의(서버가 `collect` 를 주면) → 홈이다.
 *
 * 로딩 모양은 동의 확인 로딩([ConsentCheckLoadingScreen])과 같다 — 시작 → 동의로 넘어갈 때 화면이 바뀌어 보이지 않게.
 */
@Composable
internal fun InstallSessionStartScreen(
    contentPadding: PaddingValues,
    failed: Boolean,
    errorText: String?,
    busy: Boolean,
    onRetry: () -> Unit,
) {
    AuthBackdrop {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(contentPadding)
                .padding(horizontal = 24.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (!failed) {
                CircularProgressIndicator(color = BrandAccentOnScene)
            } else {
                Column(
                    modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                ) {
                    Text(
                        text = errorText ?: stringResource(R.string.install_session_failed),
                        color = TextOnScene,
                        style = MaterialTheme.typography.bodyLarge,
                        textAlign = TextAlign.Center,
                    )
                    GradientCta(
                        text = stringResource(R.string.install_session_retry),
                        onClick = onRetry,
                        busy = busy,
                        busyText = stringResource(R.string.busy_retrying),
                    )
                }
            }
        }
    }
}
