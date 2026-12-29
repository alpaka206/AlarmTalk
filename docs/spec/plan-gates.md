# 로그인·이용권 게이트

> **단일 출처.** 구현이 이것과 다르면 구현이 틀린 것이다. → [README](README.md)

## 1. 상태는 **셋**이다 — 둘로 가르지 말 것

2026-08-07 사용자 문의: **"로그인도 했고 쿠폰도 등록했는데 '로그인이 필요하다' 모달이
뜬다."** 원인은 상태가 셋인데 분기가 둘이었던 것이다. 양쪽 앱 모두 같은 결함이 있었다.

| 상태 | 무엇이 문제인가 | 제목 | 확인 버튼이 가는 곳 |
| --- | --- | --- | --- |
| **비로그인** | 세션이 없다 | "로그인이 필요해요" | 이용권 화면(구매할 때 로그인) |
| **로그인 + 무료** | 이용권이 없다 | "유료 이용권이 필요해요" | 결제(이용권 화면) |
| **로그인 + 유료** | 플랜 문제가 **아니다** | "기본 목소리로는 직접 입력을 쓸 수 없어요" | **목소리 등록** |

나머지 액션은 세 상태 모두 '닫기' 하나이고, 버튼 순서는 두 앱 모두 [닫기][확인] 이다(§2). ⚠ **게이트에는 코드 입력이
없다 — 어느 상태에도**(2026-10-14, 아래 「선물 코드 — 폐지」). 예전에는 '로그인 + 무료' 에만 '선물·초대 코드가 있어요' 가
붙었다.

2026-10-16 오너 결정: 편집기의 비로그인·무료 상태는 두 앱 모두 [닫기][이용권 보기], 유료 상태는
[닫기][등록하기]다. 이용권 화면은 비로그인도 볼 수 있고 구매를 시작할 때 로그인한다.

2026-10-19: 새로 만들 자리가 없는 무료 저장(429)이 연 **'로그인 + 무료'** 게이트에는 광고를 쓸 수 있을 때 **'광고 보고 한 번
쓰기'** 가 더해져 버튼이 셋(세로)이 된다 — 2026-10-26 부터 두 앱 모두, 규칙은 [`ad-rewards.md`](ad-rewards.md) §1-1·§4. 광고는
결제도 코드도 아니라 아래 「선물 코드 — 폐지」 규칙과 부딪치지 않는다. 광고를 쓸 수 없으면 예전 두 버튼 그대로다.

목소리 등록의 이용권 게이트는 **입구가 아니라 확정 화면의 `저장하기`** 에 있다(2026-12-06 — 결제 전 무료 미리듣기,
`voice-and-message.md` §4-1). 무료도 녹음해서 만든 목소리를 한 문장 들어 보고, 저장을 누를 때 [닫기][이용권 보기] 알럿을
본다(안드로이드 `VoiceProfileManagementPanel` 의 `voiceSaveGateOpen`, iOS `VoicePreviewConfirmView` 의 `saveGateOpen`).
저장하지 않은 초안은 1시간 뒤 서버가 지운다. 2026-12-06 전에는 '내 목소리 만들기' 입구가 게이트였다.

### 왜 2분기가 틀렸나

```
freeVoiceTier = 로그인함 && !유료
```

이 값의 **부정**에는 비로그인뿐 아니라 **로그인한 유료 사용자**가 함께 들어간다.
그래서 `else` 를 '비로그인' 으로 읽으면 유료 사용자가 로그인을 요구받는다.

판정은 **세 갈래 열거형**으로 한다 — 불리언 하나로 세 상태를 표현할 수 없다.

'로그인 + 유료' 는 스토어 구독(1개월 무료 체험 포함)뿐이다. 2026-10-31 까지는 기간 한정 개인 플랜이 원시 무료 계정도
'로그인 + 유료' 로 읽히게 했고, 관리자 기간 지급도 있었다 — 2026-11-23 에 둘 다 지웠다
([`billing-lifecycle.md`](billing-lifecycle.md) 「목소리 기능의 유료 판정」). 앱은 서버의 `plan` 을 **그대로 소비**한다.

### 유료가 닿던 길은 **막혔다** — 갈래는 방어값으로 남긴다

⚠ **2026-09-02 정정.** 그전에는 여기에 「유료가 게이트에 닿는 길은 실재한다 — 기본
목소리를 고르면 유료여도 문구가 '날씨+약' 으로 제한되고, 그 화면의 잠긴 '직접 입력' 을
누르면 게이트가 열린다」고 적혀 있었다. **그 화면이 사라졌다.** 문구 목록을 하나로
합치면서(`voice-and-message.md` §2) 잠긴 '직접 입력' 은 **무료에게만** 뜬다
(`manualLocked = freeVoiceTier`).

지금 편집기에서 게이트를 여는 입력은 둘뿐이고 등급이 정해져 있다:

| 입력 | 조건 | 갈래 |
| --- | --- | --- |
| 목소리를 켜거나 잠긴 목소리를 누름 | `authSession == null` | `LOGIN_REQUIRED` |

⚠ **잠긴 목소리는 목록에 보이지 않는다**(2026-11-09 오너: "잠금 표시도 할 필요 없이 노출할 필요 자체가 없어"). 무료는 편집기의 목소리
목록에 **기본 목소리만** 보인다 — 등록해 둔 내 목소리(이용권이 끝난 뒤 남은 것)를 자물쇠와 함께 늘어놓고 누르면 이용권 알럿을 띄우던
iOS 를 안드로이드(`editorVisibleVoiceProfiles`)에 맞췄다(`AlarmEditorSheet.voiceProfileOptions`). 그래서 위 표의 '잠긴 목소리를 누름' 은
더는 생기지 않는다(세션이 없으면 편집기에 들어올 수 없다).
| 잠긴 '직접 입력' | `freeVoiceTier` | `PLAN_REQUIRED` |

그래서 `SYSTEM_VOICE_LIMIT` 은 **지금 도달 불가능**하다.

**그래도 지우지 않는다.** `when` 의 `else` 는 무엇이든 되어야 하는데, '로그인했고 유료인데
게이트가 열렸다' 는 상태에 **이용권을 팔면 안 된다** — 그게 애초에 세 갈래로 가른 이유다
(2026-08-07 사용자 문의). 그 상태는 버그이고, 버그일 때 가장 덜 해로운 안내가
'내 목소리를 고르세요' 다. 도달 불가라는 이유로 지우고 `PLAN_REQUIRED` 로 합치면
**이용권을 가진 사람에게 이용권을 파는** 옛 사고가 그대로 돌아온다.

## 2. 버튼은 상태마다 다르다

'이용권 보기'는 비로그인·무료 상태에서 이용권을 살펴보는 길이다. 실제 구매에는 로그인이 필요하다.
유료 상태는 이용권 구매가 해결책이 아니므로 '등록하기'로 목소리 화면을 연다.

⚠ **게이트에 코드 입력 액션을 다시 붙이지 말 것**(2026-10-14 — 아래 「선물 코드 — 폐지」). 예전에는
'로그인 + 무료' 게이트에 '선물·초대 코드가 있어요' 와 그 입력 창이 있었다. 막힌 기능 바로 옆의 코드 칸은
'코드를 넣으면 유료 기능이 열린다' 로 읽히고, 그것이 App Store 심사 지침 3.1.1 반려의 사유다. 게이트의
결제 쪽 액션은 '이용권 보기' 하나이고, 앱 어디에도 코드 칸이 없다(2026-10-20 — 아래 「커플·가족 이용권 — 폐지」).

⚠ **버튼 순서는 두 앱 모두 [닫기][이용권 보기] 다**(2026-10-14) — 닫기가 앞(왼쪽), 강조한 확인이 끝(오른쪽). iOS 는
'닫기' 에 취소 역할(`.cancel`)을 주고, 가로 한 줄 알럿에서 시스템이 그것을 앞에 둔다. 안드로이드는 `PlanGateDialog` 의
`actions` 순서로 같은 자리를 만든다(앱의 다른 두 액션 알럿도 닫기·취소가 앞이다). 예전 [이용권 보기][닫기](2026-08-15
지시)는 코드 액션까지 셋을 세로로 쌓던 때의 순서다 — 세로에서는 iOS 가 취소를 맨 아래로 내린다. 확인 버튼이 다른
게이트(유료 갈래의 '등록하기')도 같은 자리다.

⚠ 게이트를 새로 만들 때 액션 목록을 그대로 복사하지 말 것. 상태를 먼저 정하고,
그 상태에 **실제로 도움이 되는 액션만** 붙인다.

## 3. 유료 판정이 무엇을 보는가

⚠ **판정 규칙의 유일 출처는 [`billing-lifecycle.md`](billing-lifecycle.md) 의
「유료 판정 — 우선순위 다섯 단」이다**(2026-09-01 통합). 이 문서는 그 결과를 **게이트가
어떻게 쓰는가**만 말한다. 아래는 예전에 여기 적혀 있던 규칙이 왜 바뀌었는지의 요약이다:

- 예전: "구독 응답만 본다 / **응답이 없으면 무료로 본다**".
- 지금: 스토어 → `users.plan = free` → 구독 응답(만료) → 남은 plan → **모름**.
  - **응답이 없는 것은 '무료' 가 아니라 '모름' 이다.** 무료로 접으면 로딩 중에 유료
    사용자가 무료 안내를 보고, 되돌릴 수 없는 잠금까지 걸릴 수 있다.
  - 대신 `users.plan` 이 이미 free 라고 말하면 그걸 따른다 — 그건 서버가 준 답이다.
  - 만료 시각은 계속 본다(로컬에 남은 stale `active` 가 통과하지 않도록).
- 소비는 두 규칙뿐이다: **모르면 잠그지 않는다**(표시·울림·저장) /
  **확실히 무료일 때만**(되돌릴 수 없는 잠금·강등).

