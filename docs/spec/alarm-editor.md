# 알람 편집기 — 시각 고르기 · 재생 방식 · 모달 형태

새 알람을 만들고 고치는 화면의 동작. **양 앱이 같아야 하는 것**만 적는다.

> 편집기의 **기본값**(직전 선택 유지) 규약은 `CLAUDE.md` 「알람 편집기 기본값 = 직전 선택
> 유지」에 있다. 목소리·문구를 **무엇으로 고를 수 있는가**는
> [voice-and-message.md](voice-and-message.md) 다. 여기는 **컨트롤이 어떻게 움직이는가**다.

## 1. 타임휠

한 칸 **92dp/pt**(글꼴 배율에 비례), 보이는 줄은 **3칸**, 가운데가 선택이다.
글자 크기는 선택 57 / 이웃 45 로 다르다 — 알파만으로 초점을 만들면 굴러가는 중에
어느 숫자가 골라질지 흐릿하다.

색은 두 앱이 같다: 선택 숫자·콜론은 `onSurface` 그대로, 이웃 숫자·고르지 않은 오전/오후는 **알파 0.18**(고쳐 쓰는
칸이 비었을 때 깔리는 지금 값은 0.28). 칼럼은
테두리에서 **자르기만** 하고 위아래를 그라데이션으로 지우지 않는다(2026-11-15 오너가 두 앱의 휠 색이 다르다고 짚었다.
iOS 만 위아래 22% 를 지우는 페이드 마스크를 씌워 같은 이웃 숫자가 더 흐렸다).

끄는 동안에도 밝기·크기는 **칸 단위**다 — 그 칸의 숫자가 1.0·57 이고 칸을 넘는 순간 바뀐다(거리에 따라 이어
바꾸지 않는다). 배치도 같다: 칼럼 간격 **12**(배율을 곱하지 않는다), 오전/오후 칸 96·콜론 36(배율을 곱한다),
축소 배율은 **휠 전체 폭**(가로 여백 12 포함)을 392 로 나눠 0.78~1. 오전/오후가 시 칼럼 때문에 바뀔 때는
155ms `(0.16, 1, 0.3, 1)` 로 옮긴다(2026-11-15 오너: "통일할수 있으면 모두 통일해" — iOS 만 거리 보간·간격
16×배율·여백 안쪽 폭·0.25초 스프링이었다). 손을 뗀 뒤의 정착 곡선·튕김 판정은 그대로 다르다(「의도된 차이」).

### 1-1. 튕기면 **굴러가서** 멎는다

손을 뗀 뒤 숫자가 **한 칸씩 지나가며** 감속해 멎는다. N칸을 즉시 대입하고 남은
오프셋만 되돌리면 **순간이동**이 되어, 중간 숫자가 하나도 안 보이고 몇 칸을 넘겼는지
알 수 없다(2026-08-11 지적 — iOS 가 그랬다).

| 값 | 규칙 |
| --- | --- |
| 붙기만 할 때 | 170ms |
| 튕겼을 때 | `190 + 42×칸수` ms, **230~720ms 로 조인다** |
| 한 제스처 최대 | **15칸** |
| 붙기 판정 | 반 칸(**0.45**)을 넘긴 쪽으로 |

⚠ **감속 곡선과 튕김 계수는 여기 없다 — 두 앱이 다르다.** 이 절은 같아야 하는 것만
적는데, 그 둘은 2026-08-15 에 각자 조율하기로 정했고 **들어오는 속도 값의 단위부터
다르다**(안드로이드 px/s, iOS 는 SwiftUI 가 주는 남은 이동 거리). 숫자와 이유는
「의도된 차이」 표에 있다 — **한쪽 숫자를 다른 쪽에 옮기지 말 것.**

⚠ **한 칸 굴러갈 때마다 톡 하고 알린다(햅틱).** 끌 때도, 놓고 굴러갈 때도, 숫자를
눌러 이동할 때도 같다 — 눈으로만 세지 않게 하는 것이 이 컨트롤의 절반이다. 사용자가
시스템에서 촉각 반응을 꺼 두었으면 아무 일도 일어나지 않는다(OS 가 판단한다).

⚠ **굴러가는 중에 손을 대면 그 자리에서 잡힌다.** 남은 칸은 넘기지 않는다.

⚠ **끌 때와 놓을 때의 방향이 같아야 한다.** 한때 놓을 때만 부호가 뒤집혀 있어, 반 칸
이상 끌어 올린 뒤 손을 떼면 값이 한 칸 도로 내려갔다 — 사용자에겐 "맞춰도 되돌아간다"
로 보인다.

### 1-2. 숫자를 누르면 **그 자리에서** 고쳐 쓴다

멀리 있는 값(7시 → 11시)을 92pt 씩 끌지 않아도 되게 하는 길이다.

- 가운데 숫자를 누르면 **그 숫자가 입력창이 된다.** 모달(알럿·다이얼로그)을 띄우지 않는다 —
  고치려는 숫자가 모달에 가리고 확인까지 두 번을 더 눌러야 한다(2026-08-11 변경).
- 입력창은 **비어서** 시작하고, 지금 값을 **흐리게(28%)** 깔아 둔다. 큰 글자 자리가 텅
  비면 무엇을 치는 자리인지 알 수 없다.
- **두 자리까지만** 받는다.
- 고쳐 쓰는 동안 **시·분 양쪽의 위아래 회색 숫자를 숨긴다.** 큰 입력 글자 옆에 흐린
  숫자가 남으면 지금 치는 값이 어느 것인지 헷갈린다. (오전/오후 칼럼은 그대로 둔다 —
  숫자가 아니고, 지금 무엇이 아닌지를 알려 준다.)
- 고쳐 쓰는 동안 **휠은 끌리지 않는다.**
- 확정: 키보드의 완료(iOS 는 숫자 키패드에 완료 키가 없어 **툴바**로 낸다) 또는 **포커스를
  잃을 때**(다른 칼럼·바깥 탭). 취소 버튼이 없으므로 포커스를 잃을 때 안 받으면 친 게
  조용히 사라진다.
- ⚠ **범위를 넘겨 쳐도 거절하지 않고 잘라서 넣는다**(99분 → 59분). 여기서 튕기면
  사용자는 왜 안 되는지 모른 채 같은 값을 다시 넣는다.
- 시 칼럼은 화면에 보이는 **12시간** 숫자를 받아, 지금 오전/오후를 **유지한 채** 24시간으로
  되돌린다. 오전/오후를 바꾸는 길은 그 칼럼 하나뿐이다.

⚠ **굴리는 값은 12시간이 아니라 24시간이다.** 1~12 를 굴리면서 오전/오후를 그대로 두면
11시에서 12시로 넘겨도 오전/오후가 바뀌지 않는다. 오전/오후는 `hour >= 12` 에서 **파생**된다.

## 2. 재생 방식 세그먼트

**두 칸뿐이다 — 목소리 / 알람.** '알람 + 목소리' 를 되살리지 말 것(`CLAUDE.md` 「재생
방식은 둘뿐」 참조).

- **목소리가 왼쪽**이고 새 알람의 기본값이다. 읽는 순서와 기본 선택이 어긋나면 첫 화면에서
  오른쪽 칸이 켜져 있어 무엇이 기본인지 흐려진다.
- **칸에는 글자만 둔다 — 아이콘 없음**(2026-11-22 오너 "목소리, 알람 앞에 이모지 떼"). 11-09 고르기 시안 A 로 붙였던
  사람 + 음파·종 아이콘을 두 앱에서 걷었다. ⚠ **아래 설명 줄도 두지 않는다** — 11-09 에 "고른 목소리가 문구를 읽어 줘요." /
  "알람음만 울려요." 를 붙였다가 오너가 지웠다. 카드 두 장·목소리 고르기에 합치기 안은 고르지 않았다.
- 목소리 목록 마지막의 **'직접 녹음' 에는 설명 줄이 없다**(2026-11-09 오너 — '이 알람에만 쓸 소리를 직접 녹음하기' 삭제).
  그 항목은 이제 **녹음으로 우는 알람을 열었을 때만** 있다 — 아래 §5 「목소리 목록」.
