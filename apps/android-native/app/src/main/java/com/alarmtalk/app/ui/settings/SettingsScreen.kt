package com.alarmtalk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.rememberCoroutineScope
import com.alarmtalk.app.data.DynamicPromptPreferenceStore
import com.alarmtalk.app.data.HolidayCountryPreferenceStore
import com.alarmtalk.app.data.WeatherRegionHolidaySync
import com.alarmtalk.app.data.toDynamicPromptSettings
import com.alarmtalk.app.network.AuthSession
import com.alarmtalk.app.network.DynamicPromptSettings
import kotlinx.coroutines.launch

@Composable
internal fun SettingsScreen(
    contentPadding: PaddingValues,
    authSession: AuthSession?,
    onBack: () -> Unit,
    onUpdateDynamicPromptSettings: (DynamicPromptSettings) -> Unit,
    onOpenConsentHistory: () -> Unit,
    onOpenOssLicenses: () -> Unit,
    onLogout: () -> Unit,
    /** 회원 탈퇴 — 확인 모달은 앱 레벨에서 뜬다(`MainViewModel.requestDeleteAccount`). */
    onDeleteAccount: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val promptPreferenceStore = remember(context) { DynamicPromptPreferenceStore(context) }
    // 계정별 값이다 — 계정이 바뀌면 다시 읽는다(앞 사람의 사주를 물려받지 않게).
    val promptOwnerUserId = authSession?.user?.id
    var promptPreferences by remember(context, promptOwnerUserId) {
        mutableStateOf(promptPreferenceStore.read(promptOwnerUserId))
    }
    // 계정 설정을 새로 받으면(다른 기기에서 지역을 바꿨다 등) 화면에도 반영한다 — iOS 설정의
    // `.onChange(of: promptObservation)`(응답 순번 `accountAnswerRevision` 이 축)와 같은 자리다. 받아 적는 규칙은 저장소 한 곳
    // (`adoptAccountSettings`, 멱등)이고, 이 기기에 안 올라간 변경이 있으면 덮지 않는다.
    // 다시 올리는 일은 뷰모델(`onAccountPromptSettingsReceived`)이 한다 — 여기서는 읽기만 맞춘다.
    // ⚠ **축은 값이 아니라 응답이다**(`AccountSettingsReceipt`, Codex #837 11차) — 앱 루트의 받아 적기와 같은 축.
    //   값만 보면 같은 내용의 응답이 기기 값을 바꿔도(밀린 표시가 풀려 서버 값을 받아들였다 등) 화면은 옛 스냅샷에 남는다.
    val accountSettingsReceipt = com.alarmtalk.app.data.accountSettingsReceipt(authSession)
    LaunchedEffect(promptOwnerUserId, accountSettingsReceipt) {
        val receipt = accountSettingsReceipt ?: return@LaunchedEffect
        if (promptOwnerUserId != receipt.userId) return@LaunchedEffect
        promptPreferenceStore.adoptAccountSettings(receipt.userId, receipt.settings)
        promptPreferences = promptPreferenceStore.read(receipt.userId)
    }
    // 공휴일 국가는 **지역의 나라**다 — 고르는 행은 없고, 지역을 저장할 때 맞춘다
    // (docs/spec/alarm-lifecycle.md 「공휴일 국가는 지역의 나라다」).
    val holidayCountryStore = remember(context) { HolidayCountryPreferenceStore(context) }
    var showWeatherLocationDialog by remember { mutableStateOf(false) }
    var showFortuneInfoDialog by remember { mutableStateOf(false) }
    var showLogoutConfirm by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            // 탭과 같은 그라데이션 배경 — 진입 시 배경 톤이 튀지 않게.
            .background(homeGradientBrush())
            .padding(contentPadding),
    ) {
        // ⚠ **상단바는 목록 밖에 고정한다.** 목록 안에 두면 스크롤과 함께 사라져,
        // 내려간 상태에서 뒤로가기에 닿으려면 맨 위로 되돌아와야 한다(iOS 는 네비게이션
        // 바라 항상 남는다). 배경은 깔지 않는다 — 그라데이션이 그대로 비쳐야 한다.
        WakerTopBar(
            title = stringResource(R.string.hs_settings_title),
            onBack = onBack,
            modifier = Modifier.padding(top = 12.dp),
        )
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        // 좌우 20dp·카드 간 16dp — 전 화면 공통 규격.
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // ⚠ **'화면' 카드('공휴일 달력' 행)는 없앴다**(2026-09-30). 그 행 하나뿐이던 카드다 —
        // 공휴일 국가는 아래 '지역' 의 나라를 따른다(옛 `HolidayCountryPickerDialog`).
        // 테마·앱 언어는 전체 탭에서 관리한다(토스 패턴). 여기엔 알람 동작에 걸리는 설정만 남긴다.
        item {
            SettingsCard(title = stringResource(R.string.hs_settings_section_random_phrase)) {
                // '날씨 지역' 이 아니라 **'지역'** 이다 — 날씨 문구와 공휴일 국가가 함께 쓴다.
                SettingsRow(
                    label = stringResource(R.string.hs_settings_weather_region),
                    value = weatherLocationSettingsLabel(
                        context,
                        promptPreferences.weatherCountry,
                        promptPreferences.weatherCity,
                    ),
                    onClick = { showWeatherLocationDialog = true },
                    supportingText = if (
                        weatherRegionDisplay(
                            context,
                            promptPreferences.weatherCountry,
                            promptPreferences.weatherCity,
                        ).needsRepick
                    ) {
                        stringResource(R.string.region_picker_legacy_hint)
                    } else {
                        null
                    },
                )
                HorizontalDivider()
                SettingsRow(
                    label = stringResource(R.string.hs_settings_fortune_info),
                    value = fortuneInfoSettingsLabel(
                        context,
                        promptPreferences.fortuneGender,
                        promptPreferences.fortuneBirthDate,
                    ),
                    onClick = { showFortuneInfoDialog = true },
                )
            }
        }

        if (authSession != null) {
            item {
                SettingsCard(title = stringResource(R.string.hs_settings_section_account)) {
                    // ⚠ **행을 빨갛게 칠하지 말 것**(2026-08-17 지시 "굳이 밖에서부터
                    // 강조를 해야 해?"). 이 행은 **문**이다 — 눌러도 아직 아무 일도
                    // 일어나지 않고 확인 모달이 뜬다. 결정하는 자리(모달의 [로그아웃])만
                    // 빨강이면 그 색이 "여기서 되돌릴 수 없다" 는 뜻으로 남는다.
                    // 목록의 행마다 빨강을 뿌리면 색이 아무 말도 하지 않게 된다.
                    SettingsRow(
                        label = stringResource(R.string.hs_settings_logout),
                        value = null,
                        onClick = { showLogoutConfirm = true },
                    )
                    HorizontalDivider(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        color = MaterialTheme.colorScheme.outlineVariant,
                    )
                    // 회원 탈퇴는 로그아웃과 한 카드에 둔다(2026-12-06 오너 — 더보기 탭 바깥에 두지 않는다). 이 행도 문이다 —
                    // 빨갛게 칠하지 않는다. 확인 모달의 [탈퇴하기] 만 빨강이다.
                    SettingsRow(
                        label = stringResource(R.string.hs_settings_delete_account),
                        value = null,
                        onClick = onDeleteAccount,
                    )
                }
            }
        }

        // 법적 정보 — 더보기 탭에서 이곳(설정 하단)으로 이동. 처리방침/약관 접근과 오픈소스
        // 고지는 스토어·법적 요구라 앱 안에 유지해야 한다(완전 삭제 불가).
        item {
            SettingsCard(title = stringResource(R.string.menu_section_legal)) {
                SettingsRow(
                    label = stringResource(R.string.consent_screen_title),
                    value = null,
                    onClick = onOpenConsentHistory,
                )
                HorizontalDivider(
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    color = MaterialTheme.colorScheme.outlineVariant,
                )
                SettingsRow(
                    label = stringResource(R.string.menu_open_source_licenses),
                    value = null,
                    onClick = onOpenOssLicenses,
                )
            }
        }
    }
    }

    if (showLogoutConfirm) {
        IosAlertDialog(
            title = stringResource(R.string.settings_logout_confirm_title),
            message = null,
            onDismiss = { showLogoutConfirm = false },
            actions = listOf(
                IosAlertAction(
                    label = stringResource(R.string.social_cancel_button),
                    onClick = { showLogoutConfirm = false },
                ),
                IosAlertAction(
                    label = stringResource(R.string.hs_settings_logout),
                    emphasized = true,
                    // ⚠ **빨강은 여기뿐이다**(2026-08-17). 되돌리기 어려운 행동을 실제로
                    // 실행하는 자리라서다 — 목록의 행은 기본색으로 둔다(위 주석).
                    // iOS 도 알럿 액션만 `role: .destructive` 다.
                    destructive = true,
                    onClick = {
                        showLogoutConfirm = false
                        onLogout()
                    },
                ),
            ),
        )
    }

    if (showWeatherLocationDialog) {
        // 편집기 문구 pane 과 같은 지역 고르기를 공유한다(나라 → 지역, 직접 입력 없음).
        WeatherLocationDialog(
            country = promptPreferences.weatherCountry,
            city = promptPreferences.weatherCity,
            onDismissWithoutSave = { showWeatherLocationDialog = false },
            onConfirm = { region ->
                // 계정에는 옛 앱이 읽는 글자를 적고, 서버로는 키도 함께 간다(`toDynamicPromptSettings`).
                promptPreferenceStore.saveWeatherLocation(promptOwnerUserId, region.legacyCountry, region.legacyCity)
                promptPreferences = promptPreferenceStore.read(promptOwnerUserId)
                onUpdateDynamicPromptSettings(promptPreferences.toDynamicPromptSettings())
                scope.launch { WeatherRegionHolidaySync.onRegionSaved(holidayCountryStore, region) }
                showWeatherLocationDialog = false
            },
        )
    }

    if (showFortuneInfoDialog) {
        FortuneInfoDialog(
            gender = promptPreferences.fortuneGender,
            birthDate = promptPreferences.fortuneBirthDate,
            birthTime = promptPreferences.fortuneBirthTime,
            onDismissWithoutSave = { showFortuneInfoDialog = false },
            onConfirm = { gender, birthDate, birthTime ->
                promptPreferenceStore.saveFortuneInfo(promptOwnerUserId, gender, birthDate, birthTime)
                promptPreferences = promptPreferenceStore.read(promptOwnerUserId)
                onUpdateDynamicPromptSettings(promptPreferences.toDynamicPromptSettings())
                showFortuneInfoDialog = false
            },
        )
    }
}