**코드 등록은 없다**(2026-10-20 — 마지막으로 남았던 초대 코드를 커플·가족 이용권과 함께 지웠다. 그 전
2026-10-14 에 선물 코드, 2026-10-12 에 프로모 코드). 유료 판정의 근거는 스토어 구독뿐이다(기간 한정 개인 플랜·관리자 기간 지급은
2026-11-23 에 지웠다). 옛 앱의 코드 칸이 보내던 `POST /code/register` 는 2026-10-26 강제
업데이트 뒤 라우트째 지웠다(없는 경로 — 404 `NOT_FOUND`, 아래 「커플·가족 이용권 — 폐지」).

## 4. 이용권·목소리 정보는 **언제 다시 받는가** (2026-09-29)

게이트는 받아 둔 값으로 판정한다 — 값이 낡으면 게이트가 틀린다. 그렇다고 화면이 뜰 때마다
다시 받으면 같은 응답을 몇 번씩 기다린다. 다시 받는 때는 넷이다.

- **진입 갱신** — 탭·화면에 들어갈 때. 같은 계정의 **완결된** 갱신이 같은 앱 진입 안에서
  **60초** 안에 있었으면 다시 받지 않는다. 알람·목소리·더보기 탭과 화면(편집기·이용권)이
  모두 같은 창을 본다. 알람 탭은 **이용권만** 다시 받는다(홈의 머리 카드가 쓴다 — 안드로이드 `refreshBilling`,
  iOS `billing.refreshOnEntry`). (2026-10-29 전 iOS 알람 탭은 이 창이 아니라 알람 올리기를 돌았다 — 아래.)
  - ⚠ **목소리 탭의 진입 갱신은 빼지 말 것**(2026-08-24 실기기). 예전에는 목소리 탭이 앱
    시작의 캐시 스냅샷에만 기대, 다른 기기에서 플랜이 바뀌면 유료 사용자가 '추가' 를
    눌렀는데 이용권 안내 모달이 떴다. 창은 그 낡음을 60초 이하로 묶을 뿐 없애지 않는다.
  - ⚠ **키에 토큰을 넣지 말 것.** `/auth/me` 는 부를 때마다 토큰을 굴린다 — 토큰을 키로
    쓰면 이용권 갱신 한 번에 **표가 통째로 무효**가 된다. 키는 **계정 + 로그인 한 번**이다
    (같은 계정으로 로그아웃→재로그인하면 창이 비워져야 한다 — 계정 id 만으로는 못 가르는
    쪽은 세션 세대를 함께 넣는다).
  - **실패했거나 반쪽인 갱신은 창을 열지 않는다** — 다음 진입이 곧바로 다시 받는다. 그래서
    '건너뛰기 표' 를 갱신 **전에** 적지 않는다. 먼저 적으면 실패한 뒤 60초 동안 재시도가 막힌다.
    (2026-10-29 전에는 iOS 알람 탭 동기화가 도는 동안의 중복을 막으려고 먼저 적는 표(`AlarmTabSyncThrottle`)를 썼고,
    회차가 완결되지 않으면 자기가 적은 칸을 지웠다 — 올리지 못한 알람을 다시 올리는 자리였다. 서버 알람 사본을 지워
    알람을 올리지 않으므로 그 표도 지웠다 — [alarm-lifecycle.md](alarm-lifecycle.md) 「서버에는 알람이 없다」.)
  - 창에 적는 진입·시각은 **요청을 보낼 때의 것**이다. 응답이 백그라운드를 건너 다음 진입에
    도착했을 때의 값을 적으면, 떠나 있는 동안 받은 옛 답이 돌아온 진입의 창을 연다.
  - 앱에 다시 들어오면(백그라운드를 거쳐) 창은 닫힌다.
- **쓰기 뒤 갱신** — 해지·구매·복원·목소리 삭제. 창을 무시한다.
- **푸시** — `plan_changed`·목소리 변경. 창을 무시한다.
- **앱 전경 복귀** — `/auth/me`(plan·토큰). 창과 무관하게 진입마다 한 번이다(예전에는 개인 플랜 종료 안내가 이 답을
  기다렸다 — 2026-11-23 에 그 안내를 지웠다).

⚠ **`/auth/me` 를 한 흐름에서 두 번 부르지 말 것.** 이용권 새로고침(`refreshAll`)이 이미
`/auth/me` 로 plan·토큰을 받아 세션에 넣는다 — 그 옆에서 사용자 새로고침을 또 부르면
같은 답을 한 번 더 기다린다. 예외는 이용권 새로고침이 **끝까지 못 갔을 때**다(구독 조회가
실패해 권한 스냅샷을 채우지 못했거나, 그 사이 토큰이 굴러 plan 을 버렸다) — 그때는 사용자
새로고침을 한 번 더 부른다. "확정이 성공했으면 사용자도 이미 읽었다" 에 기대지 말 것 —
확정할 트랜잭션이 없는 회차(만료 뒤 구독 관리·'복원할 구매 없음')가 있다. 반대로 **프로필을
고친 뒤에는** 사용자 새로고침이 맞고(프로필은 그쪽만 싣는다), 이용권 새로고침은 필요 없다.

**이용권 새로고침의 조회는 한꺼번에 보낸다**(2026-09-29 효율 감사 M7). 구독과 `/auth/me` 는 서로의
결과를 입력으로 쓰지 않는다 — 차례로 기다리면 목소리 탭·이용권·`plan_changed` 가 왕복을 한 번 더
기다린다. (2026-10-20 전에는 가족 그룹·공유 코드 조회까지 넷이었다.)
- **보내는 것만 한꺼번이다.** 받은 것을 쓰는 순서(구독 → plan·토큰)와 가드(계정·갱신 세대·결제 전
  조회 수위·권한 스냅샷의 문)는 그대로다. 앞 단계의 가드에서 물러나면 떠 있던 나머지는 취소되고 답은
  쓰지 않는다.
- 결제 전 조회 수위와 계정 요청 표(순번)는 **보내기 전에** 뜬다 — 구독 읽기와 `/auth/me` 가 맨
  처음에 출발하므로, 그 뒤에 성공한 결제 전 조회·뒤에 보낸 계정 요청의 답을 이 회차가 되돌리지 못한다.
- 구독 조회가 실패하면 `/auth/me` 의 답은 **세션의 plan 으로만** 쓴다 — 이미 나간 계정 요청의 결과를 버리지
  않는다(코덱스 #827, iOS `BillingViewModel.refreshAll` → `onFreshPlan`). 권한 스냅샷에는 쓰지 않고(구독 없는 반쪽
  스냅샷 금지) 토큰도 굴리지 않는다 — 무상태 JWT 라 지금 토큰이 그대로 유효하다([`session-and-auth.md`](session-and-auth.md)).

## 신규 1개월 무료 — **스토어 무료 체험** (2026-10-26)

새로 구독하는 사람은 **1개월 무료로 쓰고, 해지하지 않으면 그다음부터 자동으로 결제된다**(오너 결정). 서버가 결제 없이 주는
무료 기간이 아니라 **스토어의 무료 체험**이다 — 결제 수단 등록·자동 결제·해지는 스토어가 맡고, 우리 서버는 그 구독을 다른
구독처럼 받는다(체험 중에도 Play 는 `SUBSCRIPTION_STATE_ACTIVE`, 애플은 첫 구독 오퍼 거래).

| 스토어 | 설정(2026-10-26 적용) | 누가 받나 |
| --- | --- | --- |
| Google Play | `personal_monthly` 기본 요금제 `monthly` 의 오퍼 `free-trial-1m` — 1개월 0원 1회, 그 뒤 기본 요금제 가격 | 이 구독을 산 적 없는 사용자(`thisSubscription`) |
| App Store | `personal_monthly` 첫 구독 오퍼 — 무료 체험 `ONE_MONTH` × 1, 판매 중인 148개 지역 | 그 구독 그룹을 처음 사는 Apple ID(애플이 판정) |

- **자격은 스토어가 판정한다.** 앱은 묻기만 한다 — 안드로이드는 Play 가 자격 있는 오퍼만 돌려주고(`freeTrialPeriodForPlan` —
  첫 페이즈가 0원인 오퍼), iOS 는 `isEligibleForIntroOffer`(`SubscriptionManager.freeTrialPeriods`). 결제는 안드로이드가 첫
  페이즈가 가장 싼 오퍼(= 체험)를 고르고, iOS 는 결제 시트가 자격이 있으면 스스로 체험을 적용한다.