- 선택 표시는 **트랙 안에서 배경 하나가 미끄러져 옮겨간다.** 칸마다 색을 즉시 바꾸면
  전환이 툭 끊긴다.
- ⚠ **세그먼트 구현은 앱마다 하나다.** 트랙을 따로 그리는 두 번째 구현을 만들면, 선택
  표시를 옮길 때 한쪽만 고쳐져 **아무 칸도 켜져 보이지 않는다**(2026-08-10 실제 발생 —
  안드로이드에서 목소리·알람 둘 다 표시가 없었다).
- 저장된 값은 **정규화한 뒤** 비교한다. 옛 값('알람 + 목소리')을 날것으로 비교하면 어느
  칸과도 안 맞아 선택 표시가 사라진다.
- ⚠ **'알람' → '목소리' 로 바꾸면 목소리(TTS) 갈래로 들어가고, 문구가 비어 있으면 직전
  선택을 잇는다**(2026-09-29). 알람 전용 알람은 소스를 '직접 녹음' 으로, 문구 필드를 비워
  (iOS 는 테마만 남겨) 저장하므로 그대로 두면 녹음 카드(iOS)나 **빈 직접 입력**(안드로이드)이 떴다. 잇는 규칙과
  예외는 [voice-and-message.md](voice-and-message.md) §4 「적용 대상은 새 알람뿐」.
  빈 직접 입력으로 저장을 누르면 **요청 전에** 알럿으로 막는다(`MANUAL_TEXT_MISSING`).

## 2-1. 반복 자리의 '날짜 지정(한 번)' — 없앴다 (2026-11-09)

