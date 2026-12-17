# 알람이 울릴 때

> **단일 출처.** 구현이 이것과 다르면 구현이 틀린 것이다. → [README](README.md)

## 1. 무엇이 뜨는가 — **잠겨 있으면 전체 울림 화면, 앱이 보이면 전체 울림 화면, 다른 앱을 쓰는 중이면 배너**

세 상태를 **OS 가** 가른다(안드로이드 14+). 우리가 고를 수 있는 것은 "어느 알림을 올리는가"
뿐이고, 판정을 앱이 다시 조립하지 않는다.

| 기기 상태 | 화면 | 누가 여나 |
| --- | --- | --- |
| 잠김·화면 꺼짐 | **전체 울림 화면** | 시스템 — HIGH 채널 알림의 **전체화면 인텐트** |
| 잠금 해제, **우리 앱이 보임** | **전체 울림 화면** | 우리 — 서비스의 `startActivity` (앱에 보이는 액티비티가 있어 허용됨) |
| 잠금 해제, **다른 앱·홈** | **배너**(끄기·다시 울림 액션, 탭하면 전체 화면) | 시스템 — 같은 알림의 배너. 전체화면은 OS 가 금지한다 |

⚠ **2026-09-09 의 "언제나 직접 띄운다" 는 전제가 틀렸다 — 되살리지 말 것**(2026-09-22 실기기
반증, 양 테스트폰). 그 설계는 서비스의 `startActivity` 가 언제나 통한다고 믿었지만,
Android 14+ 는 **앱에 보이는 액티비티가 없으면** 그 호출을 예외 없이 조용히 막는다.
S23 Ultra(Android 16) logcat 원문: `Background activity launch blocked! … callingUidProcState:
FOREGROUND_SERVICE … isPendingIntent: false … START … (BAL_BLOCK) result code=102`.
잠금 화면에서는 **소리만 나고 화면이 없었다**(09:52 알람 → 화면은 사용자가 잠금을 푼 09:52:12
에야 떴다, OS `usagestats` 기록). 잠긴 기기에서 화면을 여는 **유일한 공식 경로**는 HIGH
채널 알림의 전체화면 인텐트다.