- **체험 조건은 결제 전에 말한다**(스토어 정책 — 체험 기간, 체험 뒤 가격과 주기, 결제 시점, 해지 방법). 넷플릭스·유튜브처럼
  짧고 구체적으로 둔다(2026-11-09 오너 — 고르기 시안 '무료 기간 크게 + 첫 결제일'):
  - **화면 배치는 A안이다**(2026-11-15 오너 — 캔버스 proposal-10 '플러스 한 장 + 아래 고정 버튼'). 위(스크롤)에 플러스 큰
    카드 — 배지('1개월 무료', 쓰는 중이면 '현재 이용권'), 제목 "원하는 목소리로 깨워 줘요", 가격 줄, 체크 목록(원하는 목소리
    1개 등록 · 등록한 목소리로 듣는 날씨·운세 문구 · 직접 입력 월 30회 · **광고 없이 쓰기**) — 와 그 아래 무료 한 줄 카드(쓰는
    중이면 '현재 이용권' 배지). 아래(고정)에 시작 버튼과 그 아래 결제 안내 한 문장, 그 밑에 '이전 구매 복원'·'이용권 해지'
    작은 글자 버튼. '광고 없이 쓰기' 는 사실이다 — 보상형 광고는 무료 계정에게만 제안한다(`ad-rewards.md` §1).
  - 가격 자리: 플러스 카드의 가격 줄 **"1개월 무료, 이후 월 ₩3,900"**(체험이 없으면 "월 ₩3,900"). ⚠ 주기('월')를 빼지 말 것 —
    안드로이드는 Play 의 `formattedPrice` 에 주기가 없어 "이후 ₩3,900" 으로 나가던 것을 2026-11-09 에 고쳤다(`billing_plan_monthly_price`).
  - 버튼: **"1개월 무료로 시작하기"**(체험이 없으면 "결제하기"). 카드 안이 아니라 화면 아래 고정 영역이다.
  - 버튼 바로 아래 한 문장: Google Play 는 **"12월 9일부터 매월 ₩3,900씩 결제되고, 그 전에 Google Play에서 언제든 해지할 수
    있어요."**, App Store 는 **"12월 9일부터 매월 ₩3,900씩 결제돼요. 체험이 끝나기 24시간 전까지 App Store에서 해지하면 결제되지
    않아요."** 앞에 붙였던 "오늘은 결제되지 않아요." 는 같은 날 오너가 뺐다(가격 자리의 "1개월 무료" 가 이미 말한다). ⚠ App Store 는 종료 24시간 전부터 갱신을 청구하므로 "그 전에 언제든" 이라고 쓰지 않는다(같은 화면 각주와 같은 규칙,
    2026-11-09 iOS 출시 검토). 첫 결제일은 **오늘 + 체험 기간**이다(안드로이드 `trialDisclosureText`, iOS
    `SubscriptionManager.trialDisclosure`). 결제 확인 알럿도 같은 문장을 쓴다. 기간을 못 읽으면 문장을 그리지 않는다(날짜를
    지어내지 않는다 — 결제 시트가 보여 준다).
  - 체험 자격이 없거나 산 이용권의 현재 카드(결제 버튼 없음)에는 그리지 않는다. 기간은 스토어가 준 값으로 쓰고 앱에 박지 않는다.
- 체험 중 결제를 시작한 날·갱신일은 스토어가 정한다. 우리가 남은 기간을 더하거나 청구일을 미루지 않는다.
- 스토어 설정을 바꾸는 스크립트는 `.claude/release-tools/play-trial-create.mjs`·`asc-trial-create.mjs`(gitignore), 확인은
  `probe-trials.mjs`. ⚠ Play 오퍼는 `regionsVersion.version=2026/01` 이어야 기본 요금제의 모든 지역을 받는다.

## 스토어 오퍼 코드 — 제휴 혜택은 **스토어가 받는 코드**로 준다 (2026-12-29)

제휴처 전용 혜택은 두 스토어의 공식 코드로 준다. 코드를 넣는 곳도 결제도 스토어라 지침 3.1.1 에 걸리지 않는다. 앱과 서버에는
코드 칸도 코드 표도 두지 않는다(아래 「선물 코드 — 폐지」의 규칙 그대로).

- **첫 제휴(검은망고)**: 코드 `ALARMTALKMANGO`, 플러스 월간 **2개월 무료**(신규만), 각 스토어 2,000회, 2027-06-30 까지.
  - App Store: `personal_monthly` 오퍼 코드 `blackmango-2m-free`(`REPLACE_INTRO_OFFERS` — 기본 체험 1개월을 **대신**한다, 합쳐 3개월이
    아니다). 넣는 곳: App Store 앱의 '코드 사용' 또는 `https://apps.apple.com/redeem?ctx=offercodes&id=6799711245&code=ALARMTALKMANGO`.
  - Play: 프로모션 '검은망고 2개월 무료'(맞춤 코드, 무료 체험 60일 — Play 코드가 기본 체험 길이를 덮는다). 넣는 곳: Play 스토어
    '코드 사용' 또는 `https://play.google.com/redeem?code=ALARMTALKMANGO`.
  - ⚠ Play 맞춤 코드는 **16자 이하**이고 일부 낱말을 받지 않는다 — `ALARMTALKBLACKMANGO`(19자)·`BLACKMANGO`(거절)를 거쳐 두 스토어를
    같은 코드로 맞췄다. App Store 에 먼저 만든 `ALARMTALKBLACKMANGO` 는 꺼 두었다. Play 코드는 **할인율을 못 준다**(무료 기간만) —
    20% 할인 같은 혜택은 두 스토어가 같게 줄 수 없다.
- **서버는 코드로 시작한 구독의 첫 연결을 받는다.** 코드로 시작한 구독은 앱 밖에서 생겨 계정 표식(애플 `appAccountToken`·구글
  `obfuscatedExternalAccountId`)이 없다. 표식 없는 첫 청구는 원래 403 `TRANSACTION_ACCOUNT_UNVERIFIED` 인데(유출 토큰 선점 방지),
  막으면 스토어에서는 체험 중인데 앱은 무료로 남고, 구글은 승인(acknowledge)을 못 해 3일 뒤 취소된다. 그래서 **코드가 붙은 구매만**
  올린 계정에 묶는다 — 애플은 트랜잭션의 `offerType` 3(보낸 것이나 체인의 최신), 구글은 `signupPromotion`. 그 밖의 표식 없는 첫
  청구는 그대로 막는다.
  - 앱은 손대지 않았다 — 두 앱 모두 표식 없는 구매를 이미 서버로 보낸다(iOS `maySyncToBackend` 가 표식 없음을 통과시키고
    `Transaction.updates` 가 올린다, 안드로이드는 켤 때 미승인 구매를 다시 보낸다 — `resendUnconfirmedPurchases`).
  - ⚠ 애플은 **체험이 끝난 뒤의 갱신분만** 올라오면 표식도 오퍼도 없어 여전히 막힌다. 체험 기간 안에 앱을 한 번 열면 리스너가 올린다.
- 스토어 설정 스크립트는 `.claude/release-tools/asc-offercode-*.mjs`(gitignore). Play 프로모션은 API 가 없어 콘솔에서 만든다.

## 이용권 화면 — 카드는 언제나 그리고, 결과는 위쪽 안내로 말한다 (2026-11-22)

두 앱을 맞대 보니 iOS 는 결제·복원 결과를 스크롤 맨 아래 사라지지 않는 각주로 적고, 해지 결과·조회 실패는 아예 말하지
않았으며, 상품을 못 받으면 카드 대신 '다시 시도' 상자와 누를 수 없는 '결제하기' 를 그렸다. 안드로이드를 원본으로 맞췄다
(배치는 위 「신규 1개월 무료」의 A안 그대로다).

- **카드는 언제나 그린다.** 상품(가격·체험)을 받기 전이거나 못 받았어도 플러스·무료 카드를 그리고, 가격은 폴백(백엔드
  `plans.price_krw` 의 3,900원 — 안드로이드 `billing_plan_monthly_price_fallback`, iOS `FallbackPlanPrice`)이다. iOS 의 스켈레톤·
  가져오기 실패 카드(`BillingPlansSkeleton`·`BillingProductsErrorState`)는 지웠다 — 되살리지 않는다. 상품은 앱을 시작할 때와
  **이용권 화면에 들어올 때마다** 다시 받는다(안드로이드는 2026-11-22 전 시작할 때 한 번이라, 그때 실패한 기기는 앱을 다시 켤
  때까지 폴백 가격이었다). 못 받으면 받아 둔 값을 그대로 둔다.
- **시작 버튼은 늘 눌린다** — 잠그는 것은 바쁠 때뿐이다(편집기의 `SaveBlockReason` 과 같은 규약). 누를 때 상품이 없으면 그때
  다시 받고, 그래도 없으면 위쪽 빨간 안내 "{이 스토어} 결제를 시작하지 못했어요. 잠시 후 다시 시도해 주세요." 다(두 앱 같은 문장 — 스토어
  이름만 다르다. iOS 는 2026-11-22 전에 알럿 "이용권 정보를 불러오지 못했어요 / 잠시 후 다시 시도해 주세요." 였다).
- **바쁨은 하나다.** 결제 전 조회·결제·복원·해지가 도는 동안 시작·복원·해지 세 버튼을 함께 잠근다 — 따로 잠그면 결제 전 조회
  사이에 복원·해지가 끼어든다. 버튼에 스피너는 두지 않는다(iOS 는 그전 시작·복원 버튼에 스피너가 있었다).
- **플러스 카드의 상태 줄** — 플러스가 현재 이용권일 때 카드 안의 한 줄이다(두 앱 같은 판정·문장, 날짜는 카드의 `yyyy.MM.dd`).
  산 이용권은 해지 예약 + 다음 플랜이면
  "{날짜} 이후 {플랜} 이용권으로 변경돼요.", 해지 예약이면 "{날짜}까지 사용 후 종료돼요.", 그 밖에는 "{날짜}까지 사용할 수
  있어요." 다(날짜를 모르면 "{플랜} 이용권으로 변경 예정이에요." · "현재 이용권이 종료 예정이에요." · "사용 중인 이용권이에요.").
  iOS 는 2026-11-22 에 구독 응답의 `cancel_at_period_end`·`next_plan` 을 읽기 시작했다 — 그전에는 프로모 줄만 있었다.
