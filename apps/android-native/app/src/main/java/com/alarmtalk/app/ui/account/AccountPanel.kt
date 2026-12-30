package com.alarmtalk.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

@Composable
internal fun GoogleSignInButton(
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    label: String = stringResource(R.string.common_google_continue),
    busy: Boolean = false,
) {
    // 카카오 버튼과 같은 모서리 12(`WakerTileShape`) — 둘은 고르기 화면(`AuthMethodsScreen`)에 한 묶음으로 붙는다. 카카오 가이드가
    // 카카오 버튼의 모서리를 12 로 정해 두어 그쪽에 맞춘다(iOS 는 Apple 버튼이 같은 값이다).
    // G 는 글자 **바로 앞**, 둘을 한 덩어리로 가운데 둔다 — 고르기 화면의 세 버튼이 같은 짜임이다([AuthMethodButton]). 구글
    // 가이드의 로고 뒤 여백은 10(Android·Web)이고, Sign in with Google 버튼도 로고 가운데 정렬(`logo_alignment=center`)을 둔다.
    AuthMethodButton(
        enabled = enabled,
        onClick = onClick,
        label = label,
        containerColor = Color.White,
        contentColor = Color(0xFF1F1F1F),
        border = BorderStroke(1.dp, Color(0xFFD7D9DE)),
        modifier = modifier,
        busy = busy,
    ) { iconModifier, contentAlpha ->
        // 여러 색 로고라 칠하지 않고 투명도만 낮춘다.
        Image(
            painter = painterResource(R.drawable.ic_google_g),
            contentDescription = null,
            modifier = iconModifier,
            alpha = contentAlpha,
        )
    }
}