v1.3 W10(#955)이 요일 칩 아래에 두었던 '날짜 지정' 스위치·날짜 줄·날짜 고르기 시트를 출시 전에 오너 결정으로 지웠다. 반복
자리는 요일 칩과 '공휴일에는 끄기'(요일을 고른 알람에만)뿐이다. 기록은 [alarm-lifecycle.md](alarm-lifecycle.md) §4.

- 반복 카드 간격(두 앱 같다): 요약 줄 → 요일 칩 **10**(한 덩어리), 요일 칩 → '공휴일에는 끄기' **16**, 카드 위·아래 **18**.
  2026-11-22 전에는 칩 → 공휴일 줄도 10 이라 줄이 칩에 붙어 칩의 일부처럼 보였다(오너 "공휴일에는 끄기 위 간격"). 공휴일 줄
  제목은 다른 편집기 줄과 같은 16 SemiBold 다(그전 iOS 만 14).

## 3. 음성 출력

- **목소리 크기**: 10~100%, **10단위**. 하한 10% 는 두 앱이 같아야 한다 — 한쪽이 30% 로
  막으면 다른 앱에서 맞춘 알람이 다른 크기로 울린다. 0 은 슬라이더로 만들 수 없다.
- ⚠ **'끌 때까지 반복' 컨트롤은 두지 않는다**(2026-08-27 지시, 2026-09-02 스펙 정정).
  목소리는 **항상 반복**한다 — 한 번 나고 그치면 그것은 알림이지 알람이 아니다.
  저장값(`voiceRepeat`)은 계속 true 로 왕복시키되 화면에는 컨트롤이 없다(양 앱).
  (이 문서는 없앤 스위치를 2026-09-02 까지 요구하고 있었다. 회귀 테스트
  `AlarmEditDraftTests` 가 반대편을 고정하고 있었던 것이 근거다.)
- iOS 에는 **알람 음량 슬라이더를 두지 않는다** — AlarmKit 이 OS 톤을 소유해 제어할 수
  없다(「의도된 차이」).

## 4. 모달은 **세 형태**뿐이다

| 무엇 | 형태 | 닫는 법 |
| --- | --- | --- |
| 목록에서 하나 고르기 | **바텀시트** — 좌우 여백 0, 위 모서리만 둥글다, 좌측 정렬 22 Bold 제목 | 고르면 닫힘 · 스크림 탭 · 아래로 끌기 |
| 입력이 여러 개인 폼 | **바텀시트 + 상단바** — 좌 `취소` · 가운데 제목(17 SemiBold) · 우 확정 | 취소 · 스크림 탭 · 아래로 끌기 |
| 확인 한 번 | **시스템 알럿**(iOS) / `IosAlertDialog`(안드로이드) | 액션 |

- **주행동의 모양은 두 앱이 같아야 한다.** 안드로이드가 `emphasized = true` 로 파란 채움을 그리는 버튼은 iOS 에서
  `.keyboardShortcut(.defaultAction)`(시스템이 그 하나만 채운 캡슐로 그린다), `destructive = true` 는 iOS 의
  `role: .destructive`(빨간 글자)다. 같은 시각 교체 확인의 '교체하기' 는 **강조**다 — 2026-11-15 까지 iOS 만 빨간
  파괴적 버튼이라 오너가 두 앱이 다르다고 짚었다.
  - **버튼 하나짜리 안내도 그 버튼이 강조다**(안드로이드의 '확인'·'닫기' 가 `emphasized = true`).
  - **순서도 같다.** iOS 는 `.cancel` 역할 버튼을 두 버튼 알럿의 **왼쪽**으로 옮긴다. 안드로이드에서 오른쪽인 버튼
    ('그래도 쓰기'·'계속 만들기'·개인 플랜 안내의 '확인')에 그 역할을 주면 좌우가 뒤집히므로, 그런 버튼은 역할을
    빼고 선언 순서로 맞춘다.
  - **말도 같다** — 같은 알럿의 버튼 이름을 두 앱이 다르게 쓰지 않는다('닫기'·'취소'·'지금 해지').
  - 2026-11-15 오너("통일할수 있으면 모두 통일해")에 따라 두 앱 알럿을 제목으로 짝지어 iOS 를 맞췄다. 껍데기
    자체(시스템 `.alert` vs `IosAlertDialog`)와 바깥 탭 닫기는 「의도된 차이」다.
- ⚠ **선택 시트에 '닫기' 버튼을 두지 말 것.** 고르면 어차피 닫히므로 취소와 같은 일을
  하는 두 번째 액션이 된다. 2026-08-11 에 목소리 고르기 시트만 상단바 + '닫기' 였다.
- 진행을 보여 주는 대기 창(편집기에서 여는 목소리 준비 페이지)은 이 셋에 들지 않는다 — 고를 것·입력할 것·확인할 것이 없어
  두 앱 모두 가운데 카드 대화창이다(2026-11-22 — iOS 는 그전 시스템 시트였다. [voice-and-message.md](voice-and-message.md)
  「준비 페이지」).
- ⚠ **폼을 가운데 카드 + X 로 되돌리지 말 것.** 그건 안드로이드·웹 문법이다. 아이폰의
  폼 모달은 시트로 올라오고 상단바에 좌 `취소` · 가운데 제목 · 우 확정을 둔다(애플 캘린더
  '새로운 이벤트'). 2026-08-11 에 양쪽 다 이쪽으로 통일했다.
- ⚠ **확정 버튼을 본문 아래에 두지 말 것.** 본문이 길어 스크롤되면 저장이 화면 밖으로
  밀린다 — 상단바는 항상 보인다. 그래서 폼의 초안 상태는 **모달 밖**에 둔다(안에만 있으면
  상단바가 그 값을 볼 수 없다).
- **폼의 확정은 언제나 눌린다.** 빈 필수 칸이 있으면 닫지 않고 그 칸 제목에 빨간 `· 필수 입력` 을 단다 — 끈 버튼은 왜
  못 누르는지 말하지 않는다(편집기 저장 버튼과 같은 규약). 운세 정보 폼은 어디서 열든(설정·편집기 문구 화면) 같은 껍데기다 —
  좌 `취소` · 가운데 `운세 정보` · 우 `저장`, 처음부터 내용 높이로 연다(안드로이드 `FortuneInfoDialog`, iOS `formSheet` +
  `FortunePromptInputFields(submitted:)`). 2026-11-22 전 iOS 문구 화면의 운세 폼만 반쪽(.medium) 시스템 시트였고, 셋이 다 차기
  전에는 `확인` 이 꺼져 있었다.
- 시트 높이는 **내용만큼**, 화면의 **90%**(`BottomSheetMetrics.maxFraction`)를 넘으면 그 안에서 스크롤한다.
  (2026-08-13 에 0.5 → 0.9. 낮추면 짧은 시트는 어차피 자연 높이라 그대로이고 **긴 목록만 반쪽으로 잘린다**.)
  ⚠ 상수를 더해 계산하지 말 것 — 글꼴·기기마다 달라 맞출 수 없다. **스크롤 안의 내용**과
  **스크롤 밖 머리말**을 각각 재서 더한다(머리말을 빼먹으면 마지막 행이 잘린다).
- 행 규격은 **가로 20 · 세로 10 · 최소 높이 56**. 최소 높이는 패딩을 **포함**한다 —
  순서를 뒤집으면 76 이 되어 다른 시트보다 20 이나 높아진다.

### 4-1. 알럿 규격 — **실측값이다**

iOS 26 의 `UIAlertController` 를 시뮬레이터에서 재서 얻은 값이다(2026-08-11).
애플은 알럿의 픽셀 규격을 공개하지 않으므로 **블로그 숫자를 베끼지 말고 이 표를 쓴다.**
값이 의심되면 `AlarmTalkUITests/SystemAlertMetricsUITests` 와
`DeleteAccountAlertUITests` 를 돌려 다시 잰다.

| 항목 | 값 | 비고 |
| --- | --- | --- |
| 알럿 폭 | **320 고정** | 화면이 커져도 그대로. 390/402/440pt 기기 셋에서 전부 320이었다 |
| 모서리 | 약 34 | 14 는 iOS 7~18 값이다 |
| 좌우 글자 여백 | 30 | 글자 폭 260 |
| 제목 위 여백 | 22 | |
| 제목 → 본문 | 7 | |
| 본문 → 액션 | 20 | |
| 액션 높이 | **48** | 44 아니다 |
| 액션 여백 | 좌우·아래 16, 사이 8 | |
| 액션 모양 | **채운 캡슐** | ⚠ 구분선 없음. 구분선으로 나눈 텍스트 버튼은 iOS 18 이하다 |
| 파괴적 액션 | 글자만 빨강 | 채움색은 다른 액션과 같다 |
| 제목 글자 | 17 | |
| 본문 글자 | **14.5** | ⚠ 13 이 아니다 — 그려진 글리프를 재서 확인했다 |
| 자간 | **0** | ⚠ SF Pro 트래킹(-0.4 등)을 쓰지 말 것. 한글이 붙어 안 읽힌다 |
| 본문 정렬 | **본문이 있으면 언제나 왼쪽**(제목도 함께, 한 줄이어도) · 제목 한 줄뿐이면 가운데 · 입력이 있으면 왼쪽 | 2026-11-22 iOS 27 실측·오너 "통일". 그전 iOS 26 은 본문 줄 수로 갈랐다 |

⚠ **폰트는 "선언한 크기" 가 아니라 "그려진 글리프" 로 비교한다.** 오래 "본문 13" 으로
알고 썼는데 실제로는 15% 작게 그려지고 있었고, 그래서 같은 문장이 아이폰 3줄 /
갤럭시 2줄로 갈렸다. 줄 수가 다르면 크기가 다른 것이다.

⚠ **애플 글꼴은 안드로이드에 못 쓴다.** SF Pro 도, iOS 가 한글에 쓰는 Apple SD Gothic Neo
도 애플 플랫폼 전용 라이선스다. 안드로이드는 Pretendard 를 쓴다 — 그 자리를 메우려고
만들어진 글꼴이라 선택은 맞고, 맞춰야 할 것은 **자간과 실제 글리프 크기**다.

## 5. 목소리 카드 · 세부 설정

- **목소리 목록(고르기 시트)에 오르는 것**(2026-12-31 오너, 양 앱 같다):
  - **내 목소리**: 예전 그대로(무료면 없다, 교체 정리 중이면 없다).
  - **기본 목소리: 이 폰에 지금 언어로 다 받은 것만.** 기본 목소리는 필요할 때 받으므로(첫 실행은 미나 하나, 나머지는 목소리 탭의
    받기 버튼 — [voice-and-message.md](voice-and-message.md) 「필요할 때 받는다」) 받지 않은 목소리를 늘어놓으면 고를 때마다 준비
    화면으로 갔다. 판정은 편집기 준비 관문이 쓰는 「다 받았는가」 그대로다(안드로이드 `systemVoiceStillDownloading`, iOS
    `StockClipPrefetcher.isStillDownloading` — 아직 못 셌으면 숨기지 않는다). 편집기가 떠 있는 동안 2초마다 다시 세므로 뒤에서 다
    받으면 목록에 나타난다. **안내 줄은 두지 않는다.**
  - **이 알람이 이미 고른 목소리는 덜 받았어도 남긴다**(기존 알람의 목소리, ＋ 관문이 고른 목소리). 목록에서 빠지면 무엇이 골라져
    있는지 보이지 않는다.
  - **'직접 녹음' 은 편집기에서 뺐다**(2026-12-31 오너 — 운영 기록상 지난 한 달 쓴 사람 1명). 새 알람과 녹음이 아닌 알람에는 없다.
    **이미 녹음으로 우는 알람**(재생 방식이 '목소리' 이고 소스가 녹음)을 열면 예전처럼 '직접 녹음' 이 골라진 채 열리고 목록 끝에
    그 항목이 있다 — 녹음을 그대로 두거나 다시 녹음할 수 있다. 다른 목소리로 바꿔 저장하면 사라진다. 알람 전용 행도 소스가 녹음으로
    저장되므로 재생 방식을 함께 본다. 녹음 알람의 울림·재생·저장 형식, 마이크 권한(목소리 등록이 녹음한다)은 그대로다.
    안드로이드 `offersRecordingOption`(`ui/editor/VoiceAudioCard.kt`), iOS `AlarmEditorSheet.offersRecordingOption`.
- ⚠ **'삭제된 목소리' 배너를 두지 않는다**(2026-09-29 지시, 양 앱). 목소리를 잃은 알람은
  모달이 이미 알린다 — 앱에 들어올 때 강등 안내(무료 전환·다른 기기의 삭제·제자리 교체), 직접 지울
  때 삭제 확인. 편집기에 같은 말을 또 띄우면 이미 읽은 안내가 편집할 때마다 경고처럼 남는다.
- 그 목소리로 **저장을 누르면** 알럿이 말한다: "목소리를 골라주세요 / 고른 목소리를 지금은 쓸
  수 없어요. 다른 목소리를 골라 주세요." 버튼은 죽이지 않는다(`CLAUDE.md` 「잠그는 것은
  '저장 중' 일 때뿐이다」). 정리 중인 교체 목소리는 이 갈래가 아니라 "아직 준비 중이에요" 로
  따로 말한다.
  - **정리 중인 교체 목소리는 목소리 줄이 미리 말한다**(2026-11-16 오너: "준비가 안 되었으면 안 보여 주거나 회색 처리해서
    준비 중을 띄우면 된다"). 그 목소리는 고르기 목록에 없으므로(11-15), 그 목소리를 쓰던 알람을 열면 줄의 값이 **이름 그대로
    흐린 '○○ · 준비 중'** 이다 — 예전에는 안드로이드가 목록의 첫 목소리를, iOS 가 '고르기' 를 보여 줘서 고른 적 없는 것처럼
    보였고 저장을 눌러야 알았다. 저장은 그대로 막는다(새 알람이 정리에 휩쓸리지 않게). 안드로이드 `VoiceAudioCard` 의
    `settlingSelectedName`·`EditorChevronRow.valueMuted`, iOS `AlarmEditorSheet.settlingSelectedVoiceName`·`AlarmSettingRow.subtitleMuted`.
  - **고른 목소리가 고르기 목록에 없으면 줄 값은 '목소리 선택' 이다**(2026-11-22 오너 "기본으로 항상 골라져 있는 거 아냐?").
    안드로이드는 목록의 첫 목소리 이름으로 떨어뜨려, 지운·쓸 수 없는 목소리를 쓰던 알람이 '시우' 가 골라진 것처럼 보였는데 저장하면
    "목소리를 골라주세요" 가 떴다. iOS 는 '고르기' 였다 — 두 앱 모두 '목소리 선택'(안드로이드 `editor_voice_select`). 새 알람은 직전에
    쓴 목소리 → 내 목소리 → 기본 목소리 순으로 저절로 고르고 기본 목소리 4종은 앱에 들어 있어, 아무것도 안 골라진 상태는 내 목소리를
    목록을 받아 오는 동안뿐이다(그때 저장을 누르면 "목소리를 골라주세요 / 알람을 읽어 줄 목소리를 먼저 골라 주세요.").
  - **테마를 골랐어도 막는다.** 테마 클립은 그 목소리의 클립이라 목소리가 사라지면 받을 수 없다
    (서버 오디오 라우트가 삭제·접근 불가 목소리를 거절한다). 판정은 테마 갈래보다 **먼저** 한다 —
    안드로이드 `editorSaveBlockReason` 이 `usableTtsProfileIds` 를 테마 갈래 앞에서 보는 것과 같다.
  - 삭제·미준비 목소리는 기존 알람의 음원을 그대로 쓸 수 있으면(시각만 고치는 재저장) 막지 않는다.
  - ⚠ **무료 플랜 잠금은 음원이 있어도, 테마를 골랐어도 막는다.** 판정은 고른 목소리가 기본
    목소리인가 하나다. 막는 곳은 **앱**이다 — 안드로이드는 편집기 판정 뒤의 `voiceAlarmAllowed`
    (`usesFreeSystemVoiceAlarm` — 테마와 무관하게 `isSystemVoiceId` 부터 본다)가 막는다. (2026-10-29 전에는 서버
    `PATCH /alarm` 도 저장된 값 그대로의 유료 목소리를 403 `VOICE_FEATURE_REQUIRES_PAID_PLAN` 으로 거절했다 — 서버 알람
    사본과 함께 없어졌다, [alarm-lifecycle.md](alarm-lifecycle.md) 「서버에는 알람이 없다」. 유료 목소리 음원의 **재생**은
    지금도 오디오 라우트가 막는다.)
- **세부 설정 카드의 행 순서는 알람음 → 진동**이다(2026-09-29 지시, 안드로이드). 알람음 행은
  재생 방식이 '알람' 일 때만 있으므로, 행 사이 구분선은 **알람음 행에 붙어** 함께 나타나고
  사라진다. iOS 에는 진동 행이 없다(AlarmKit 이 진동을 소유한다 — 「의도된 차이」).
- **진동 값은 안드로이드 목록 18종이다**(2026-10-12). 1.3 앱은 알람을 서버로 올리지 않는다(2026-10-29 — 서버에는 알람이
  없다). 서버에는 진동 목록이 없다 — 옛 앱(1.2.x)의 올리기를 검사하던 `VIBRATION_PATTERNS` 는 그 라우트와 함께 지웠다(1.3 강제
  업데이트 뒤). (2026-10-12 전에는 서버가 `default`·`strong`·`none` 셋만 받아 그 밖의 패턴을
  고른 알람이 동기화마다 400 이었다(ALARMTALK-ANDROID-14) — 알람은 폰에서 울렸지만 서버 사본이 갱신되지 않았다.) iOS 는 진동
  화면이 없지만 같은 18종 enum 으로 읽고 편집기 저장 때 그 값으로 다시 적는다 — enum 에 없는 값은 '기본' 으로 덮인다. 그래서
  패턴을 더하면 **두 곳**(안드로이드·iOS)을 같이 고친다 — `scripts/check-vibration-patterns.py`(CI lint)가 두 목록을
  비교한다.

## 5-1. 편집기 틀 — 여백과 아래 버튼은 **두 앱이 같다** (2026-11-15)

오너: "통일할건 통일해봐봐". 그전에는 iOS 만 여백 20·섹션 사이 16·시스템 캡슐 버튼이었다.

- 본문: 좌우 **16**, 위 **20**(휠 위 — iOS 는 2026-11-22 전 12), 섹션 사이 **20**, 아래 **24**(안드로이드 `editorHorizontalPadding`·
  `spacedBy(20.dp)`·`editorBottomPadding`).
- 아래 고정 바: 위에 1 굵기 구분선(`outlineVariant`), 좌우 16·위 10, 버튼 사이 **12**. 버튼은 높이 **40**, 모서리
  **18**(`WakerButtonShape`). '취소' 는 테두리(`outline`)만 있고 글자는 `primary`, '저장' 은 `primary` 채움에
  `onPrimary` 글자. 저장 중에는 둘 다 잠기고 저장 버튼은 잠긴 색(`surfaceVariant`/`onSurfaceVariant`)이다. 그때 저장 버튼의
  글자는 **'저장 중' 하나**다 — 음성을 만드는 동안에도 같다(안드로이드 `editor_saving`. iOS 는 2026-11-22 전 '음성 만드는 중…'·
  '저장 중…' 둘이었다 — 덧붙인 말이 길면 라벨이 줄어든다). iOS 는 눌리는 영역만 44 로 둔다(그려지는 버튼은 40).
- 배경: 두 앱 모두 밤하늘 그라데이션(`homeGradientBrush` / `homeGradientBackground`). 2026-11-15 두 기기 화면 대조 전까지는
  안드로이드 편집기만 칠하지 않아 단색이었다 — 같은 알파 0.18 의 휠 이웃 숫자가 두 앱에서 다른 색으로 보인 까닭 중 하나다.
- 카드와 재생 방식 칸의 테두리는 **카드 테두리**(`wakerCardBorder` / `cardBorder`, 다크 #5A6A9C — 홈 카드와 같은 선),
  재생 방식 칸 바탕은 surfaceVariant 55%. 카드 안 구분선·요일 칩 테두리는 `outlineVariant` 그대로다.
- 섹션 제목('재생 방식'·'세부 설정')은 titleSmall · SemiBold · `onSurfaceVariant`. 반복 요약(카드 첫 줄)은
  titleMedium · SemiBold · `onSurface`. 하위 화면 안의 구역 제목(알람음 화면의 구역들·문구 화면의 '응원 문구' 등)도 같은 한 벌이다(`EditorSectionTitle` —
  안드로이드 `SnoozeOptionSection` 의 제목은 2026-11-22 전 Bold · `onSurface` 였다).
- 반복 요약 표기: '매일' / '매주 월, 수'(요일은 ', ' 로 잇는다) / '내일 · 11월 16일 (월)'(괄호 앞을 띄운다 — 홈 목록과
  같은 꼴). 2026-11-15 전까지 iOS 는 '매주: 월 수', 안드로이드 편집기는 '16일(월)' 이었다.
- 편집기 안의 하위 화면(알람음·진동·문구·목소리 크기)도 같은 그라데이션이다 — 안드로이드 pane 은 편집기 위로 밀려
  들어오므로 불투명해야 하는데, 그라데이션도 불투명하다(그전에는 단색 `background`). 본문은 상단바 아래 **24** 에서 시작하고
  좌우 20·구역 사이 16 이다(2026-11-22 — iOS 는 그전 위 16, 안드로이드 알람음 화면은 좌우 16·구역 사이 8 이었다).
- 하나를 고르는 목록 행(문구 종류·알람음·진동 등)은 **고르는 표시가 글자 왼쪽**이다(안드로이드 `SnoozeRadioRow` ·
  iOS `RadioRow`). 그전에는 iOS 만 오른쪽 체크였다. 행 높이는 최소 **56**(위아래 8 포함) — 2026-11-22 전 iOS 는 50 이었다.
  iOS 알람음 목록은 2026-11-22 까지 이 규칙 밖이었다(이름 오른쪽 체크·높이 52) — 이제 같은 표시(`RadioMark`)가 글자 왼쪽이고,
  미리듣기 버튼은 그대로 행 끝이다(고를 때 표시가 켜져도 재생 버튼이 손가락 밑에서 움직이지 않는다).
  행은 좌우 여백 14 를 스스로 갖고, 행 사이 구분선은 **글자 시작선(44)부터 카드 끝까지**다(안드로이드 `SnoozeOptionDivider`). 문구
  화면의 카드(목록·상세·응원)는 모서리 **18**(`WakerPanelShape`)이다 — iOS 는 2026-11-22 전 22 · 카드 좌우 16 · 구분선은 카드 안쪽
  폭이었다.
- **문구 화면의 상세 카드**(목록 아래 — 등록한 값을 바꾸는 유일한 길 `변경하기`): 제목은 `지역`·`운세 정보`·`직접 입력 문구`
  다. 값이 비면 지역은 `아직 고르지 않았어요`, 운세는 `아직 입력하지 않았어요` 이고, 운세는 셋(성별·생년월일·태어난 시간)이 다
  있을 때만 `성별 · 날짜 · 시간` 순으로 줄여 보인다 — 하나라도 비면 운세 문구가 울리지 않으므로 다 넣은 것처럼 보이지 않게
  한다. 직접 입력이 비면 카드를 그리지 않는다(고르는 순간 입력창이 뜨고, 취소하면 종류가 되돌아간다). 2026-11-22 전 iOS 는
  제목 '문구'·빈 값 '아직 정하지 않았어요' 였고, 운세는 날짜만 있어도 `날짜 · 시간 · 성별` 로 줄였다. 안드로이드
  `RandomPromptDetailRow`(`fortuneInfoSummary`), iOS `PromptDetailCard`(`MessageSettingsPane` 의 `fortuneSummary`·`weatherSummary`).
- **운세 입력의 드롭다운(연·월·일·태어난 시간)은 지금 고른 값을 표시한다** — 안드로이드는 그 항목을 강조색·굵게, iOS 는 시스템 메뉴의
  체크 표시다(시스템 메뉴는 항목 색을 바꿀 수 없다 — 같은 사실을 그 플랫폼 문법으로 말한다). iOS 는 2026-11-22 전 표시가 없었다.
  안드로이드 `ui/editor/AlarmFortuneSettings.kt` 의 `FortuneUnitDropdown`, iOS `FortunePromptInputFields.menuOption`.
- **묶음 안 간격**(2026-11-22 두 앱 대조): '재생 방식' 제목 → 세그먼트 **10**, 세그먼트 → 목소리 카드 → 문구 카드 **12**,
  '세부 설정' 제목 → 카드 **10**. 바깥 섹션 사이 20 은 묶음 **사이**에만 쓴다 — iOS 는 묶음의 조각을 바깥 `VStack(spacing: 20)`
  에 낱개로 흘려 모두 20 으로 벌어져 있었다(`alarmModeSection`·`detailSettingsSection`).
- **요일 카드 여백은 18**(사방). 다른 편집기 카드는 좌우 16 이다. 2026-11-22 전 iOS 요일 카드는 위아래 14·좌우 16 이었다.
- **목소리 고르기 시트**: 행은 구분선만 두고 붙어 있다(행 사이에 시트 간격 14 를 끼우지 않는다 — 안드로이드는 `WakerSheetOptionGroup`
  안에 둔다). 행 끝 버튼은 **스피커 ↔ 정지, 주 색**이다(목소리 탭 목록과 같은 '들어보기'. 2026-11-22 전 안드로이드 시트만 검정 ▶).
  행 높이는 안드로이드 69·iOS 64 로 남는다 — 그 버튼의 최소 누르는 영역이 OS 마다 48 / 44 라서다.
- **목소리 크기** 화면의 값('100%')은 회색 굵은 글씨(`onSurfaceVariant` · SemiBold). 2026-11-22 전 iOS 만 강조색 보통 글씨였다.
  막대는 두 앱 같은 `WakerStepSlider`(트랙 4 · 흰 동그라미 손잡이 20 · 옅은 그림자 · 손잡이 반지름만큼 들여 그림). iOS 는 시스템
  `Slider` 였는데 iOS 26 손잡이가 넓적한 흰 알약이라 100% 에서 막대 끝에 얼룩처럼 붙었다(2026-11-22 오너) — 손잡이 모양을 바꿀 수
  없어 직접 그린 막대로 바꿨다('톤 조절' 막대와 같은 부품).

## 6. 저장 버튼 — 파일을 읽는 확인은 **메인 밖에서, 저장 잠금 안에서** (안드로이드, 2026-10-11)

저장 버튼의 규칙(버튼은 '저장 중' 일 때만 잠그고, 저장할 수 없는 사유는 누르면 알럿으로 말한다 —
`CLAUDE.md` 「저장 뒤 검은 화면」)은 그대로다. 바뀐 것은 **파일을 읽는 확인이 어디서 도는가**다.

- **같은 문구의 오디오가 폰에 있는가**(직접 입력 재사용 — [voice-and-message.md](voice-and-message.md)
  §8 「저장할 때의 순서」의 ①)는 저장을 누른 뒤 **IO 에서** 찾는다 — 별칭 `.meta` 읽기 · 파일 찾기 ·
  길이 재기. 예전에는 누르는 순간 메인 스레드에서 했다(2026-10-10 Sentry 조사).
- **찾는 동안이 곧 '저장 중' 이다.** 버튼이 잠기고(스피너) 그동안 들어온 두 번째 탭은 **버린다** —
  쌓아 두면 같은 알람이 두 번 저장되고 완료 콜백이 두 번 팝해 검은 화면이 된다. 찾았으면 서버를 부르지
  않고 곧바로 저장하고(뷰모델의 '저장 중' 으로 이어진다 — 잠금이 풀리는 틈이 없다), 못 찾았으면 다음
  단계로 간다. 찾다 실패하면 '없다' 로 보고 다음 단계로 간다.
- ⚠ **저장을 누른 뒤 바꾼 것은 그 값으로 저장한다**(2026-10-29 오너 "저장을 누르면 바뀐걸로 되어야"). 잠기는 것은
  저장·취소 버튼뿐이라 찾거나(로컬 확인) 만드는(생성·테마 클립 받기) 몇 초 동안 시각·문구·목소리를 고칠 수 있다.
  결과를 그대로 이으면 누른 순간의 값으로 만든 오디오가 바뀐 상태와 섞이거나(예전 생성 갈래는 누른 순간의 목소리·
  문구로 **덮어** 저장했다) 바꾼 것이 사라진다. 그래서 누른 순간의 초안과 지금 초안이 같을 때만 잇고, 다르면 결과를
  잇지 않은 채 **잠금이 풀린 뒤 지금 화면 값으로 저장을 다시 돈다**(`resaveAfterChange`). 만든 결과는 폰에 남아(입력
  키 화살표) 같은 입력이면 다시 써서 더 세지 않는다. 예전 로컬 확인 갈래(Codex #879)는 다르면 버리고 다시 누르기를
  기다렸다. 시각을 바꿔도 만드는 중인 음성을 **취소하지 않는다** — 끝난 뒤 바뀐 것을 보고 새 시각으로 다시 저장한다
  (취소하면 서버가 이미 센 생성을 잃고 다시 눌러야 했다).
- **초안이 뷰모델로 넘어간 뒤(마지막 저장)에는 편집기 입력을 막는다** — 그때 바꾼 것은 저장되지 않은 채 편집기만
  닫힌다(날씨 알람은 조건을 푸느라 몇 초 걸린다). 입력 중이던 칸도 닫는다.
- **iOS 도 같다**(2026-10-29 두 앱 비교). `AlarmEditorSheet.saveFlow` 가 누른 순간의 입력(`EditorSaveInputs` — 초안 +
  목소리·문구·테마·날씨·운세·녹음)을 잡아 두고, 음원을 준비한 뒤 알람 행을 만들기 직전에 지금 값과 견준다. 다르면 지금
  값으로 한 번 더 돈다 — 목소리·문구 쪽이 바뀌었으면 준비한 음원을 버리고, 시각·요일만 바뀌었으면 음원은 그대로 쓰고 시각만
  다시 잰다. 다시 도는 것은 두 번까지이고, 행을 만든 뒤(날씨 조회·AlarmKit 예약)에는 편집을 막는다(`committingSave`). 예전
  iOS 는 누른 순간의 목소리·문구로 만든 음원을 그대로 저장했고, 날짜 알람은 옛 시각으로 예약됐다.
- **오프라인 판정(`OFFLINE_NEW_MESSAGE`)도 그 확인으로 한다** — §8 의 ②. 저장 사유를 세는 자리는 더 이상
  파일을 읽지 않는다. 예전에는 오프라인 + 직접 입력이면 화면이 다시 그려질 때마다 같은 파일을 읽었다.
  그래서 이 알럿은 이제 저장 흐름 안에서, 권한 확인 **뒤에** 뜬다 — 문구와 판정식(직접 입력 +
  오프라인 + 폰에 없음)은 같다.
- 나머지 사유(목소리·날씨·운세·빈 직접 입력·클립 과도기)는 메모리 값만 보므로 그대로 누르는 순간 판정한다.

## 7. 알람을 켜면 화면 아래에 "N 후에 울려요" 를 잠깐 띄운다 (2026-11-09)

오너 요청: "알람 설정하면 하단에 잠시 몇 분 후에 알림이 울려요 이런 건 있으면 좋겠어". 휴대폰 기본 시계 앱처럼, 알람을 켠 순간
**그 알람이** 얼마 뒤에 우는지 아래쪽에 잠깐 보여 준다.

- **언제**: ① 편집기에서 저장에 성공했고 저장된 알람이 켜져 있을 때(새 알람·기존 알람 모두. 같은 시각 교체는 충돌 정리까지 끝났을 때만 —
  예약이 실패했거나 정리가 실패해 롤백했으면 띄우지 않는다) ② 알람 목록에서 스위치로 알람을 **켰을 때**
  (실제로 반영된 뒤 — iOS 는 연타를 합친 마지막 값이 켜짐일 때 한 번. 켜져 있던 알람을 껐다 도로 켜 보낸 것이 없어도 한 번).
  끄기·삭제·여러 개 삭제·다시 울림에는 띄우지 않는다.
- **거둔다**: 안내가 떠 있는 동안 **그 알람을** 끄거나 지우면(여러 개 삭제 포함) 곧바로 거둔다. 다른 알람의 안내는 둔다. 끄기가 실패해
  알람이 켜진 채면 그대로 둔다 — 그 알람은 그대로 운다. 남기면 꺼진 알람을 두고 "N 후에 울려요" 라고 말해, 방금 끈 사람이 안 꺼졌나 하고
  도로 켠다.
- **하단 탭이 있는 화면에서만**: 편집기·설정·이용권 같은 하위 화면으로 옮기면 걷고 버린다(돌아와도 다시 띄우지 않는다) — 하위 화면 위에
  남으면 어느 알람의 것인지 표시가 없어 지금 고치는 알람의 시각처럼 읽힌다. 하위 화면에 있는 동안 켠 것(저장 직후 편집기가 닫히는 사이
  포함)은 탭으로 돌아온 뒤 **그때의 남은 시간**으로 띄운다. 그사이 그 알람을 껐거나 지웠으면 띄우지 않는다.
- **생긴 지 5초 넘게 못 떴으면 버린다**(2026-11-09 출시 전 검토로 iOS 를 안드로이드에 맞췄다). 정상 경로(목록 스위치, 저장 뒤 편집기가
  닫히는 전환)는 곧바로 뜨므로, 그만큼 늦었다는 것은 하위 화면에 오래 머물렀거나 앱이 멈춰 있었다는 뜻이다 — 그때 뜨면 맥락 없이 옛 알람의
  남은 시간을 말한다(예: 켜고 곧바로 편집기에 들어가 3분 머물다 저장하지 않고 나옴). 안드로이드 `ringInAction`
  (`RING_IN_NOTICE_FRESH_MILLIS`), iOS `RingInNoticePresenter.freshInterval`.
- **앱이 백그라운드면 띄우지 않고, 백그라운드로 가면 떠 있던 것·기다리던 것을 버린다**(iOS). 목록 스위치의 적용은 잠근 뒤에도 잠시 돈다
  (`AlarmToggleCoalescer` 의 백그라운드 보호 — 켜고 곧바로 잠가도 예약이 걸리게). 안드로이드는 멈춘 동안 효과가 돌지 않아 위 5초 규칙이
  같은 일을 한다.
- **무엇을**: 홈 헤드라인과 **같은 문장·같은 계산**이다 — 안드로이드 `hs_status_ring_in` + `remainingDurationLabel`, iOS
  `NextAlarmHeadline.remainingLabel` + "%@ 후에 울려요.". 기준은 **방금 켠 그 알람의 예약 시각**이다(전체의 다음 알람이 아니다).
  올림이라 1분 미만도 "1분 후에 울려요." 다.
- **어디에·얼마나**: 화면 아래(하단 탭 위, ＋버튼 위) 가운데에 약 3초. **두 앱 모두 글자 폭만큼의 캡슐이고 아이콘이 없다**(2026-11-09
  오너 — iOS 모양으로 맞추고 앞의 ⓘ 는 뺐다. 안드로이드는 그전까지 아이콘 달린 스낵바였다). 보조 컨테이너 색·`labelLarge`.
  누르거나 화면을 옮겨도 막지 않는다. 스크린 리더에는 같은 문장을 알린다.
  **움직임도 같다** — Material 스낵바의 것(0.8 배에서 커지며 0.15 초에 나타나고 0.075 초 만에 줄며 흐려진다, `FastOutSlowInEasing`).
  iOS 는 2026-11-22 전 12pt 올라오며 0.28 초였다(`RingInNotice.swift` 의 `transition`). 동작 줄이기를 켜면 흐려지기만 한다.
- **권한이 모자랄 때**: 안드로이드는 그래도 울리므로(CLAUDE.md 「알람 권한 3종」) 같은 문장을 띄운다. iOS 는 AlarmKit 권한이 없으면
  예약이 안 되므로 띄우지 않는다(헤드라인과 같은 판단).
- 켜기가 실패해 켜지지 않은 경우에는 띄우지 않는다.

## iOS 중복 시각 알람 교체의 실패 처리

새 알람의 저장·예약이 성공한 뒤 충돌 알람을 **차례로** 지운다(예약 취소 → 행 삭제 — 기기의 예약과 행뿐이다. 서버에는
알람이 없다, 2026-10-29). 하나라도 실패하면 거기서 멈추고 그 행과 아직 처리하지 않은 충돌을 보존하고
새 저장을 롤백한다. 이미 삭제에 성공한 앞선 충돌은 되살리지 않는다. 편집 중이던 기존
알람의 예약은 교체 정리가 끝나기 전에는 취소하지 않는다. 성공 안내·선택 기억·저장 사건은
정리 완료 뒤에만 기록한다.
충돌 삭제 중 계정이 바뀌면(자동 401 포함) 그 삭제는 실패로 보고 임시 저장을 롤백한다. 저장 당시 소유자·내용·
예약 핸들이 여전히 같은 행인지 확인해 기존 편집본/예약을 복원하거나 신규 행을 지운다.
현재 인증 여부만으로 복원을 생략하지 않는다. 동시 삭제·끄기·다른 소유자/예약으로 교체된
행은 덮어쓰지 않는다(같은 편집본인지 볼 때 동기 칸 — iOS 의 `remoteAlarmId`·`syncState` 등, 안드로이드는 Room 31→32 가 지웠다 — 은 보지 않는다).
(2026-10-29 전에는 **서버 삭제 성공을 확인한 행만** 로컬에서 지웠고, 정리 대기 중인 새 내용을 서버 push 대상에서 뺐다 —
서버 알람 사본을 지워 그 단계가 없다.)

## 의도된 차이

| 무엇 | 왜 |
| --- | --- |
| iOS 에 알람 음량 슬라이더 없음 | AlarmKit 이 OS 톤을 소유한다. 못 움직이는 컨트롤을 두면 값을 바꿔 보고 저장하고 확인하기를 반복하게 된다 |
| iOS 세부 설정에 진동 행 없음 | 같은 이유 — AlarmKit 이 알람 진동을 소유해 고른 패턴이 실제 알람에 닿지 않는다. 그래서 iOS 카드에는 알람음 행 하나뿐이고, 목소리 모드에서는 카드를 통째로 감춘다 |
| 확인 알럿의 껍데기 | iOS 는 시스템 `.alert`, 안드로이드는 그걸 흉내 낸 `IosAlertDialog`. iOS 에서 껍데기를 새로 만들면 오히려 원본에서 멀어진다 |
| 숫자 입력 확정 키 | iOS 숫자 키패드에는 완료 키가 없어 **키보드 툴바**로, 안드로이드는 IME 의 **Done** 으로 |
| 타임휠 **정착 곡선·튕김 판정** | **곡선**: 안드로이드 `TimeWheelEasing = (0.3, 0.6, 0.3, 1)`(`ui/editor/DraggableTimeWheelColumn.kt`) / iOS `TimeWheelSettle.ease` 의 `(0.16, 1, 0.3, 1)`. **튕김**: 안드로이드는 **px/s** 를 받아 최소 `칸높이 × 4.2/s`·칸수 `(속도/칸높이) × 0.09`(`flingStepsFor`), iOS 는 SwiftUI 가 주는 **남은 이동 거리**를 받아 최소 `칸높이 × 0.63`·칸수 `(거리/칸높이) × 0.8`(`TimeWheelPicker.snapStep`). 저사양 실기(SM-A325N) 프레임 예산에 맞춰 2026-08-15 에 **안드로이드만** 0.12 → 0.09 로 낮췄다. 같은 기기 조건도 아니고 들어오는 양 자체가 다른 값이라 **맞추지 않는다** — 한쪽 숫자를 그대로 옮기면 안 된다 |
| 하위 화면(문구·목소리 크기·알람음)의 **뒤로가기** | iOS 는 시스템 내비게이션 바(iOS 26 은 둥근 유리 단추)를 그대로 쓴다 — 가장자리 밀어 뒤로가기가 딸려 온다. 안드로이드는 화살표만 있는 `WakerBackButton` 이다(2026-11-15 "동그라미 빼고"). 우리 단추로 바꾸면 iOS 의 밀어 뒤로가기를 잃는다 |
| 알럿을 **바깥 탭으로 닫기** | iOS 는 **안 된다** — 시스템 알럿은 명시적 선택을 요구하고 그 동작을 바꾸는 공개 API 가 없다. 안드로이드는 닫힌다(플랫폼 관례). 2026-08-11 에 확인하고 **각자 표준을 따르기로 정했다** — 맞추려면 iOS 시스템 알럿을 버리고 직접 그려야 하는데, 그건 우리가 맞춰 온 원본을 버리는 것이다 |

## 구현 지도

| 규칙 | Android | iOS |
| --- | --- | --- |
| 타임휠 전체 | `ui/editor/AlarmTimePicker.kt` | `Views/Editor/TimeWheelPicker.swift` |
| 켜면 "N 후에 울려요" 하단 안내(§7) | 저장 성공·목록 켜기 → 하단 캡슐(`RingInCapsule` — `ringInSnackbarHostState` 에 실어 띄운다, 문장은 `remainingDurationLabel`·`hs_status_ring_in`) | 저장 성공(`runAlarmSaveSteps` 가 `.completed` 일 때만 — `RingInNoticePresenter.present(after:)`)·목록 켜기(`AlarmToggleCoalescer` 의 `settled` → `listToggleSettled`) → 하단 캡슐(`Views/Alarms/RingInNotice.swift`, 문장은 `NextAlarmHeadline.remainingLabel`) · 끄기·삭제는 그 알람 것만 `withdraw` · 하위 화면은 `MainTabsView` 가 `hostHidden`·`hostShown` 으로 알린다 |
| 교체 중 충돌 삭제 실패 보존·새 예약 롤백 | — | `AlarmEditorSheet.finishScheduling`·`confirmReplaceDuplicate` → `removeReplacementConflicts`(`deleteLocal` 하나 — 서버 삭제 단계는 2026-10-29 에 지웠다)·`rollbackAlarmReplacement` — 회귀 `DuplicateAlarmReplacementTests` |
| 칼럼·드래그·그 자리 입력 | `ui/editor/DraggableTimeWheelColumn.kt` | `Views/Editor/TimeWheelPicker.swift` 의 `DraggableNumberColumn` |
| 휠 색(이웃 0.18·자르기만, 페이드 없음) | `DraggableTimeWheelColumn`·`AmPmWheelColumn` 의 `clipToBounds` | `DraggableNumberColumn` 의 `.clipped()`·`slotAlpha(_:)`(`TimeWheelPicker.swift`), `AmPmWheelColumn` |
| 같은 시각 교체 확인('교체하기' = 강조) | `ui/components/DuplicateAlarmDialog.kt`(`emphasized = true`) | `Views/Editor/AlarmEditorSheet.swift` 의 `DuplicateAlarmReplaceAlert`(`.keyboardShortcut(.defaultAction)`) |
| 정착(굴러가서 멎기) | `animateWheelSettle` | `Views/Editor/TimeWheelSettle.swift` |
| 한 칸마다 햅틱 | `ui/editor/DraggableTimeWheelColumn.kt` 의 `performWheelTick` | `Views/Editor/TimeWheelPicker.swift` 의 `selectionGenerator` |
| 오전/오후 | `ui/editor/AmPmWheelColumn.kt` | `Views/Editor/TimeWheelPicker.swift` 의 `AmPmWheelColumn` |
| 재생 방식 세그먼트 | `ui/editor/AlarmEditorControls.kt` 의 `EditorSegmentedSelector` | `Views/Editor/VoicePlayModePicker.swift` |
| '알람' → '목소리' 전환(TTS 갈래 + 직전 선택 잇기) | `AlarmEditorScreen` 의 `applyAlarmOutput` → `AlarmEditorState.applyAlarmOutput` → `enterVoiceModeFromAlarmOnly` | `Views/Editor/AlarmEditorSheet+AlarmModeSection.swift` 의 재생 방식 `.onChange` → `AlarmEditorSheet.adoptLastMessageChoiceIfUnset` |
| 목소리 목록 — 기본 목소리는 이 폰에 다 받은 것만(고른 것은 남김) · '직접 녹음' 은 녹음으로 우는 알람에만(§5) | `ui/editor/VoiceAudioCard.kt` 의 `showsSystemVoiceInEditorPicker`(← `systemVoiceStillDownloading`, 진행은 `AlarmTalkApp.EditorRoute` 의 `systemVoiceDownload`)·`offersRecordingOption` ← `AlarmEditorScreen` · 회귀 `AlarmEditorStateTest` | `AlarmEditorSheet.voiceProfileOptions`(`showsSystemVoiceInPicker` ← `undownloadedSystemVoiceIDs`, `StockClipPrefetcher.isStillDownloading(voiceID:progress:)`)·`voiceOptions`(`offersRecordingOption`) · 회귀 `AlarmTalkTests/EditorVoicePickerTests.swift` |
| 쓸 수 없는 목소리 — 배너 없음, 저장 시 알럿 | `ui/editor/AlarmEditorScreen.kt` 의 `editorSaveBlockReason`(`SaveBlockReason.VOICE_UNAVAILABLE`) | `AlarmEditDraft.selectedVoiceUnusable` → `AlarmEditorSheet.saveFlow` 첫머리 |
| 저장할 수 없는 사유 — 버튼은 끄지 않고 누르면 알럿(녹음·목소리·지역·운세 정보·문구 준비 중) | `ui/editor/AlarmEditorScreen.kt` 의 `editorSaveBlockReason` → `saveBlockAlertStrings` | `AlarmEditorSheet.editorSaveBlockReason` → `saveFlow` 의 알럿 · 문구 `AlarmEditDraft.swift` 의 `EditorSaveBlockReason`(iOS 는 2026-10-29 까지 이 사유로 버튼을 회색으로 껐다) |
| 저장 버튼의 로컬 확인 — IO 에서 · 찾는 동안은 '저장 중'(두 번째 탭은 버림) · 오프라인 판정도 그 확인으로(§6) | `ui/editor/ManualAudioReuseGate.kt` 의 `ManualAudioReuseGate`(`request` · `inFlight` — 편집기의 `busy` 가 함께 본다) ← `AlarmEditorScreen` 의 `saveEditor`(찾으면 `onSave(editor.toDraft())`, 못 찾으면 오프라인 알럿 또는 `startGeneration` · 그 사이 편집기가 바뀌었으면 `resaveAfterChange`) · 찾기 `data/AlarmAudioStore.kt` 의 `findReusableTtsAudio` · 알럿 문자열 `saveBlockAlertStrings`(저장 버튼과 저장 흐름이 함께 쓴다) | — |
| 세부 설정 행 순서(알람음 → 진동) | `ui/editor/AlarmSettingsCard.kt` 의 `AlarmSettingsCard` | 알람음 행 하나(`AlarmEditorSheet.detailSettingsSection`) |
| 진동 값 18종(서버에는 목록이 없다, 두 목록 비교 `scripts/check-vibration-patterns.py`) | `data/AlarmConstants.kt` 의 `VibrationPatterns.all`(서버로 보내지 않는다 — 2026-10-29) | `AlarmEnums.swift` 의 `VibrationPattern`(18종 — 화면은 없다) ← `LocalAlarmRecord.vibrationPatternEnum`(모르는 값은 `.default`) → `AlarmEditorSheet` 저장이 `rawValue` 로 적는다 |
| 음성 출력(크기·반복) | `ui/editor/VoiceAudioCard.kt` 의 `VoiceVolumeSelector` | `Views/Editor/AlarmSettingsPanes.swift` 의 `VoiceOutputSettingsPane` |
| 목록 바텀시트 | `ui/components/WakerModal.kt` 의 `WakerSelectionSheet` | `Views/Common/BottomSheetHost.swift` + `Views/Common/SelectionSheet.swift` |
| 폼 시트 | `ui/components/WakerModal.kt` 의 `WakerFormSheet` | `Views/Common/FormSheet.swift` |
| 폼의 확정은 언제나 눌린다(빈 필수 칸은 제목에 `· 필수 입력`) · 운세 정보 폼은 설정·문구 화면이 같은 껍데기(§4) | `ui/editor/AlarmFortuneSettings.kt` 의 `FortuneInfoDialog`(`submitted` · `editorp_fortune_required_suffix`) ← `WakerFormSheet` | `Views/Common/FormSheet.swift` 의 `formSheet` + `Views/Common/FortunePromptInputFields.swift`(`submitted:`) ← `MessageSettingsPane` 의 `saveFortuneSheet` · `SettingsView` 의 `saveFortuneDraft` |
| 문구 화면 상세 카드 — 제목·빈 값·운세는 셋 다 있을 때만 요약·빈 직접 입력은 카드 없음(§5-1) | `ui/editor/AlarmRandomPromptSettings.kt` 의 `RandomPromptDetailRow`·`ui/editor/AlarmFortuneSettings.kt` 의 `fortuneInfoSummary` | `Views/Common/PromptDetailCard.swift` ← `MessageSettingsPane` 의 `fortuneSummary`·`weatherSummary` |
| 고르는 표시는 글자 왼쪽(알람음 목록 포함) · 행 좌우 14 · 구분선은 글자 시작선(44)부터 · 문구 화면 카드 18(§5-1) | `ui/editor/AlarmSnoozeSettings.kt` 의 `SnoozeRadioRow`·`SnoozeOptionDivider`·`SnoozeOptionSection`(제목 `EditorSectionTitle`) | `Views/Editor/AlarmSettingsPanes.swift` 의 `RadioRow`(`textInset`)·`RadioMark`·`AlarmSoundSettingsPane` · `Views/Editor/EditorCards.swift` 의 `AlarmSettingDivider(leadingInset:)`·`EditorCard(cornerRadius:)` |
| 저장 중 글자는 '저장 중' 하나(§5-1) | `ui/editor/AlarmSnoozeSettings.kt` 의 `EditorActionButtons`(`editor_saving`) | `Views/Editor/EditorCards.swift` 의 `EditorActionBar` ← `AlarmEditorSheet` 의 `savingLabel` |
| 알럿 | `ui/components/IosAlertDialog.kt` | 시스템 `.alert`(직접 그리지 않는다) |
| 시트 높이 재기 | (Compose 가 내용만큼 올린다) | `Views/Common/SheetContentHeight.swift` |

## 회귀 테스트

| 무엇 | 어디 |
| --- | --- |
| 정착 곡선·시간표·칸 경계 통과 | `AlarmTalkTests/TimeWheelSettleTests.swift` |
| 쓸 수 없는 목소리는 버튼이 아니라 저장 알럿으로 막는다 | `AlarmTalkTests/MessageContextMemoryTests.swift` 의 `testUnusableVoiceIsExplainedOnSaveInsteadOfADeadButton` |
| 교체 시 서버/로컬 삭제 순서·실패 중단·세션 없음·서버 업로드 보류 | `AlarmTalkTests/DuplicateAlarmReplacementTests.swift` |
| 튕긴 뒤에도 굴러가는가(순간이동 감지) | `AlarmTalkUITests/TimeWheelFlingUITests.swift` |
| 숫자 탭 = 모달 없이 그 자리 입력, 범위 초과는 잘림 | `AlarmTalkUITests/TimeWheelTypeInUITests.swift` |
| 스냅 방향(되돌아가지 않는가) | `AlarmTalkTests/TimeWheelSnapDirectionTests.swift` |
| 재생 방식 세그먼트 존재 | `AlarmTalkUITests/FunctionalE2EUITests.swift` |
| 알람 전용 → 목소리 = 직전 선택(없으면 기본 인사말), 빈 직접 입력은 요청 전 차단 | `AlarmEditorStateTest`(안드로이드) · `AlarmTalkTests/MessageContextMemoryTests.swift`(iOS) |
| 저장 버튼의 로컬 확인은 IO 에서 한 번 · 도는 동안의 탭은 버림 · 찾으면 서버 없이 저장 · 그 사이 편집기가 바뀌었으면 그 결과로 잇지 않고 지금 상태로 다시 저장 · 저장 사유는 파일을 읽지 않는다(§6) | `ManualAudioReuseGateTest`(안드로이드 — `aLookupResultIsNotUsedWhenTheEditorChangedMeanwhile`), `EditorResaveAfterChangeWiringTest` |
| 선택 시트에 '닫기' 가 없는가 | `AlarmTalkUITests/VoiceSheetScreenshotUITests.swift` |
| 켜면 "N 후에 울려요"(§7) — 헤드라인과 같은 문장·그 알람의 예약 시각, 권한·꺼짐·지난 시각은 띄우지 않음, 끄기·삭제는 그 알람 안내만 거둠, 하위 화면에서는 걷고 가려진 동안 켠 것은 돌아오면 그때의 행으로, 편집기는 끝까지 성공했을 때만 | iOS `AlarmTalkTests/RingInNoticeTests.swift` · 저장의 걸음(충돌은 예약 뒤에만) `AlarmTalkTests/DuplicateAlarmReplacementTests.swift` 의 `test_saveStepsClearConflictsOnlyAfterSchedulingSucceeds` |
| 목록 연타 — 다 합쳐 반영한 뒤 한 번만 알림, 켬으로 끝나면 보낸 것이 없어도 알림, 끔으로 끝나고 보낸 것이 없으면 알리지 않음(§7) | iOS `AlarmTalkTests/AlarmToggleCoalescerTests.swift` 의 「다 합쳐 반영한 뒤 한 번 알린다」 묶음 |

⚠ **계산부 테스트만으로는 부족하다.** 식이 맞는지만 보고 **연결돼 있는지**는 보지 못한다 —
N칸을 즉시 대입하던 옛 코드도 계산부 테스트는 통과한다. 그래서 UI 테스트가 손을 뗀
**직후**와 **잠시 뒤**의 값을 비교한다.