- **결과는 화면 위쪽 안내로 말하고 몇 초 뒤 걷는다**(안드로이드 `TopMessageHost`, iOS `AuthToastModifier` — 성공·오류·안내로 색을
  가른다). ⚠ iOS 를 스크롤 맨 아래 각주로 되돌리지 않는다 — 사라지지 않았고, 화면이 길면 보이지도 않았다. 배경 재동기화(전경
  복귀·`plan_changed`)의 실패는 띄우지 않는다 — 사용자가 누른 일의 결과만 말한다.

  | 일 | 문장 |
  | --- | --- |
  | 결제 완료 | 이용권을 적용했어요 |
  | 결제 보류 | 결제가 보류 중이에요. 결제 수단 승인이 끝나면 자동으로 적용돼요. |
  | 결제 실패 | {스토어} 결제에 실패했어요. 잠시 후 다시 시도해 주세요. |
  | 결제 시트를 사용자가 닫음 | **말하지 않는다** |
  | 결제는 됐는데 서버가 확인하지 못함(네트워크·5xx) | 결제는 됐지만 이용권을 아직 확인하지 못했어요. 잠시 후 '이전 구매 복원'을 눌러 주세요. |
  | 서버가 결제를 거절함 | 그 코드의 문장 — 화면 표 → 공용 표 → 기본 문장 차례([error-codes.md](error-codes.md) §4). 다른 계정: 409 `TRANSACTION_OWNED_BY_OTHER_USER` "이 결제는 다른 계정에 이미 연결돼 있어요. 그 계정으로 로그인해 주세요" · 403 `TRANSACTION_ACCOUNT_MISMATCH` "이 결제는 다른 계정으로 구매한 거예요. 그 계정으로 로그인해 주세요." |
  | 복원을 누름 | 구매를 확인하고 있어요… |
  | 복원 — 서버가 이 계정에 붙였다 | 이용권을 적용했어요 |
  | 복원 — 스토어에 활성 구독이 없다 | 복원할 구매가 없어요. 스토어 계정을 확인해 주세요. |
  | 복원 — 스토어·서버에 닿지 못했다 | 이전 구매를 복원하지 못했어요. 잠시 후 다시 시도해 주세요. |
  | 해지 — 종료일에 / 지금 | 이번 이용 기간까지 그대로 쓸 수 있어요. 다음 결제는 없어요 / 이용권을 해지했어요 |
  | 해지 실패 | 해지에 실패했어요(코드가 있으면 그 문장) |
  | 화면에 들어올 때 구독 조회 실패 | 이용권 정보를 불러오지 못했어요 |

  - ⚠ **복원 성공은 서버가 확인한 뒤에만 말한다.** 스토어가 돌려준 구매 개수로 "이전 구매 n건을 복원했어요" 라고 하지 않는다 —
    그 구매가 다른 계정 것이면 서버가 붙이지 않는다(iOS 는 2026-11-22 전 그렇게 말했고, 다른 계정 표식이 박힌 구매는 세지 않아
    "복원할 구매 내역이 없어요" 라고 했다). 이제 iOS 도 이 Apple ID 의 활성 구독을 **다른 계정 표식이 있어도** 서버에 보내 판정을
    맡긴다 — 살아 있는 다른 계정이면 거절, 탈퇴로 없어진 계정이면 이 계정이 이어받는다([billing-lifecycle.md](billing-lifecycle.md)
    「애플 결제 확정」). Apple ID 창을 닫았으면 말하지 않는다.
  - ⚠ **'없음' 과 '못 물었다' 를 가른다.** 안드로이드는 2026-11-22 전 Play 연결·조회 실패를 0건으로 읽어 "복원할 구매가 없어요"
    라고 했다 — Play 가 잠깐 안 붙었을 뿐인데 결제한 사람이 구독이 사라진 줄 안다.
- **다른 스토어가 갱신 중이면 알럿으로 막는다 — 누르는 순간과 결제 직전, 두 번**(두 앱 — 판정은
  [billing-lifecycle.md](billing-lifecycle.md) 「갱신을 쥔 스토어가 있으면 다른 스토어에서 새로 사지 못한다」). 제목 "{다른 스토어}에서
  결제 중이에요", 본문 "지금 이용권은 {다른 스토어}로 자동 갱신되고 있어요. {이 스토어}로 결제하면 두 곳에서 함께 청구돼요.
  {다른 스토어} 구독에서 먼저 해지하거나, 기간이 끝난 뒤에 다시 시도해 주세요." [확인]. 안드로이드는 2026-11-22 전 결제
  직전에만 보고 한 줄로 말했다. 결제 직전 조회가 실패하면 진행하지 않는다 — 두 앱 모두 위쪽 빨간 안내 "이용권 정보를 불러오지
  못했어요" 다(iOS 는 2026-11-22 전에 같은 제목의 알럿이었다). iOS 의 "이용권 정보를 불러오는 중이에요" 알럿은 이미 유료인데 응답이
  아직 없을 때만이다 — 2026-11-22 전에는 결제 직전 조회의 실패도 그 알럿이라, 기다려도 풀리지 않는데 기다리라고 했다.
- **해지 알럿의 날짜는 "M월 d일"** 이다(기기 로케일의 월·일 — 체험 안내와 같은 꼴). 2026-11-22 전에는 안드로이드
  "11/22", iOS "2026.12.09" 였다. 카드 상태 줄의 날짜는 그대로 `yyyy.MM.dd` 다. 스토어가 직접 해지해야 하는 경우(App Store 구독,
  Google Play 해지 호출 실패)의 알럿은 [billing-lifecycle.md](billing-lifecycle.md) 「해지」.
- 스토어 이름에는 조사를 붙여 쓴다 — "App Store에서"·"Google Play에서"·"Google Play로"·"구독에서"(2026-11-22 두 앱 — 그전에는
  "App Store 에서"·"Play 스토어 → 구독에서" 가 섞였다).

## 구현 지도