⚠ **"직접 띄워 보고 안 뜨면 같은 알림을 승격" 도 되살리지 말 것.** 같은 알림 id 를 HIGH 채널로
**갱신**하는 승격은 전체화면을 한 번도 열지 못했다 — SystemUI 는 **새로 추가된 알림**에만
전체화면 인텐트를 검사하고, 갱신은 배너 재판정만 한다. 그래서 알림은 **처음부터** 갈래를 정해
올린다(`RingingNotificationFactory.initialVariant`, 판정 하나: 앱에 보이는 액티비티가 있는가).
그 판정은 `VisibleActivityTracker`(`onActivityStarted/Stopped` 를 지연 없이 센다)로 한다 —
`ProcessLifecycleOwner` 는 마지막 액티비티가 멈춘 뒤 **700ms** 동안 STARTED 를 유지해, 알람
직전에 홈·전원을 누른 경우 '보인다' 로 잘못 읽는다(코덱스 리뷰 #788). 그래도 판정과 시작 사이의
창에서 화면이 안 떴으면 2.5초 뒤 **다른 id(1002)의 새 알림**으로 전체화면 인텐트를 올린다 —
새 항목이라 시스템이 검사한다. 화면이 뜨거나 알람이 끝나면 그 알림은 지운다.

- **ALERTING**(기본): `voice_alarm_ringing_v5` — `IMPORTANCE_HIGH`, 무음(소리는 서비스가 낸다),
  전체화면 인텐트 있음, `ONLY_ALERT_ONCE` 없음. 잠기면 전체화면, 다른 앱이면 배너.
- **QUIET**(앱이 보일 때): `voice_alarm_ringing_quiet_v1` — `IMPORTANCE_LOW`, 전체화면 인텐트
  없음. 우리가 직접 띄우니 배너가 그 위에 겹치면 안 된다(2026-09-09 "배너를 없애 달라" 는
  **이 경우**의 지시였다).
- **FALLBACK**: 포그라운드 서비스를 못 띄웠을 때 — 채널이 소리를 내고 전체화면 인텐트를 싣는다.

⚠ **울림 화면을 여는 인텐트에 `FLAG_ACTIVITY_CLEAR_TASK` 를 넣지 말 것.** 시스템(전체화면)과
우리(`startActivity`)가 같은 화면을 연달아 열면 CLEAR_TASK 가 먼저 뜬 인스턴스를 **파괴**하고,
그 `onStop` 이 '벗어났다' 로 읽혀 **알람이 2초 만에 스스로 꺼졌다**(2026-09-09 SM-A325N,
logcat `START` 두 번 → `Task.removeActivities` → `Left ringing screen; dismissing`). 그때는
전체화면 인텐트를 떼는 것으로 피했고 그 대가가 위의 잠금 화면 미표시였다. 근본 원인은
CLEAR_TASK 다 — 이제 `singleTask` + `onNewIntent` 로 두 번째 열기가 같은 인스턴스로 들어간다
(2026-09-22 A32 재확인: `START` 두 번, 인스턴스 하나, 자동 해제 없음). `superseded` 그물은
그대로 둔다.

**대신 잃는 것**: 다른 앱을 쓰는 중에는 전체 화면이 아니라 배너다. OS 가 정한 것이라 우리가
바꿀 수 없다(`SYSTEM_ALERT_WINDOW` 는 쓰지 않는다). 배너에는 끄기·다시 울림이 있고, 탭하면
전체 화면이 열린다.

**iOS 에는 이 갈래가 없다** — 울릴 때 우리가 띄우는 알림이 아예 없고, 화면은 AlarmKit 이 소유한다. 잠기면 전체 알림, 쓰는 중이면 시스템
배너다 — 같은 결론을 OS 가 낸다.

## 2. 어떻게 꺼지는가

| 사용자 행동 | 결과 |
| --- | --- |
| 알림의 '해제' 누름 | 알람 종료 |
| 알림의 '다시 울리기' 누름 | 다시 울림 — **언제나 붙인다**(조건을 만들면 울림 화면과 어긋난다) |
| **알림을 스와이프로 지움** | **알람 종료** (소리·진동 함께 멈춤) |
| 전체 울림 화면에서 해제 | 알람 종료 |
| **전원 버튼**(= 화면이 꺼짐) | 알람 종료 — **잠금 여부와 무관하다** |
| **전화 수신·통화** | 알람 종료 |
| 홈·최근앱(사용자가 스스로 나감) | 알람 종료 |
| 다른 앱이 치고 들어옴(사이드키 단축키 등) | **끄지 않는다** — 계속 울린다 |

⚠ **아무도 알람을 멈춰 주지 않는다.** 울림에는 타임아웃이 없다 — `RingingService` 는
사용자가 끄거나 화면을 벗어날 때까지 계속 운다. 자동으로 멎는 유일한 경우는 그 알람을
지우거나 끄는 것이다(`AlarmRepository.stopRingingIfThisAlarm`). **'N분 뒤 자동 종료' 를
넣지 말 것** — 못 일어난 사람의 알람이 혼자 꺼진다.

⚠ **'벗어남' 을 잡는 지점은 하나다: `Activity.onStop`.** 홈·최근앱·앱 전환·전화 수신·전원
버튼이 전부 그 하나로 온다. 전원 버튼을 따로 잡으려 하지 말 것 — `KEYCODE_POWER` 는 시스템이
먼저 삼켜서 앱에 오지 않고, `ACTION_SCREEN_OFF` 를 따로 받아도 같은 사건을 두 번 세는 것이다.
(화면이 켜져 있었는지는 판정에 쓰지만, 그건 `onStop` 시점에 `PowerManager` 로 **읽는** 것이지
별도 경로가 아니다.)

⚠ **전원 버튼과 통화는 해제 경로다.** 알람이 울린다고 **전화를 못 받게 할 수는
없다** — 통화 화면이 덮으면 화면은 켜진 채 `onStop` 이 온다. 통화 판정은 `AudioManager.mode`
로 한다(`MODE_RINGTONE`/`MODE_IN_CALL`/`MODE_IN_COMMUNICATION`) — **권한이 필요 없다.**
`TelephonyManager` 의 통화 상태는 `READ_PHONE_STATE` 를 요구하는데 알람 앱이 그 권한을 들고
있을 이유가 없다.

⚠ **'스스로 나갔는가' 로 가른다.** 홈·최근앱은 `Activity.onUserLeaveHint` 가 오고,
**다른 것이 치고 들어온 경우**(사이드키가 카메라·어시스턴트를 띄우는 것 등)에는 오지 않는다.
`onStop` 만으로는 그 둘이 구분되지 않으므로 이 신호가 판정의 일부다.
사용자가 스스로 나간 것은 끄고, 밀려난 것은 끄지 않는다 — 그래야 '전원 말고도 알람을 끄는
버튼' 이 생기지 않는다.

⚠ **끄는 버튼은 전원 하나다** — 검증 근거:
- 앱은 키 이벤트를 **하나도** 받지 않는다(`onKeyDown`·`onKeyUp`·`dispatchKeyEvent` 0건).
- 오디오 포커스 리스너가 **비어 있다**(`setOnAudioFocusChangeListener { }`) — 포커스를
  잃어도 알람에 아무 일이 없다.
- `MediaSession`·`ACTION_MEDIA_BUTTON` 수신기가 **없다** — 이어폰·블루투스 버튼이 닿지 않는다.
- 볼륨키는 알람 스트림 음량만 바꾼다(관찰자가 없다).
- 전원 버튼도 키로 받는 것이 아니라 **화면이 꺼진 사실**로 읽는다(`PowerManager.isInteractive`).

| 어떻게 떠났나 | 잠긴 채였나 | 결과 |
| --- | --- | --- |
| 통화 중(화면은 켜져 있다) | 상관없음 | **끈다** — 유예 없음 |
| 화면이 켜진 채 **스스로 나감**(홈·최근앱) | 상관없음 | **끈다** — 유예 없음 |
| 화면이 켜진 채 **다른 앱이 치고 들어옴**(사이드키 단축키 등) | 상관없음 | **안 끈다** — 계속 운다 |
| 화면이 꺼짐(전원 버튼·커버) | 잠금이 풀린 적 있음 | **끈다** — 유예 없음 |
| 화면이 꺼짐 + **기기가 덮여 있음**(근접 센서) | 상관없음 | **안 끈다**(기계로 본다) |
| 화면이 꺼짐 | 잠긴 채 + 뜬 지 3초 안 | **안 끈다**(센서 없는 기기용 2차 그물) |
| 화면이 꺼짐 | 잠긴 채 + 3초 지남 | **끈다** |

⚠ **3초는 '화면이 마지막으로 보이기 시작한 때'(`onStart`)부터 잰다.** 액티비티 생성
시각으로 재면 플립커버를 열었다 닫을 때 두 번째 닫힘부터 유예를 지나 버려 **가방 속에서
알람이 꺼진다.**

⚠ **덮임 판정이 1차다.** 잠금을 안 쓰는 폰에서는 `seenUnlocked` 가 첫 프레임에 true 라
유예가 아예 안 걸리고, 배낭 덮개가 8초 열렸다 닫히면 유예를 지난다. 덮임은 시간이 아니라
**사실**이라 두 구멍을 한꺼번에 막는다. 화면이 **켜진 채** 떠난 것은 덮여 있어도 사람이 한
일이다(전화가 오면 통화 UI 가 덮지만 화면은 켜져 있다).

⚠ **끄는 버튼은 전원 하나다 — 볼륨키는 알람을 끄지 않는다**(2026-09-09 확인).
앱은 키 이벤트를 **하나도 받지 않는다**(`onKeyDown`·`dispatchKeyEvent` 없음). 볼륨키는
알람 스트림 음량만 바꾼다. 전원 버튼이 끄는 것도 키를 받아서가 아니라 *화면이 꺼짐 →
화면을 벗어남* 규칙을 타는 것이다. 사이드키 단축키로 카메라·빅스비가 화면을 덮어도
화면이 켜진 채 비자발적으로 밀려난 경우에는 **해제하지 않고 계속 울린다**.
⚠ **키를 직접 받는 코드를 넣지 말 것.** 넣는 순간 '무엇이 알람을 끄는가' 가 두 곳으로
갈라진다.

**알고 택한 대가 ①**: 사이드키 단축키로 카메라·어시스턴트가 떠도 알람은 계속 운다.
`onUserLeaveHint` 가 **사용자가 스스로 나간 것**(홈·최근앱)에만 오므로 그 둘은 구분된다 —
홈은 끄고, 밀려난 것은 끄지 않는다. 전원 말고 어떤 버튼도 실수로 알람을 끝내지 못하게
하려면 후자를 끄지 않아야 한다. 밀려났을 때는 돌아와 밀거나 알림에서 끈다.

**알고 택한 대가 ②**: 잠결에 전원 버튼을 누르면 알람이 끝난다. 끄기 슬라이더에 일부러 넣은
마찰(관성·플릭 없음)보다 쉬운 길이다. **2026-09-09 에 '다시 울림으로 바꿀까' 를 검토하고
해제로 유지하기로 정했다** — 전원 버튼으로 조용히 시킬 수 있어야 한다는 쪽을 택했다.
바꾸려면 `leavingScreenDecision` 의 `screenOff` 축이 이미 갈래를 나눠 두었으므로
그 자리에서 `dismissForLeavingScreen` 대신 `RingingService.snooze` 를 부르면 된다.

⚠ **알림으로 알람이 끝나면 울림 화면도 닫힌다.** 액티비티는 서비스 생명주기를 모르는데
이제 그 화면이 항상 떠 있으므로, 알림의 '해제'·'다시 울리기' 를 누르면 소리만 멎고 화면이
남는다. 남은 화면의 '밀어서 끄기' 를 밀면 방금 미뤄 둔 알람에 해제가 한 번 더 나가
**스누즈가 지워진다.** 그래서 화면이 `RingingService.activeRingingAlarmIdFlow` 를 관찰한다 —
이 관찰자를 '불필요' 로 보고 지우지 말 것.

사용 기록에는 `detail` 로 남긴다 — 화면이 꺼져서 떠났으면 `"screen_off"`, 다른 화면으로
갔으면 `"left_screen"`. **오탐 가능성이 있는 유일한 해제**라, 구분되지 않으면 오탐이 나고
있어도 알 수 없다.

⚠ **울림 화면을 벗어나는 것(홈·최근앱·제스처)은 막을 수 없고, 막지 않는다.** 일반 앱은
HOME 을 가로챌 수 없다 — 유일한 수단인 화면 고정(`startLockTask`)은 시스템 확인 다이얼로그를
먼저 띄우고 사용자가 언제든 빠져나갈 수 있어 목적을 이루지 못하며, 해제 경로 하나만 빠뜨려도
알람이 끝난 뒤 **폰에 갇힌다.** 막는 대신 **나가는 것을 뜻 있게** 만들었다 — 위의 '벗어남 = 해제' 가 그 답이다.
뒤로가기만 삼킨다(`blockBackNavigation`).

⚠ **스와이프 제거를 '무시'로 두지 말 것.** 삭제 인텐트가 없으면 **배너만 사라지고
톤·목소리·진동이 무기한 계속된다.** 그래서 스와이프도 해제로 취급한다.

⚠ **다만 스와이프가 실제로 가능한지는 기기 OS 가 정한다**(2026-09-09 실기기 확인. 예전
서술은 축을 targetSdk 로 잡아 **틀렸다**):
- **13** — `setOngoing(true)` 가 FGS 알림 스와이프를 **막는다**(13 이 기본 허용으로 바꾼
  것을 되돌리는 공식 opt-out). 즉 그 기기에서는 삭제 인텐트가 **한 번도 발송되지 않는다**
  (테스트폰 SM-A325N 이 안드로이드 13 이다).
- **14+** — `ongoing` 은 스와이프를 못 막고 '모두 지우기' 만 막는다. 여기서만 삭제 인텐트가 산다.
- **≤12** — 확인 못 함.

⚠ **다시 울림은 설정이 아니다 — 울릴 때 그 자리에서 정한다**(2026-09-09 지시).
편집기에는 '다시 울림' 항목이 **없다.** 미리 정해 두는 값이 아니라 울리는 순간에 "몇 분 뒤"
를 고르는 값이라서다. 울림 화면의 ＋/− 가 1분씩 움직이고(`SnoozeMinutes.range` = 1~30,
기본 5분), 고른 값은 행에 남아 다음 회차에도 이어진다.

⚠ **다시 울림은 언제나 가능하다 — 조건을 만들지 말 것.** 횟수 한도도, 켜고 끄는 스위치도
없다. 저장된 `snoozeRepeatLimit`·`snoozeEnabled` 는 옛 행에만 남아 있고 **다시 울림 판정에는
쓰이지 않는다**(둘 다 서버로 나가지도 않는다). ⚠ 다만 iOS 는 `LocalAlarmStore` 의 검증·
재예약 지문에서 `snoozeRepeatLimit` 를 아직 **읽는다** — '아무도 안 읽는다' 로 알고 지우면
예약 재계산이 조용히 달라진다. 읽으면 그 알람만 '다시 울리기' 를 눌렀을 때 조용히
꺼지고, 켤 방법이 화면에 없으므로 사용자는 영영 못 고친다.
울림 화면과 알림이 **같은 규칙**이어야 한다 — 어긋나면 한쪽은 버튼을 보여 주고 다른 쪽은
그 버튼이 알람을 끝낸다.

⚠ **iOS 는 ＋/− 를 둘 수 없다** — AlarmKit 이 울림 화면을 소유한다. 시스템 alert 의
'다시 울리기' 는 저장된 `snoozeMinutes` 로 미룬다. 그래서 iOS 편집기에도 그 설정이 없다
(안드로이드에서 고른 값이 그대로 쓰인다).

단, **폴백 경로에는 삭제 인텐트를 걸지 않는다.** 포그라운드 서비스를 못 띄운 상황이라
`getService` 가 실패할 수 있고, 그 경로의 소리는 채널 사운드 1회성이라 '무한히 울림'
증상 자체가 없다.

## 3. 소리를 끄는 규칙 — **누가·언제** 끄는가

알람이 끝나는 길은 여럿이지만 **소리를 끄는 규칙은 하나**다.

1. **어떤 경로로 끝나든 소리를 먼저 끈다.** 끄기·다시 울림·목록에서 사라짐 — 전부.
2. **끄기 전에 소유권을 확인한다.** 지금 나는 소리가 *그 알람의* 것일 때만 끈다.
3. **대상을 모르면 끈다.** 소리가 남는 쪽이 더 나쁘다.

⚠ **'알람이 목록에서 사라졌을 때' 하나만 보면 안 된다.** 두 경우가 빠진다:
- **다시 울림**: 같은 id 로 카운트다운을 걸므로 알람이 목록에 **남는다**
- **주간 반복 알람의 끄기**: 반복은 OS 가 소유하므로 정지해도 목록에 **남는다**

둘 다 그 분기가 안 돌아 목소리가 계속 났다. 시스템 알럿은 이미 사라진 뒤라 화면에 멈출
버튼이 없어, 앱을 강제 종료해야 그쳤다(iOS, 2026-08-07 수정).

⚠ **소유권 확인 없이 끄면 반대 사고가 난다.** 사용자가 **다른** 알람을 지우면 그 알람도
'사라진 알람' 으로 들어오는데, 조건 없이 끄면 **지금 울리는 알람의 목소리가 끊긴다** —
알람은 계속 울리는데 목소리만 사라져 "왜 목소리가 안 나오지" 로 보인다.

## 4. 소리 규약

- ⚠ **조용한 알람은 사용자가 고른 것뿐이다**(2026-09-29 dev 리허설, SM-A325N · dev 1.2.10).
  알람이 아무 소리도 내지 않는 경우는 둘뿐이다 — **'알람' 모드 + 알람음 끔**(진동·화면만)과
  **목소리 크기 0 인 옛 행**. 그 밖에 목소리를 틀 수 없으면 **기본 목소리**로, 그것도 없으면
  **알람음을 강제**로 튼다(스위치 무시, 크기 = 그 알람의 목소리·알람음 크기 중 큰 값, 하한 10%).
  ⚠ 목소리 크기 0 은 **어떤 대체보다 먼저** 본다 — 오디오가 사라졌거나 권한이 없어도 기본 목소리·
  알람음 강제로 넘어가지 않는다(안드로이드 `decideRingSound`, Codex #820). 슬라이더로는 0 을 만들 수
  없어 옛 행에만 있는 값이다.
  - 목소리를 틀 수 없는 경우: 울리는 지금 유료 목소리 권한이 없다 · 이 버전 전에 '알람' 모드로 잠긴
    옛 모양 → **기본 목소리**.
    오디오 없는 기본 목소리 알람 → 그 목소리의 클립·내장 인사말. 그 밖의 오디오 없음·플레이어
    실패 → 알람음 강제.
  - 시스템이 목소리 알람을 '알람' 모드로 바꿔 둔 행(잠금·강등 표시 `preLockPlayMode` 가 목소리
    모드)은 알람음 스위치가 꺼져 있어도 **강제한다** — 그 스위치는 목소리 알람 시절에 한 번도
    쓰이지 않던 값이라 사용자가 고른 무음이 아니다. 단 그 행의 **목소리 크기가 0** 이면 사용자가 고른
    무음이다(Codex #820 — 위 0 규칙과 같다). 지금은 목소리를 잃은 알람도 '알람' 모드로 내리지 않고
    **미나**로 바꾸므로(billing-lifecycle.md 「목소리를 잃은 알람」) 이 모양은 이 버전 전에 내려 둔 옛 행뿐이다.
  - 업데이트 전에 받아 둔 가족 알람은 업데이트 때 **오디오 없는 미나 알람**(내 알람)이 된다 — 울릴 때는 위
    '오디오 없는 기본 목소리 알람' 그대로다(billing-lifecycle.md 「받은 알람은 내 알람으로 바뀐다」).
  - 리허설에서 이 규칙이 없어 클론 목소리 알람이 **아무 소리 없이** 울렸다. logcat 원문:
    `Free plan at ring time — downgrading paid voice to alarm tone` → `Alarm tone off
    (soundEnabled=false, volume=10)` → `Vibration disabled for ringing alarm`. 울릴 때 강등이
    '알람' 모드로 내려가 목소리 알람의 꺼진 알람음 스위치를 봤다(진동은 그 알람의 설정대로 '없음').
  - **진동은 이 판정과 무관하다** — 언제나 알람의 진동 설정 그대로다. 대체 경로가 진동을
    켜지도 끄지도 않는다.
  - 유료 목소리를 못 쓰게 된 경우의 규칙 전문(어느 기본 목소리·어느 문구·잠금 모양·복원)은
    [billing-lifecycle.md](billing-lifecycle.md) 「목소리를 못 쓰게 되면」.
  - iOS 는 AlarmKit 이 넘긴 소리가 없으면 시스템 기본음을 울리므로 무음 갈래가 애초에 없다.
    같은 대체를 **예약할 때** 한다(울릴 때 앱 코드가 돌지 않는다).
- **첫 샘플부터 제 크기.** 페이드인을 넣지 않는다 — TTS 한 문장이 램프 구간보다 짧아
  문장 전체가 작게 들린다.
- **반복도 커지지 않는다**(2026-08-27 실기기 로그로 확인). 목소리는 900ms 간격으로 계속
  반복되는데, 예전에는 **두 번째 재생부터** 음량 증폭기로 +6dB 를 걸었다(`gainMb=600`,
  삭제한 페이드인과 같은 커밋에서 근거 없이 들어왔다). 사용자가 맞춘 음량이 첫 회만
  지켜지고 그 뒤로 커지면 그건 그 음량이 아니다 — 공동 공간에 맞춰 작게 둔 알람이 두 번째
  문장부터 커진다. **처음부터 끝까지 같은 크기다.**
- **목소리 반복 사이는 0.9초 쉰다 — 두 앱 같다**(2026-10-16 오너 결정). 안드로이드는 재생이 끝난 뒤 900ms 를
  기다렸다 다시 튼다(`RingingService.VOICE_REPEAT_GAP_MS`). iOS 는 AlarmKit 이 파일을 그대로 되풀이해 사이에 쉴 방법이
  없으므로, 스테이징할 때 **파일 끝에 0.9초 무음을 구워 넣는다**(`AlarmSoundStaging.voiceRepeatGapMillis`). 예전 iOS 는
  파일 끝 무음(약 0.17초)만 남아 문장이 붙어 들렸다. 30초 한도는 쉼까지 포함한 길이다. 알람음(벨소리)에는 쉼을 넣지 않는다.
  iOS 목소리 예약 지문에도 같은 쉼 값을 넣는다. 업데이트 전 지문으로 예약한 알람은 다음 정합화에서 새 파일로
  재예약하고, 이미 새 지문으로 예약했거나 목소리를 쓰지 않는 알람은 이 변경만으로 다시 예약하지 않는다.
- **음량 슬라이더는 곱하지 않는다.** 목소리 슬라이더 = 목소리 게인, 알람음 슬라이더 =
  톤 게인. 곱하면 알람 음량을 낮출 때 못 줄이는 톤은 그대로인 채 목소리만 묻힌다.
- **미리듣기는 울림과 같은 스트림**이어야 한다(`USAGE_ALARM`). 기본값(`USAGE_MEDIA`)이면
  같은 설정인데 크기가 다르게 들려, 폰으로 검증하는 사람이 문제를 영영 못 잡는다.
  - ⚠ **기기 알람 볼륨까지 맞춘다**(2026-09-09 변경. 그전에는 스트림 종류만 맞췄다).
    `MediaPlayer.setVolume` 은 **스트림 볼륨에 곱해지는 상대값**이라, 스트림 종류와 게인만
    같게 해서는 부족하다 — 울림은 `AlarmStreamVolume.applyForRinging`(가득)을 거치고 나는데
    미리듣기는 기기 설정 위에서 났다. 알람 볼륨이 7/15 인 폰에서 **울림이 두 배** 컸다
    (실기기 제보). 미리듣기도 같은 호출을 하고 `stopPreview` 에서 되돌린다.
    - 예전에 안 올린 이유는 "되돌릴 주인이 없다" 였다 — `restoreIfLeftOver` 가 **울림
      서비스가 뜰 때만** 돌았기 때문이다. 그래서 바꾸기 **전에** 그 구멍부터 막았다:
      `AlarmTalkApplication.onCreate` 도 되돌린다. 미리듣기 중 앱이 죽어도 다음 실행이
      복구한다. **이 호출을 지우면 옛 이유가 되살아난다.**
    - 거는 자리는 셋이다 — 편집기 미리듣기(`AlarmEditorScreen`), '목소리 크기' 화면
      (`ui/editor/VoicePreviewController.kt`), 목소리 등록 미리듣기(`VoiceProfileManagementPanel` 의
      `startTunedPreview`). **목소리를 고르는 미리듣기는 해당 없다**(거긴
      "이 사람 목소리가 어떤가" 를 듣는 자리라 볼륨을 올리지 않는다).
  - **목소리 탭의 인사말 '듣기'(기본 목소리·내 목소리)도 알람 스트림이다**(2026-11-09 오너 — 실기기에서
    미디어 볼륨으로 나던 결함). 같은 화면의 등록 미리듣기와 같은 플레이어(`createPreviewPlayer` —
    `USAGE_ALARM`·`CONTENT_TYPE_SPEECH`)로 열고, 기기 알람 볼륨은 올리지 않는다(스트림만 맞춘다).
    ⚠ `MediaPlayer.create` 로 되돌리지 말 것 — prepare 까지 끝낸 플레이어를 돌려주므로 그 뒤에 속성을 걸어도
    먹지 않는다. 그 차례는 `alarm/AlarmSpeechPlayer.kt` 의 `openAlarmPreviewPlayer` 하나가 지킨다.
  - **편집기의 목소리 고르기 시트 인사말 '듣기' 도 알람 스트림이다**(2026-12-17 — 예전에는 미디어 스트림이었다).
    목소리 탭의 인사말과 같이 스트림만 맞추고 기기 알람 볼륨은 올리지 않는다(`VoicePreviewController`).
- ⚠ **스트림에 슬라이더를 넘기지 않는다** — 슬라이더는 플레이어 게인으로 이미 걸리므로
  스트림에도 넘기면 두 번 곱해져, 10% 알람이 낮은 기기 볼륨 위에서 ~1% 가 되어 안 들린다.
  스트림은 중립(가득)으로 올리고 크기는 게인 한 곳에서만 정한다.
- **안드로이드는 울릴 때 기기 알람 볼륨을 맞추고, 끝나면 되돌린다.** 되돌리기가 그
  클래스의 존재 이유다 — 올리기 **전에** 원래 값을 적어 두고, 프로세스가 죽어도 다음
  실행이 되돌린다.
- **울릴 때는 파일 자리만 찾는다 — 길이를 재지 않는다**(안드로이드, 2026-10-11). 울릴 클립을 고를 때
  (테마 회전·조건 자리, 기본 목소리 대체 클립)와 잠금이 기본 목소리 클립을 묶을 때 필요한 것은 파일의
  URI·캐시 키·원격 주소뿐이다. 예전에는 그 자리에서도 캐시 조회가 클립마다 `MediaMetadataRetriever` 로
  길이를 재고 버렸다(2026-10-10 Sentry 조사). **낡음 판정은 그대로다** — 메타의 원격 주소가 들고 온
  주소와 다르면 없는 것으로 본다(모르면 낡지 않았다).

## 5. 권한이 없으면 어떻게 되는가 — **안드로이드에서는 "안 울린다" 고 쓰지 말 것**

### 안드로이드 — 셋 중 무엇이 빠져도 **알람은 울린다**

안 울린다고 쓰면 사용자가 멀쩡히 울릴 알람을 없는 것으로 믿고 다른 알람을 또 맞춘다.

| 빠진 권한 | 실제 결과 | 어떻게 말하나 |
| --- | --- | --- |
| 알림 | 울린다. 울림 화면은 알림 권한과 무관하게 뜬다 — 알림·헤드업만 안 뜬다 | "알람 알림이 뜨지 않아요" |
| 정확한 알람 | 울리되 수 분 늦을 수 있다 | "제때 울리지 않을 수 있어요" |
| 잠금 화면 | 소리는 나되 잠금 화면을 못 덮는다 | "잠금 화면에 뜨지 않아요" |

그래서 **헤드라인은 언제나 남은 시간**이고, 무엇이 모자란지는 배너가 권한 이름과 함께
말한다.

### iOS — 권한이 없으면 **정말 안 울린다**

⚠ **이 한 줄 때문에 위 규칙을 iOS 에 그대로 적용하면 안 된다.** iOS 의 알람 권한은
AlarmKit 하나이고, 없으면 `AlarmManager.shared.schedule` 이 **실패해 예약 자체가 남지
않는다.** 우리가 대신 울려 줄 폴백 경로가 없다 — 울림 화면을 우리가 못 그리기 때문이다.

그래서 iOS 는 이때 **헤드라인이 남은 시간을 말하면 거짓말이 된다.** 권한이 없고 다음
알람이 있으면 헤드라인이 그 사실을 대신 말하고 경고색으로 그린다
(`NextAlarmHeadline.statusText` 의 `alarmPermissionMissing` 분기).

| | 안드로이드 | iOS |
| --- | --- | --- |
| 권한 없을 때 실제로 울리나 | **울린다**(방식만 달라짐) | **안 울린다**(예약 실패) |
| 헤드라인 | 언제나 남은 시간 | 권한이 없으면 그 사실 |
| 배너 | 무엇이 모자란지 권한 이름과 함께 | 같음 |

**두 문구를 서로 베끼지 말 것.** 안드로이드에 "울리지 않아요" 를 넣으면 거짓이고,
iOS 에서 그 문구를 지우면 안 울릴 알람을 울릴 것처럼 보여 준다.

## 6. iOS 는 이 판정을 하지 않는다 — 그리고 그게 맞다

위 1·2절은 **안드로이드의 규칙**이다. iOS 는 같은 결과를 다른 방식으로 낸다.

| 물음 | iOS 의 사실 | 근거 |
| --- | --- | --- |
| 전체화면/알림을 누가 고르나 | **시스템(AlarmKit)**. 앱은 판정하지 않는다 | 알람을 `AlarmManager.shared.schedule` 로 넘기면 ALERT UI 는 OS 가 그린다 |
| 화면을 벗어나면 꺼지나 | **아니다** — 시스템 alert 이라 앱에 `onStop` 이 없다 | 안드로이드 §2 의 '벗어남 = 해제' 는 우리가 화면을 그리기 때문에 가능하다 |
| 우리가 울림용 알림을 따로 띄우나 | **아니다** | 앱이 띄우는 로컬 알림(`UNMutableNotificationContent`)이 없다 — 하나 있던 '가족 알람을 받았다' 안내(`SocialNotificationTracker`)는 2026-10-20 가족 알람과 함께 지웠다 |
| 알림을 스와이프하면 꺼지나 | **해당 없음** | 시스템 alert 은 스와이프로 지울 수 없다. 정지·스누즈 버튼으로만 끝난다 |
| 정지·스누즈는 어떻게 도나 | `StopAlarmIntent` / `SnoozeAlarmIntent`(LiveActivityIntent) → `AlarmManager.shared.stop` / `countdown`. **그 `countdown` 한 번이 유일한 재무장**이라(보조 버튼이 `.custom`) 실패하면 미루지 않고 `stop` 으로 끝낸다. 미루는 시간은 예약 때 구워진 행의 `snoozeMinutes` 뿐이다 | `Shared/AlarmIntents.swift`, `AlarmAppContext.rearmCountdown` |
| 포그라운드일 때 추가로 하는 것 | ring 시점 **경고 햅틱 1회**만 | 백그라운드·잠금화면에서는 시스템이 진동을 소유하므로 앱이 겹쳐 울리지 않게 `applicationState == .active` 로 가드 |

⚠ **그러니 iOS 에 '전체화면 vs 알림' 분기 코드를 만들지 말 것.** 만들어도 시스템이 이미
정한 뒤라 아무 효과가 없고, 두 개가 겹쳐 뜨는 위험만 생긴다.

## 7. 의도된 플랫폼 차이

| 항목 | 안드로이드 | iOS | 이유 |
| --- | --- | --- | --- |
| 울림 화면을 누가 그리나 | **우리** (`RingingActivity`) | **시스템** (AlarmKit ALERT UI) | AlarmKit 이 소유해 우리가 못 그린다 |
| 전체화면/알림 분기 | **앱은 판정하지 않는다** — §1 대로 알림 하나에 갈래를 싣고(앱이 보이면 QUIET, 아니면 ALERTING) **잠김=전체화면 / 다른 앱·홈=배너** 는 OS 가 가른다 | **판정하지 않는다** — 시스템이 정한다 | 안드로이드는 전체화면 인텐트를 쓰면 OS 가 잠김·다른 앱을 가르고 배너가 실제로 뜨는지는 앱이 알 수 없어서, iOS 는 OS 소유라서. **두 플랫폼 다 앱이 '전체화면인가' 를 고르지 않는다**는 점이 같다(2026-09-22 정정 — 그전 서술 "언제나 전체화면" 은 `startActivity` 가 잠금 화면에서 막히던 옛 설계다, §1) |
| 전원 버튼·통화 = 해제 | 있다(`onStop`) | **없다** | 시스템 alert 이라 벗어남을 알 수 없다. 대신 `StopAlarmIntent`·`SnoozeAlarmIntent` 를 `isDiscoverable = false` 로 두어 **단축어·액션 버튼으로도 못 끄게** 막는다 |
| 다시 울림 횟수 한도 | **없다** | **없다** | 자동 재울림이 없어 그 숫자는 '사람이 누를 수 있는 횟수' 였고, 아무도 그렇게 읽지 않았다 |
| 간격 ＋/− | 울림 화면에 있다 | **없다** | AlarmKit 이 울림 화면을 소유한다 |
| 편집기 '세부 설정' 카드 | 항상 보인다(진동 행이 있다) | **목소리 모드에서는 숨긴다** | iOS 에 남은 행이 '알람음' 하나뿐이라, 목소리 모드에서는 **제목만 남은 빈 상자**가 된다. 진동이 없는 것의 파생이다 |
| 알람 음량 슬라이더 | 있다 | **없다** | AlarmKit 이 OS 톤을 소유해 제어 불가. 못 움직이는 컨트롤은 두지 않는다 |
| 목소리 음량 | 기기 볼륨을 **올려서라도** 맞춘다 | **줄이는 것만 된다** | iOS 에는 시스템 볼륨을 올리는 공개 API 가 **없다**(SDK 확인: `AVAudioSession.outputVolume` 은 `readonly`, `AVFAudio` 의 `setVolume` 은 `AVAudioPlayer` 의 **플레이어 게인**뿐, `MPVolumeView` 에는 값 설정 속성이 없다). 그래서 게인을 음원 파일에 구워 **감쇠만** 한다 — 100% 는 '감쇠 없음' 이지 '크게' 가 아니다 |
| 정보량 보정 | — | alert 제목·Live Activity 에 **시각**을 넣는다 | 우리가 화면을 못 그리는 대신 |

## 8. 남은 시간 표시 ("N분 후에 울려요")

홈 헤드라인은 **올림**으로 분을 말한다(0분이라고 말하지 않는다 — 1분 미만도 "1분 후").
갱신은 **분 경계마다**이고, 두 앱이 같은 식을 쓴다.

⚠ **틀리는 기준은 '현재 시각이 몇 초 낡았나' 가 아니라 '분 경계를 몇 번 넘겼나' 다.**
알람 시각의 초가 0이면(`AlarmTimeCalculator`) 같은 분 안의 낡음은 결과가 같다 — 59초
낡아도 라벨은 그대로다. 경계를 하나 넘긴 순간 **한 칸이 틀린다.**

⚠ **현재 시각은 루프에 들어가면서 먼저 맞춘다**(2026-09-09. 그전에는 자고 나서 맞췄다).
갱신 루프는 다음 알람 시각을 키로 삼는데, 알람이 사라졌다(스위치 끔·삭제·울림) 다시
생기는 사이 현재 시각이 **얼어 있었다.** 그 뒤 재시작해도 먼저 자므로 얼어붙은 값이
그대로 쓰였고, 경계를 넘겨 있었으면 1분 뒤 알람이 "2분 후" 로 읽혔다.
화면으로 돌아올 때도 맞춘다(안드로이드 `ON_RESUME`, iOS `scenePhase == .active`) —
백그라운드에서 타이머가 밀리는 경우가 남기 때문이다.

⚠ **다시 울림 알람은 초가 0이 아니다 — 정상이다.** '5분 뒤' 는 **지금부터** 5분이라
`fireAtMillis = now + 5분` 으로 잡는다(양 플랫폼 같다). 그래서 시계가 10:40 인데
"2분 후" 로 읽힐 수 있다 — 식이 틀린 게 아니라 올림이 정직한 것이다.
**이걸 고치겠다고 스누즈를 분 단위로 자르지 말 것** — 그러면 '5분 뒤' 가 4분 23초가 된다.

회귀 테스트: `RemainingDurationLabelTest`(안드로이드). 같은 분 안에서 라벨이 안 흔들리는
것과, 경계를 넘기면 한 칸 틀리는 것을 함께 고정한다.

## 9. 울림 화면의 시각 — **숫자만 가운데, 오전·오후는 날짜 줄** (안드로이드, 2026-11-09)

시계 줄에는 큰 숫자("7:30")만 두고 가운데에 놓는다. 오전·오후는 위 날짜 줄에 붙인다("11월 10일 화요일 · 오전 · 알람 이름").
예전에는 '오전' + 숫자를 한 묶음으로 가운데에 두어, 눈에 띄는 큰 숫자만 오른쪽으로 약 30dp 치우쳐 보였다(오너 "울림 화면
좌우 간격이 살짝 달라 보여" — 고르기 시안 A). 읽어 주는 시각(TalkBack)에는 그대로 오전·오후가 들어 있다. iOS 울림은 AlarmKit
시스템 화면이라 해당 없다. 구현: `RingingActivity` 의 날짜 줄(`uiState.ampm`)과 `RingingClock(ampm = "")`.

## 구현 지도

| 규칙 | Android | iOS | 백엔드 |
| --- | --- | --- | --- |
| 잠김=전체화면 / 앱 보임=전체화면 / 다른 앱=배너 — 갈래는 알림 하나로 | `alarm/RingingNotificationFactory.kt` `initialVariant`(판정) · `alarm/RingingService.kt` `startRinging`(게시) · `openRingingActivity`(앱이 보일 때의 직접 열기) — 테스트 `RingingNotificationDismissTest` | — (AlarmKit 소유) | — |
| 열기 인텐트에 CLEAR_TASK 없음(두 번째 열기는 `onNewIntent`) | `RingingNotificationFactory.RINGING_ACTIVITY_FLAGS` · `ringing/RingingActivity.kt` `onNewIntent` | — | — |
| 전원 버튼·통화 = 해제 | `ringing/RingingActivity.kt` `dismissOnLeavingScreen`(`onStop`) → `RingingService.dismissForLeavingScreen` | — (AlarmKit 소유) | — |
| 그 판정(통화·덮임·유예·밀려남) | 같은 파일 `leavingScreenDecision` — 순수 함수, 테스트는 `LeavingScreenDecisionTest` | — | — |
| 알림으로 끝나면 화면도 닫힘 | `RingingService.activeRingingAlarmIdFlow` 를 `RingingActivity` 가 관찰 | — | — |
| 울림에 타임아웃이 없다 | `alarm/RingingService.kt` (자동 종료 코드 없음) | AlarmKit 소유 | — |
| 다시 울림은 언제나 가능 | `AlarmRepository.snooze`(조건 없음) / `RingingNotificationFactory` | `LocalAlarmRecord.canSnooze` = true | — |
| 간격 ＋/− (울림 화면) | `ringing/RingingActivity.kt` `RingingSnoozeRow` → `AlarmRepository.updateSnoozeMinutes` | 없다(AlarmKit 소유) | — |
| 알림 구성·액션 | `alarm/RingingNotificationFactory.kt` | — | — |
| 스와이프 = 해제 | 같은 파일 `setDeleteIntent(ACTION_DISMISS_SILENT)` → `RingingService` 의 `dismiss` | — | — |
| 울림 화면 | `ringing/RingingActivity.kt` | 시스템 ALERT + `AlarmPresentation.Alert` (`AlarmKitViewModel.swift`) | — |
| 예약 | `alarm/AlarmScheduler.kt` | `AlarmManager.shared.schedule` (`AlarmKitViewModel.swift`) | — |
| 소리 끄기(소유권 확인) | `RingingService.ringingTeardownBelongsToCurrentAlarm` → `stopRingingOutputs` | `AlarmAppContext.stopVoiceIfOwned(by:)` (끄기·다시울림·사라짐 셋 다 여기로) | — |
| 기기 볼륨 원복 | `alarm/AlarmStreamVolume.kt` | 해당 없음 | — |
| 미리듣기 = 울림과 같은 스트림(`USAGE_ALARM`·`CONTENT_TYPE_SPEECH`) | 편집기 `ui/editor/AlarmEditorScreen.kt` `startPreparedPreview` · 목소리 고르기 시트·목소리 크기 화면 `ui/editor/VoicePreviewController.kt` `createPlayer` · 속성·플레이어 하나 `alarm/AlarmSpeechPlayer.kt` `alarmSpeechAttributes`·`openAlarmPreviewPlayer` · 목소리 탭 `ui/voices/VoiceProfileManagementPanel.kt` `createPreviewPlayer`(← 등록 미리듣기 `startPreviewWithFallback`, 인사말 `playGreeting`·`playGreetingClip`) — 테스트 `GreetingPreviewStreamTest` | 해당 없음(알람 스트림 구분이 없다 — 미리듣기는 `.playback`·`.spokenAudio`, `AudioPreviewPlayer`) | — |
| 목소리 반복 사이 0.9초 쉼 | `alarm/RingingService.kt` `scheduleVoiceRepeat`(`VOICE_REPEAT_GAP_MS`) | 스테이징 때 끝 무음 `AlarmSoundStaging.voiceRepeatGapMillis` ← `AlarmSoundResolver.resolve`(목소리만), 같은 값을 `AlarmSoundPlan.fingerprint`에 포함 — 테스트 `AlarmSoundVolumeTests`·`AlarmSoundPlanTests` | — |
| 울릴 때는 파일 자리만 찾는다 — 길이를 재지 않는다 · 낡음 판정은 그대로(§4) | `data/AlarmAudioStore.kt` `getCachedAudioUnmeasured`(`getCachedAudio` 와 같은 메타 대조, `durationMillis` 는 null) ← `data/AlarmRepository.kt` `resolveBucketClipSelection`(← `resolveBucketClipLocalUri`) · `data/DefaultVoiceClipSource.kt` 의 보조 생성자(`ringUri` 의 `clipUriFor`·`lockBinding` 의 `defaultVoiceClipSet`) — 테스트 `data/AlarmAudioStoreProbeCountTest`(그 셋은 `durationReads` 0) | — (AlarmKit 소유) | — |
| 조용한 알람은 사용자가 고른 것뿐 · 유료 목소리를 못 쓰면 기본 목소리(§4) | `alarm/RingSoundDecision.kt` `decideRingSound`·`ringSoundFactsFor`·`ringTimePaidVoiceUnusable`·`forcedTonePercent` → `RingingService.startRingingAudio`(`startAlarmToneLoop(forced)`) · 기본 목소리 소리 `data/DefaultVoiceClipSource.kt` `ringUri` — 테스트 `RingSoundDecisionTest` | 예약 때 `AlarmKitViewModel.effectiveRecordForScheduling` → `defaultVoiceSubstitute` · 오디오 없는 기본 목소리 알람은 `AlarmSoundResolver.plan`(1b) → `DefaultVoiceSubstitute.fallbackClip` — 테스트 `DefaultVoiceSubstituteTests` | — |
| 재부팅/시간대 변경 재무장 | `alarm/BootCompletedReceiver.kt` | `observeTimeAndTimezoneChanges` (`AlarmTalkApp.swift`) | — |

## 검증 방법

⚠ **시뮬레이터·에뮬레이터로는 이 문서를 검증할 수 없다.** 정확한 알람·doze·잠금화면
전체화면·AlarmKit ALERT 는 실기기에서만 실제 동작을 보인다. 화면 배치나 문구는
시뮬레이터로 보되, **울리는가·꺼지는가는 반드시 실기기**로 확인한다.