| 규칙 | Android | iOS | 백엔드 |
| --- | --- | --- | --- |
| 세 상태 열거 | `VoiceGateReason` (`ui/editor/AlarmEditorScreen.kt`) | `PlanAccess` (`Views/Editor/AlarmEditorSheet.swift`) | — |
| 게이트 표시(비로그인·유료 갈래는 두 앱이 §1 의 표와 다르다 — 같은 절의 '지금 구현' 표) | `PlanGateDialog` (`ui/components/PlanGateDialog.kt`) | 내용 `showVoicePlanLockedAlert` (`AlarmEditorSheet.swift`) → 그리기 `VoicePlanGateAlert` | — |
| 유료 판정 — **유일 출처** | `resolvePaidVoiceAccess` (`ui/util/PlatformAndLabelUtils.kt`) | `PaidVoiceGate.resolve` | `hasPersonalVoiceAccess`(`lib/billing-helpers.ts`) |
| 판정 소비 — 표시·게이트 | `MainViewModel.isPaidVoiceEntitledOptimistic` | `PlanTier.bestKnown`(보류면 남은 행으로 등급을 올리지 않는다) | — |
| 판정 소비 — 되돌릴 수 없는 잠금 | `MainViewModel.isDefinitelyFreePlan` · 갈래 `foregroundPlanLockAction`(`ui/billing/ForegroundPlanLock.kt`) | `AlarmTalkApp.applyFreePlanVoiceLockIfNeeded` | — |
| 게이트에 코드 입력 없음(§2 — 결제 쪽 액션은 '이용권 보기' 하나) | `PlanGateDialog` 의 액션 두 개(입력 슬롯 없음) — 회귀 `GiftCodeRemovalTest`. CI 검사 (e) 가 `PlanGateDialog.kt` 전체에서 입력 칸·코드 등록 이름을 막는다 | `VoicePlanGateAlert`(편집기) · `VoiceProfileManagementPanel` 의 `planGateOpen` 알럿(목소리 탭) · 문구 `PaidGateCopy`. CI 검사 (e) 가 앞의 파일 전체와 뒤의 알럿 블록을 막는다 | — |
| 게이트 버튼 순서 [닫기][이용권 보기] — §2 | `PlanGateDialog` 의 `actions` 순서 — 회귀 `GiftCodeRemovalTest` | '닫기' 의 `.cancel` 역할(시스템이 앞에 둔다) — 회귀 테스트 없음, 실기기로 본다 | — |
| 코드 칸 없음 — 앱 어디에도(더보기의 '초대 코드 등록' 도 지웠다, 2026-10-20) · 옛 앱의 등록 라우트도 지웠다(2026-10-26) | 더보기에 코드 등록 행이 없다(`ui/home/HomeComponents.kt`) | 더보기에 코드 등록 행이 없다(`MenuView`) | 라우트 없음 — 없는 경로는 404 `NOT_FOUND`(`index.ts` 의 `app.notFound`) — 회귀 `test/old-app-compat.test.ts` |
| 파는 상품은 개인 월간 구독 하나(코드를 발급하는 1회성·소모성 상품 없음 · 커플·가족 상품 없음) | `PlayBillingProducts.all`(`billing/PlayBillingManager.kt`) | `SubscriptionProduct`(`Services/IAP/SubscriptionProduct.swift`) · `Configuration/StoreKitConfiguration.storekit` | `APPLE_PRODUCT_TO_PLAN_KEY`(`lib/apple-storekit.ts`) · `googlePlanKeyFromProductId`(`lib/play-subscriptions.ts`) — `personal_monthly` 하나, 목록 밖 상품은 400 `UNKNOWN_PRODUCT` |
| 강제 — 무엇이 막는가(CI lint 는 필수 체크, 두 앱의 단위 테스트는 각 빌드 워크플로 — 필수 체크가 아니다) | CI lint `scripts/check-paid-unlock-codes.py` 의 (a) 화면 문구·(b) 코드·(e) 게이트 모양 + 단위 테스트 `GiftCodeRemovalTest`(`android-build.yml`) | 같은 검사의 (a)·(b)·(e) + 단위 테스트 `GiftRemovalTests`(`ios-build.yml`) | 같은 검사의 (b) 코드·라우트 경로·(d) 초대 코드 형식이 남지 않았는지 + `gift-codes-retired.test.ts`·`code.test.ts`(필수 `test` 잡). 스토어 문구 원본은 같은 검사의 (c) |
| 구독 조회 | `subscriptionResponse` | `billing.subscription` | `routes/billing-query.ts` |
| 진입 갱신 — 목소리·이용권(완결된 갱신만 · 60초 · 같은 계정·같은 앱 진입 · 보낼 때 적는다) | `ui/app/AlarmTalkApp.kt` 의 `lastTabRefreshAt`(키는 `tab to sessionEffectKey` — 계정 + 세션 세대라 규칙과 같다. ⚠ 표를 갱신 **전에** 적는다 — 실패 뒤 재시도 규칙은 아직 다르다) | `EntryRefreshFreshness` · `BillingViewModel.refreshOnEntry` · `VoiceStudioViewModel.refreshOnEntry` — 부르는 자리 `MainTabsView.refreshForSelectedTab`(알람 — 이용권만 · 목소리·더보기)·`MainTabsView.refreshAll`·`AlarmEditorSheet`·`BillingPanel` | — |
| 알람 탭 진입 = 이용권만(알람 올리기 없음 — 2026-10-29 iOS 의 알람 탭 동기화 스로틀 `AlarmTabSyncThrottle`·`tabRefreshThrottleKey` 를 지웠다) | 같은 `lastTabRefreshAt` 의 `NativeTab.Alarms` → `refreshBilling`(+ 매니페스트 `loadStockClips(ManifestNeed.RECENT)`) | `MainTabsView.refreshForSelectedTab` 의 `.alarms` → `alarmKit.refreshAuthorizationState` · `billing.refreshOnEntry`(위 행의 창) | — |
| 쓰기·푸시 뒤 이용권 + plan(`/auth/me` 한 번 — 끝까지 못 가면 사용자 새로고침) | — | `BillingViewModel.refreshAllThenUserIfIncomplete` — 부르는 자리 `plan_changed`(`AlarmTalkApp` 의 `onPlanChanged`)·`BillingPanel` 의 구매·복원·구독 관리 시트 닫힘. 해지는 `BillingPanel.startCancel` 이 같은 규칙을 직접 본다(`entitlementSnapshotComplete` — 2026-11-22 전에는 해지 뒤 `/auth/me` 를 언제나 한 번 더 불렀다) | — |
| 이용권 새로고침의 조회는 한꺼번에(쓰는 순서·가드는 그대로 · 수위·계정 표는 보내기 전에) | `MainViewModelBillingActions.refreshBillingData`(구독 하나) | `BillingViewModel.refreshAll`(`async let`); 회귀 `EntryRefreshFreshnessTests`(두 조회가 한꺼번에·표는 보내기 전에·구독 실패에도 계정 답을 이 진입의 결과로) | — |
| 이용권 화면 — 카드는 언제나(폴백 가격) · 화면에 들어올 때 상품 다시 받기 · 시작 버튼은 늘 눌리고 누를 때 상품을 다시 받는다 | `ui/billing/BillingPanels.kt` 의 `SubscriptionPanel`(`planPriceLabel`) · `MainViewModelBillingActions.reloadPlayProducts` ← `AlarmTalkApp` 의 `NativeTab.Billing` 진입 · `billing/PlayBillingManager.kt` 의 `launchPurchase`(캐시에 없으면 조회) | `Views/Settings/BillingPanel.swift` 의 `beginPurchase`(상품이 없으면 `fetchProducts` → 그래도 없으면 `PurchaseBlockReason.loadFailed`) · `Views/Settings/BillingPanelComponents.swift` 의 `PlanPurchaseButton`·`FallbackPlanPrice` | `plans.price_krw`(폴백 숫자의 출처) |
| 바쁨 하나(시작·복원·해지를 함께 잠근다 · 스피너 없음) | `MainViewModel.billingBusy` | `BillingPanel.billingBusy`(`billingTaskInFlight`·`billing.isBusy`·`subscriptions.isPurchasing`) | — |
| 플러스 카드 상태 줄 | `SubscriptionPanel` 의 `currentStatusText`(`billing_status_*`) | `BillingPanel.currentStatusText`·`subscriptionStatusText` ← `BillingSubscription.cancelAtPeriodEnd`·`BillingSubscriptionResponse.nextPlan`; 회귀 `PurchaseBlockReasonTests` | `GET /billing/subscription` 의 `cancel_at_period_end`·`next_plan` |
| 결과는 위쪽 안내(결제·복원·해지·조회 실패 · 사용자가 닫은 결제는 말하지 않음 · 배경 재동기화 실패는 띄우지 않음) | `MainViewModel.message` → `TopMessageHost`(종류 `ui/app/SnackbarSeverity.kt`) | `BillingPanel` 의 `toast` → `.authToast(style:)`(`AuthToastStyle`) ← `PurchaseResult.userMessage`·`RestoreResult.userMessage`·`BillingViewModel.CancelOutcome`·`BillingViewModel.refreshFailureMessage`; 회귀 `SubscriptionManagerTests`·`BillingLocalizationTests` | — |
| 복원 — 서버가 확인해야 성공 · '없음' 과 '못 물었다' 를 가른다 | `PlayBillingManager.restorePurchases`(못 물으면 null) → `restoreResultMessageRes` · 보낸 것은 `confirmGooglePurchase`(`UserRestore`); 회귀 `BillingParityRulesTest` | `SubscriptionManager.restorePurchases`(`RestoreResult` — `.restored`·`.nothingToRestore`·`.cancelled`·`.failure`, 다른 계정 표식도 보낸다 → `syncWithBackend`) → `BillingPanel.restorePurchases` | `POST /billing/google/confirm`·`POST /billing/apple/confirm` |
| 다른 스토어 갱신 — 누를 때·결제 직전 알럿 | `ui/billing/BillingPanels.kt` 의 `otherStoreOwnsRenewal` → `CrossStoreRenewalBlockDialog`(누를 때 `showCrossStoreBlock` · 결제 직전 `crossStoreRenewalBlocked` → `MainViewModel.billingCrossStoreBlockOpen`) | `BillingPanel.presentPurchaseConfirmation`·`confirmAndPurchase` → `purchaseBlock`(`playOwnsRenewal` · 조회 실패 `loadFailed`) | `store_renewal_providers` |
| 해지 알럿의 날짜 "M월 d일" | `ui/billing/BillingPanelHelpers.kt` 의 `formatPassDay`(← `formatMonthDay`); 회귀 `BillingParityRulesTest` | `Views/Settings/BillingPanelComponents.swift` 의 `formatPassDay`(`.dateTime.month(.wide).day()`) | — |
| 스토어 오퍼 코드로 시작한 구독의 첫 연결(표식 없음 + 코드 = 받는다) | 보내기: `PlayBillingManager.resendUnconfirmedPurchases` | 보내기: `SubscriptionManager.maySyncToBackend` · `Transaction.updates` 리스너 | `routes/billing-google.ts`(`signupPromotion`) · `routes/billing-apple.ts`(`APPLE_OFFER_TYPE_OFFER_CODE`); 회귀 `billing-apple-offer-code-claim.test.ts` · `billing-cancel-play.test.ts` |

## 관련 규약 (다른 문서)

- 목소리 라우트가 요구하는 **동의**가 없을 때는 게이트가 아니라 동의 시트를 연다 →
  `CLAUDE.md` 「동의 화면 규약」
- **알람 권한** 게이트는 이것과 별개다(무료·유료 무관) → `CLAUDE.md` 「알람 권한 3종」


## 웰컴 코드 안내 — **폐지** (2026-09-27)

첫 진입 + 무료 등급에게 계정당 1회 뜨던 코드 안내 시트(2026-08-18 결정, 양 앱 바텀시트)는
**지웠다.** 그 자리는 기간 한정 개인 플랜(2026-10-31 종료, 2026-11-23 코드째 지움)이 대신했고, 운영 중이던 웰컴 그룹 코드(`redemption_group = 'welcome'`)는 마이그레이션 121 로
비활성화했다(이력 보존 — `DELETE` 하지 않는다). 서버의 웰컴 전용 이름 폴백도 지웠다 — 그룹당
1회 규칙은 `redemption_group` 컬럼 하나로 모든 그룹에 똑같이 걸렸다(그 규칙도 프로모 코드와 함께
사라졌다 — 아래 「프로모 코드 — 폐지」).

⚠ **되살릴 때 옛 소진 플래그(`promo_prompted_*`)를 재사용하지 말 것.** 기존 계정은 이미
`true` 라 새 안내가 영영 뜨지 않는다.

**코드 입력은 없다**(2026-10-20). 2026-10-14 에 이용권 게이트의 '선물·초대 코드가 있어요'(안드로이드
`PlanGateDialog` 의 입력 알럿, iOS `RedeemCodeSheet`)를 지웠고, 마지막 입구였던 더보기 → 초대 코드 등록(안드로이드
`FamilyConnectionPanel`, iOS `PeoplePanel`)도 커플·가족 이용권과 함께 지웠다(아래 「커플·가족 이용권 — 폐지」).
되살리지 말 것.

## 프로모 코드 — **폐지** (2026-10-12)

운영자가 만든 문자열 코드(`promo_codes`)로 유료 이용권을 주던 기능을 **서버·두 앱에서 지웠다.**
iOS 1.2.11(빌드 8)이 App Store 심사 지침 **3.1.1**("인앱 결제가 아닌 수단으로 기능을 열면 안 된다 —
프로모 코드로 유료 기능을 연다")로 반려됐다. 운영 중인 프로모 코드는 그때 이미 0개였다(웰컴 그룹
3개는 #121 로 꺼져 있었다).

- **서버가 받지 않는 것이 실질 차단이다.** 앱 문구만 지우면 이미 깔린 옛 앱('프로모션 코드' 문구가
  남은 버전)으로 계속 열린다. `POST /code/register` 는 (그때는) INV-/GIFT- 형식이 아니면 조회 없이
  `CODE_NOT_FOUND` 였고 — 2026-10-14 부터는 INV- 하나, 2026-10-20 부터는 어떤 코드든 `CODE_NOT_FOUND`, 2026-10-26
  강제 업데이트 뒤에는 라우트째 없다 —
  옛 경로 `POST /billing/promo/redeem` 은 라우트째 지웠다(404).
- **문구에 '프로모션'·'쿠폰' 을 되살리지 말 것.** 코드 칸의 이름은 그때 '초대·선물 코드' 였고, 2026-10-14
  부터 '초대 코드' 였다가 2026-10-20 에 칸 자체가 없어졌다(양 앱 ko·en·ja).
- ⚠ **이 폐지는 사례만 고쳤다.** "남은 두 코드(선물·초대)는 둘 다 스토어 결제에서 나온다" 는 이유로 선물
  코드를 남겼는데, 애플이 막는 것은 결제 수단이 아니라 코드로 여는 것 자체였다 — 그래서 1.2.12 가 같은
  지침으로 다시 반려됐다(아래).
- **이력 표도 지웠다(2026-12-07 오너, 마이그레이션 #160).** `promo_codes`·`promo_code_redemptions` 는 읽는 코드도 화면도 없었다
  (읽는 화면은 2026-10-23 관리자 콘솔을 다시 만들며 없앴고, 발급·켜기 라우트는 그 전에 지웠다).
- 프로모 갈래의 에러 코드(`ACTIVE_SUBSCRIPTION_EXISTS`·`CODE_EXHAUSTED`·`CODE_GROUP_ALREADY_REDEEMED`·
  `CODE_INACTIVE`·`CODE_MISCONFIGURED`·`CODE_NOT_IN_WINDOW`·`PROMO_REDEEM_FAILED`)는 목록·두 앱의
  문구 표·예상된 거절 목록에서 함께 지웠다 — 서버가 더는 내지 않는다(`error-codes.md`).
- 행사 혜택이 필요하면 **스토어의 오퍼 코드**(App Store 오퍼 코드 · Play 프로모션 코드)를 쓴다 —
  결제가 스토어를 거치므로 3.1.1 에 걸리지 않는다. 우리 서버에 코드 체계를 다시 만들지 말 것.

## 선물 코드 — **폐지** (2026-10-14)

개인 이용권을 사서 남에게 보내던 **선물**(1회성 상품 결제 → `GIFT-XXXX-XXXX-XXXX` 코드 발급 → 받는 사람이
코드 칸에 입력)을 **서버·두 앱·두 스토어에서 지웠다.** iOS 1.2.12(빌드 9)가 App Store 심사 지침 **3.1.1** 로
**두 번째** 반려됐다(2026-10-12, 심사 기기 iPhone 17 Pro Max·iPad Air 11-inch (M3)). 애플의 문장:

> The app still unlocks or enables additional functionality with mechanisms other than In-App Purchase, which is
> not appropriate. Specifically, the app uses gift code to unlock or enable digital item/feature. … It would be
> appropriate to remove these features from the app and any other feature that unlocks or enables functionality
> with mechanisms other than the App Store. If you want to provide discounted or free access to items or
> subscriptions in the app, create offer codes for In-App Purchases.

- **왜 두 번 반려됐나 — 사례를 고치고 종류를 남겼다.** 1.2.11 반려(프로모 코드) 때 프로모 코드만 지우고,
  남은 선물·초대 코드는 "둘 다 스토어 결제에서 나온다" 는 이유로 두었다(그 반려의 근거 화면 문구 "초대 코드, 이용권
  선물 코드, 프로모션 코드 모두 등록할 수 있어요" 에 선물 코드가 이미 있었다). 애플이 막는 것은 결제 수단이 아니라
  **코드를 쳐서 유료 기능을 여는 것** 자체다 — 선물은 보낸 사람이 인앱 결제로 샀어도 받는 사람은 코드로 연다.
  게다가 1.2.12 의 스토어 설명("개인 1개월 이용권을 선물 코드로 보낼 수도 있어요")과 심사 노트(선물 코드의
  출처를 설명하며 "같은 선물을 Google Play 에서도 판다" 고 적었다)가 그 기능을 직접 내보였다.
- **운영 데이터는 없다**(2026-10-14 prod 읽기 전용 조회): 발급된 GIFT 코드 0개, 두 스토어의 선물 결제 0건.
  옮기거나 환불할 것이 없다. 초대 코드는 7개 발급·0개 사용이었다.
- **서버가 받지 않는 것이 실질 차단이다 — 모든 앱 버전에, 안드로이드 포함.**
  - `POST /code/register` 는 INV- 4-4-4 형식이 아니면 조회 없이 404 `CODE_NOT_FOUND` 였다 — GIFT- 코드는
    `voucher_codes` 에 발급 행이 남아 있어도 읽지 않았다. 2026-10-20 부터는 어떤 코드든 404 이고 그 표도 없다.
  - 선물 상품의 결제 확정(애플 `com.alarmtalk.app.personal_gift_1m`·구글 `personal_gift_1m`)은 상품 목록에서
    빠져 400 `UNKNOWN_PRODUCT` 다 — 코드를 만들지 않는다. 구글은 Play 를 부르기 전에 끝나 확인(acknowledge)도
    하지 않으므로 Play 가 3일 뒤 자동 환불한다. 애플 환불 통보도 같은 자리에서 끝난다(예전의 선물 환불 회수
    갈래는 지웠다). ⚠ 애플은 전달하지 못한 소모성 결제를 스스로 환불하지 않는다 — 그래서 **판매 중지가 prod
    배포보다 늦으면 안 된다**(옛 빌드로 산 사람은 돈만 내고 코드를 못 받는다).
  - 발급한 코드 목록(`GET /billing/vouchers`)과 공유할 코드(`POST /billing/vouchers/family-share`)는 INV- 만 돌려줬다
    — 옛 GIFT- 행이 남아 있어도 옛 앱의 목록·공유 화면에 나오지 않았다(2026-10-14 2차). 2026-10-20 부터 목록은 언제나
    빈 배열이고 공유 라우트는 없다.
  - dev 스텁 `POST /billing/checkout`(그 `gift: true` 는 400 `INVALID_REQUEST` 였다)은 2026-12-18 에 통째로 지웠다 —
    테스트 계정의 이용권은 `packages/backend/scripts/apply-dev-plan.ts` 로 준다. 운영자가 코드를 찍어 내던 dev 라우트
    `POST /billing/test-codes` 는 지웠다(그 코드는 주인 구독이 없어 등록조차 안 됐고, 되게 고치면 운영자 코드로 이용권을
    여는 1.2.11 반려의 모양이 된다). 에러 코드 `FORBIDDEN`·`INVALID_COUNT`·`INVALID_DAYS` 는 그 라우트만 냈다.
  - 에러 코드 `GIFT_PERSONAL_ONLY`·`INVALID_GIFT_PLAN` 과, 선물 확정 갈래만 내던 `PURCHASE_NOT_COMPLETED` 는
    목록에서 지웠다. 두 앱의 표에서도 앞의 둘을 지웠다(`error-codes.md`). 그때 남긴 `INVALID_INVITE_PLAN` 은
    2026-10-20 초대 코드와 함께 지웠다.
- **두 앱(1.2.13)**: 개인 카드의 '선물하기'·선물 결제·선물 공유 문구, 유료 게이트의 '선물·초대 코드가
  있어요'(§2)를 지웠다. 코드 칸은 '초대 코드'(ko·en·ja 같은 문구)였고 넣는 자리는 더보기 → 초대 코드 등록
  하나였다(2026-10-20 에 그 입구도 지웠다 — 위 「웰컴 코드 안내 — 폐지」 끝). 이용권 화면의 코드 공유는 커플·가족
  카드에만 남겼다.
- **스토어**: 두 스토어의 선물 상품은 판매를 내렸다(2026-10-14) — App Store 인앱 구입
  `com.alarmtalk.app.personal_gift_1m` 은 `DEVELOPER_REMOVED_FROM_SALE`(판매 지역 0곳), Play `personal_gift_1m` 의 구매
  옵션 `personal-gift-1m` 은 `INACTIVE`. 스토어 설명의 선물 줄과 결제 문단의 '1회성 선물' 문장도 지웠고, 커플·가족 줄은
  "한 사람이 구독하고 초대 코드로 그 이용권에 들인다" 로 고쳤다(`docs/product/app-store-listing.md`·`play-store-listing.md`).
- **이력은 그때 남겼다.** `voucher_codes`·`apple_gift_deliveries` 표는 지우지 않았다(마이그레이션 없음). 두 표는
  2026-10-20 마이그레이션 #131 이 초대 코드와 함께 지웠다(prod 의 선물 연결은 0행이었다). 1회성 결제(구독 행 없는
  `store_transactions`)의 5년 보존 갈래는 그대로다.

### 규칙 — 코드로 유료 기능을 열지 않는다 (사례가 아니라 종류로)

- **코드로 유료 기능을 얻는 길은 없다.** 마지막으로 남았던 초대 코드(INV-)는 새 권한을 만드는 것이 아니라
  **주인이 이미 인앱 결제로 내고 있는** 커플·가족 그룹의 빈자리에 합류하는 것이라 애플도 문제 삼지 않았지만,
  2026-10-20 커플·가족 이용권과 함께 지웠다(아래 「커플·가족 이용권 — 폐지」).
- **선물·프로모·쿠폰·체험·라이선스·초대 코드를 새로 만들지 말 것** — 이름이 달라도 '코드를 쳐서 유료 기능이
  열린다' 면 같은 것이다. **코드를 발급하는 1회성·소모성 상품**도 같다.
- 앞으로의 할인·무료 이용은 **스토어 장치로만** 준다 — App Store 는 첫 구독 할인(introductory offer)·오퍼 코드, Play 는
  프로모션 코드·무료 체험. 코드를 넣는 곳도, 결제도 스토어다 — 우리 서버에 코드 체계를 다시 만들지 않는다. 앱 안에서
  오퍼 코드를 받게 하고 싶으면 스토어의 시스템 화면(StoreKit 의 오퍼 코드 시트 등)을 띄운다 — 그건 우리 코드 칸이 아니다.
  그 버튼 문구가 아래 검사의 어휘(redeem 등)에 걸리면 검사의 허용 목록에 이유와 함께 둔다.
- ⚠ **스토어 밖 예외는 없다 — 되풀이하지 않는다**(2026-11-23 오너 — "무료 체험 한 달 한 번 빼고는 없애도 돼").
  예전에는 둘 있었다 — 서버가 켜고 끄던 기간 한정 개인 플랜(2026-09-28~10-31, 원시 무료 계정 모두에게 결제 없이 개인
  플랜을 열었다. 1.2.11~1.2.16 심사 노트에 밝혔다)과 관리자 기간 지급(관리자 콘솔에서 한 사람에게 기간을 주던 도구 — 운영에
  나가기 전에 지웠다). 같은 모양의 서버 무료 기간·지급을 새로 만들지 말 것. 신규 가입 1개월 무료는 스토어 무료 체험이다
  (2026-10-26 오너 결정 — 해지하지 않으면 자동 결제). 목소리 **저장(확정)** 도 플러스(체험 포함)에서만 된다 — 저장 전
  미리듣기는 무료에도 열려 있지만(2026-12-06) 그것은 유료 기능을 여는 길이 아니다: 알람에 쓸 수 없고 1시간 뒤 지워진다.
- **앱에 코드 칸을 두지 않는다** — 이용권 화면·유료 게이트(페이월)는 물론 더보기에도. 막힌 기능 바로 옆의 코드
  칸은 '코드를 넣으면 열린다' 로 읽힌다.
- **스토어 설명·출시 노트·심사 노트에 코드로 유료 기능을 연다고 쓰지 않는다.** 커플·가족 이용권과 초대 코드도
  다시 적지 않는다(2026-10-20 종료).
- 강제(무엇이 실제로 막는가 — 위 「구현 지도」 의 '강제' 줄):
  - **서버**가 실질 차단이다(옛 앱이 남는다): 코드 등록은 어떤 코드든 `CODE_NOT_FOUND`, 발급 코드 목록은 언제나
    빈 배열, 개인 월간 구독 밖의 상품은 `UNKNOWN_PRODUCT`. 회귀 `packages/backend/test/gift-codes-retired.test.ts`·
    `code.test.ts`(필수 `test` 잡).
  - **CI lint** `scripts/check-paid-unlock-codes.py`(필수 `lint` 잡): (a) 두 앱의 화면 문구와 (c) 스토어 문구 원본에
    선물·프로모·쿠폰·바우처·redeem·이용권 코드·초대 코드·커플·가족 이용권 어휘, (b) 앱·서버 코드에 은퇴한 상품
    id(선물·커플·가족)·`GIFT-` 형식·선물 에러 코드·이름 속의 gift·서버의 gift 라우트 경로·초대 코드 발급 경로
    (`family-share`), (d) 서버에 초대 코드 형식·검증 함수가 남지
    않았는지(2026-10-20 — 그 전에는 형식이 INV- 4-4-4 그대로인지를 봤다), (e) 두 앱의 유료 게이트에 입력 칸·코드 등록이
    없는지. 아는 어휘·형식·자리만 본다 — 새 이름·새 자리는 리뷰가 본다(`AGENTS.md` 「리뷰에서 막을 것」).
    ⚠ 관계 라벨의 '가족'(목소리 등록의 관계·호칭)은 막지 않는다 — 막는 것은 이용권 이름이다.
  - **두 앱의 단위 테스트**: Android `GiftCodeRemovalTest`(`android-build.yml`), iOS `GiftRemovalTests`(`ios-build.yml`).
    둘 다 필수 체크가 아니다.
  - 못 보는 것: 심사 노트와 App Store '이 버전의 새로운 기능' 의 실제 입력값(저장소 밖) — 제출 전에 사람이 읽는다.

## 커플·가족 이용권 — **폐지** (2026-10-20)

커플·가족 이용권(플랜 그룹)과 **그것에만 딸린 기능**을 서버·두 앱에서 지웠다 — 초대 코드, 목소리 공유, 가족
알람(남에게 보내는 알람과 받은 알람), 그룹 전용 설정(설정 불가능 시간·받기 허용), 그룹 직접 입력 한도 풀(커플
50·가족 100), 탈퇴한 그룹 주인의 등급 통지 대기열. 남는 이용권은 **무료**와 **개인**(`plans.key = 'personal'`,
`users.plan = 'plus'`) 둘이다. 오너 결정이고 이유는 **앱 안정화**다 — 서로 맞춰 주는 기능(공유·전달·그룹 전파)
때문에 버그가 계속 났다. 되살리는 변경은 리뷰가 P1 로 막는다(`AGENTS.md` 「리뷰에서 막을 것」).

- **운영 데이터**(2026-10-20 prod 읽기 전용 조회): 활성 그룹 구독 0, 그룹 플랜의 스토어 결제·보존 결제 기록 0,
  공유 목소리 0, 남에게 보낸 알람의 서버 행 0, 가족 알람 문구 0, 남의 목소리·문구를 가리키는 알람 0,
  `users.plan = 'family'` 0. 옮기거나 환불할 것이 없다(그룹 플랜의 구독 10행은 전부 해지된 지급분이었다 — 웰컴
  프로모·개발 도구).

### 서버 — 지운 것과 남긴 것

- **마이그레이션 #131(`drop-couple-family-plans`, 원자적 하나)** 이 지운다:
  - 표 — `plan_groups`·`plan_group_members`·`voucher_codes`·`voucher_redemptions`·`apple_gift_deliveries`·
    `alarm_recipient_state`·`targeted_alarm_slots`·`pending_plan_notifications`·`voice_profile_relationships`·
    `alarm_creation_order`(그 트리거 셋 포함)
  - 컬럼 — `alarms.target_user_id`·`alarms.delivery_version`·`voice_profiles.is_shared`·`subscriptions.plan_group_id`·
    `users.allow_family_alarms`·`users.family_alarm_quiet_windows`·`plans.max_members`
  - 행 — `plans` 의 `couple`·`family` 와 그 플랜의 구독 행(전부 해지됨), 보낸 가족 알람의 서버 행, `family`·
    `family-voice` 문구(녹음의 R2 키는 행보다 먼저 삭제 큐로 옮긴다), 그룹 풀의 직접 입력 한도 장부
- **남긴 것**: CHECK 의 `'family'` 리터럴(`plans.plan_type`·`users.plan`). 좁히려면 부모 표를 다시 만들어야 하는데
  FK 강제 때문에 마이그레이션 트랜잭션 안에서 못 한다 — 그 값을 쓰는 코드가 없어 무해하다. 관리자 프로모 콘솔
  (`/admin/promo`)의 옛 웰컴 코드 둘은 플랜 행이 없어 플랜 이름이 `?` 로 보인다(이력 표시뿐이다).
- ⚠ **배포가 마이그레이션보다 먼저 돈다**(CLAUDE.md 「배포 / 환경」). 그래서 새 코드는 지운 표·컬럼을 **하나도**
  부르지 않는다 — 옛 스키마 위의 그 1분에도 맞다. 개인 경로에 끼어 있던 그룹 문장 셋(같은 플랜 갱신의 초대 코드
  만료 연장, 해지·만료·환불의 미사용 초대 코드 만료, 무료 강등의 공유 해제)도 **같은 배포**에서 지웠다 — 하나라도
  남으면 #131 뒤 개인 갱신·해지·만료·환불·프로모 종료가 통째로 롤백된다. dev 배포로 먼저 확인하고 prod 는 그 뒤다.
- **목소리·문구 접근이 두 갈래로 줄었다**(쌍 규칙 — CLAUDE.md). 쓰기(`messageBelongsToCaller`·
  `voiceProfileBelongsToCaller`)와 읽기(`GET /tts/messages/:id/audio`)가 똑같이 **내 문구(내 목소리·시스템
  목소리) 또는 시스템 스톡 프리셋**만 받는다. 남의 목소리 갈래와 그 주인의 원시 플랜 규칙, 받은 알람의 음원
  갈래를 함께 지웠다. (2026-10-29 쓰기 쪽은 서버 알람 사본과 함께 없어졌다 — 저장하지 않으니 볼 것이 없다. 지금은 오디오
  라우트가 유일한 판정이다, [alarm-lifecycle.md](alarm-lifecycle.md) 「서버에는 알람이 없다」.)
  `PATCH /voice/:id/relationship` 은 남의 목소리(공유 보기) 갈래만 지우고 내 초안 갈래는 둔다(1.2.10 호환 —
  [voice-and-message.md](voice-and-message.md) 구현 지도의 '클론 문구의 결' 행).
- **무료 강등·목소리 삭제가 남의 알람을 건드리지 않는다.** 남의 계정 알람이 내 목소리·문구를 가리킬 길이
  없어졌으므로(운영 0행) '타인 알람 강등' 문장을 지웠다.
- `voice_share_changed` 푸시는 남는다 — 제자리 교체의 재렌더가 다 게시됐을 때 **목소리 주인의 기기**에만 간다
  (이름은 옛 앱 때문에 그대로 — [voice-and-message.md](voice-and-message.md) §4-1·§5-2).

### 스토어 상품 — 판매 중지가 prod 배포보다 먼저다

- 서버의 상품 매핑은 `personal_monthly` 하나다(애플 `com.alarmtalk.app.personal_monthly`, Play `personal_monthly`).
  커플·가족 상품(`couple_monthly`·`family_monthly`)의 확정은 400 `UNKNOWN_PRODUCT` 다. Play 는 Play 를 부르기 전에
  끝나 구매를 확인(acknowledge)하지 않으므로 3일 뒤 자동 환불되지만, **애플은 환불하지 않는다.**
- ⚠ 그래서 **두 스토어의 커플·가족 상품은 오너가 prod 배포 전에 판매를 내린다**(App Store Connect 판매 중지 ·
  Play 기본 요금제 비활성). 늦으면 옛 앱으로 산 사람이 애플에서는 돈만 내고 권한을 못 받고, 개인 구독자가 같은
  구독 그룹 안에서 '업그레이드' 하면 재조회가 모르는 상품을 만난다. 개인으로 매핑하지 말 것 — 개인 이용권에
  커플·가족 값을 받게 된다.

### 옛 앱에 남겼던 응답 — **2026-10-26 에 지웠다**

옛 앱(그룹 기능이 남은 빌드 — 안드로이드 versionCode 35·iOS 빌드 13 까지)은 그룹·공유·받은 알람 조회를 이용권 갱신과 한
묶음으로 불렀다. 그래서 강제 업데이트가 끝날 때까지 **상태 없는 빈 응답**으로 남겨 두었다 — `GET /family/groups/current`,
`GET /billing/vouchers`, `GET /voice/family`, `GET /alarm`(커서), `GET /alarm/declined`, `POST /alarm/:id/decline`,
`POST /code/register`(404 `CODE_NOT_FOUND`), 그리고 `GET /billing/subscription` 의 `plan.max_members: 1` 리터럴.

강제 업데이트(`minSupported` 안드로이드 36·iOS 14 — `lib/app-version.ts`)로 그 앱을 막은 뒤 **전부 지웠다.** 지금 두 앱은 이
경로를 부르지 않는다. 없는 경로는 다른 없는 경로와 같이 코드가 있는 404 `NOT_FOUND` 다(`index.ts` 의 `app.notFound`).
`CODE_NOT_FOUND` 는 목록과 두 앱의 예상된 거절 목록에서 빠졌다. 옛 앱이 싣는 칸을 **읽지 않고 무시하는** 자리
(`PATCH /user/me` 의 가족 알람 설정 키, `POST /voice/clone`·`PATCH /voice/:id` 의 `isShared`, `POST /alarm` 의
`target_user_id` → `NOT_CONNECTED`, `POST /tts/generate` 의 `target_user_id`)는 해가 없어 그대로 둔다.
- 그룹 전용 경로는 그 전에 지웠다(404): 그룹 나가기·구성원 내보내기·주인 넘기기, 가족 알람 보내기, 초대 코드 공유,
  수신 확인.

### 강제 업데이트 — 두 스토어 게재를 확인한 **뒤에**

이번 출시는 강제 업데이트를 건다 — 옛 앱은 커플·가족 카드와 초대 코드 칸을 그대로 그려 **팔지 않는 이용권**을
보여 준다(오너: 요금제가 앱에 남아 있으면 안 된다). 순서가 중요하다:

1. 이 서버(위 호환 응답 · 법무 문서 7판과 6판을 함께 받음)를 prod 에 낸다 — 운영 배포는 오너가 한다.
2. 새 앱(7판 문서 · 그룹 UI 없음 · 받은 알람 변환)을 두 스토어에 게재한다.
3. **두 스토어 게재를 확인한 뒤** `lib/app-version.ts` 의 `minSupported` 를 새 빌드로 올린다 — 먼저 올리면 받을 것이
   없는 강제 업데이트로 앱이 벽돌이 된다(CLAUDE.md).
4. 그 뒤의 서버 릴리스에서 위 호환 응답·`plan.max_members` 리터럴·`ACCEPTED_POLICY_VERSIONS` 의 `'6'` 을 지운다
   ([consent.md](consent.md) — 앞 버전은 그 문서를 실은 앱을 막은 뒤 목록에서 지운다).

3·4 는 이 변경과 **따로** 낸다. 그 사이 옛 앱은 위 응답으로 개인 기능을 그대로 쓴다.
**3 은 2026-10-26 에 냈다**(Play `36 (1.2.16)` PUBLISHED · App Store 1.2.16 READY_FOR_SALE 확인 뒤 Android 36·iOS 14).
4 는 이 값이 prod 에 나간 뒤의 서버 릴리스다.

### 앱 — 업데이트할 때 기기에서 일어나는 일

- **받은 알람은 내 알람이 된다** — 규칙은 [billing-lifecycle.md](billing-lifecycle.md) 「받은 알람은 내 알람으로 바뀐다」.
- **안드로이드 Room 27→28**: `alarms` 표를 **새로 만든다**(`alarms_new` 를 만들어 옮긴 뒤 옛 표를 지우고 이름을
  바꾸고 인덱스를 다시 만든다) — 그룹 전용 컬럼 `remoteDeliveryVersion`·`observedDeliveryVersion` 을 완전히 없앤다
  (API 34 아래의 SQLite 에는 `DROP COLUMN` 이 없다). 받은 알람 변환도 **같은 트랜잭션**의 SQL 이다. 파괴적 폴백이
  없어 어긋나면 모든 사용자가 실행하자마자 죽는다 — 마이그레이션 테스트가 고정한다. 앞 단계(23→24·24→25)는 그대로
  등록해 둔다(`AlarmDatabaseMigrationSafetyTest` 가 모든 단계를 요구한다).
- **iOS 저장소**: 지운 필드(전달 버전 둘)는 `decodeIfPresent`·모르는 키 무시라 옛 파일이 그대로 읽힌다. 받은 알람은
  **로드 뒤에** 변환하고 곧바로 저장한다. ⚠ 디코드를 던지게 만들지 말 것 — `LocalAlarmPersistence.load` 는 한 행이
  던지면 알람 **전부**를 버린다. `origin` 은 날것의 문자열로 두고 모르는 값은 내 알람으로 읽는다.
- **이름을 지키는 것**(옛 값·옛 앱이 남아 있어서):
  - 안드로이드 주기 워커 `RemoteAlarmSyncWorker` 와 그 고유 작업 이름 — 이제 계정 확인·토큰 갱신만 한다
    ([session-and-auth.md](session-and-auth.md) 「탈퇴 유예」).
  - 알림 채널 `voice_alarm_social_updates_v1` — 서버가 `billing_hold`·`voice_deletion_warning` 의 채널로 보낸다(채널
    이름·설명 문구만 바꾼다).
  - 강등 안내 원인 `SHARED_RELEASED`(안드로이드)·`sharedReleased`(iOS) — 내 목소리의 접근권 상실도 같은 칸에 세고,
    대기표 키가 이름에 묶여 있다.
- 지운 기기 설정(받은 알람 배지·가족 알람 설정·권한 스냅샷의 그룹 칸 등)은 더는 읽지도 쓰지도 않는다 — 남아 있어도
  해롭지 않다.

### 구현 지도 — 커플·가족 이용권 폐지

| 규칙 | 백엔드 | 안드로이드 | iOS |
| --- | --- | --- | --- |
| 상품 매핑 = `personal_monthly` 하나 | `APPLE_PRODUCT_TO_PLAN_KEY`(`lib/apple-storekit.ts`) · `googlePlanKeyFromProductId`(`lib/play-subscriptions.ts`) — 목록 밖은 400 `UNKNOWN_PRODUCT` | `PlayBillingProducts.all`(`billing/PlayBillingManager.kt`) | `SubscriptionProduct`(`Services/IAP/SubscriptionProduct.swift`) · `Configuration/StoreKitConfiguration.storekit` |
| 옛 앱 호환 응답(상태 없음 · DB 를 보지 않음) — 그룹·공유·받은 알람 조회와 `POST /code/register` 는 2026-10-26 에 지웠다(404 `NOT_FOUND`, 위 「옛 앱에 남겼던 응답」) | 남은 것 없음 — 옛 앱의 알람 올리기(`POST/PATCH/DELETE /alarm`)도 1.3 강제 업데이트 뒤 지웠다(404, [alarm-lifecycle.md](alarm-lifecycle.md) 「서버에는 알람이 없다」) — 회귀 `test/old-app-compat.test.ts` | 부르지 않는다 | 부르지 않는다 |
| 서버 표·컬럼 삭제(원자적 하나) | `lib/migrations.ts` #131 `drop-couple-family-plans` — 회귀 `test/migrations.test.ts` | — | — |
| 개인 경로의 그룹 문장 제거(같은 배포) | `lib/store-billing.ts`(같은 플랜 갱신) · `lib/billing-cancel.ts`(해지 행 문장 · 무료 강등) · `routes/voice-profile.ts`(목소리 삭제) · `lib/voice-slots.ts` | — | — |
| 목소리·문구 접근 = 내 문구(내 목소리·시스템 목소리) 또는 시스템 스톡 프리셋 | `routes/tts.ts` 의 `GET /messages/:id/audio`·`findUsableVoiceProfile` — 2026-10-29 부터 유일한 판정(알람 쓰기 쪽 짝 `messageBelongsToCaller`·`voiceProfileBelongsToCaller` 는 서버 알람 사본과 함께 지웠다) | — | — |
| Room 27→28 재생성 + 받은 알람 변환(같은 트랜잭션) | — | `data/AlarmDatabase.kt` 의 `MIGRATION_27_28` — 회귀 `AlarmDatabaseMigrationSafetyTest` 와 27→28 마이그레이션 테스트 | — |
| 저장소 변환(로드 뒤 · 던지지 않는 디코드) | — | — | `LocalAlarmStore` · `LocalAlarmRecord` — 회귀 `LocalAlarmRecordCodableTests` |
| 강제 업데이트(두 스토어 게재 확인 뒤 — 2026-10-26 Android 36·iOS 14 로 올렸다) | `lib/app-version.ts` 의 `minSupported` — 회귀 `test/app-version.test.ts` | — | — |
