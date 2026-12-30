# 출시 노트 (Play 스토어 · App Store)

Play Console 의 "이 출시의 새로운 기능" 과 App Store Connect 의 "이 버전의 새로운 기능" 에
그대로 붙여 넣는 원문. **세 언어(ko/en/ja)를 항상 함께 쓴다** — App Store 도 en-US·ja 현지화가
있다([`app-store-listing.md`](app-store-listing.md)). 지원 언어는 앱의 `resourceConfigurations`(ko/en/ja)와 같다.

상한은 스토어마다 다르다 — **Play 는 언어당 500자**, App Store Connect 의 '이 버전의 새로운 기능' 은 **4000자**다.
⚠ 1.2.12 까지는 App Store 칸도 500자라고 잘못 알고 App Store 문안을 줄이거나 줄을 뺐다. App Store 문안을 500자에 맞춰
줄이지 않는다.

길이는 눈대중하지 말고 재고, Play 문안은 **줄바꿈이 CRLF 로 세어질 여지까지 감안해 여유를 남긴다**
(영어는 한 줄이 길어 금방 490자를 넘긴다):

```bash
node -e "const m=require('fs').readFileSync('docs/product/release-notes.md','utf8').replace(/\r\n/g,'\n'); for(const[,l,t]of m.matchAll(/### (ko-KR|en-US|ja-JP)\n\n\`\`\`\n([\s\S]*?)\n\`\`\`/g)){const n=[...t].length; console.log(l,n,'(CRLF',n+t.split('\n').length-1+')')}"
```

`.replace(/\r\n/g,'\n')` 를 빼면 이 레포에서는 **조용히 0건**이 나온다(체크아웃이 CRLF).

쓰는 규칙:
- **사용자가 눈으로 확인할 수 있는 변화만** 적는다. 백엔드 리팩터·CI·마이그레이션은 안 적는다.
- 적기 전에 **코드에서 사실을 확인**한다. 여기 적힌 수치·화면 이름은 실제 문자열 리소스와
  맞춰 둔 것이다(예: 더보기/More/その他 = `r3app_bottom_tab_menu`).

---

## 1.4.5 (versionCode 45 / iOS 빌드 21)

화면 동작 회차다(2026-12-30). 기다리는 버튼은 진행 중 잠기고 스피너와 진행 문구('저장 중' 등)를 보인다(`docs/spec/forms-and-buttons.md`).
형식 오류는 칸을 떠날 때 처음 보인다. 보상형 광고는 제안이 나올 자리에서 미리 받아 두고, 목록 끝 배너는 자리마다 한 장을 들고 있으며
동의·SDK 준비를 앱 시작 직후로 당겼다(`docs/spec/ad-rewards.md` §2-1·§3). 그 밖은 리렌더·중복 정리. 서버는 12/30 에 먼저 나갔다(#1078). 법무 문서 변경 없음.

### Play (Android 45)

### ko-KR

```text
• 저장·로그인처럼 기다려야 하는 버튼은 누르면 잠기고 '저장 중'처럼 진행 상황을 보여 줘요.
• 입력 오류는 칸을 다 쓰고 다음으로 넘어갈 때 알려 줘요.
• 목록 아래 광고와 '광고 보고 한 번 쓰기' 광고가 더 빨리 떠요.
• 안정성을 높였어요.
```

### en-US

```text
• Buttons that take a moment, like Save and Log in, now lock and show progress such as "Saving".
• Input errors appear when you move on from a field, not while you type.
• Ads at the bottom of lists and "Watch an ad to use once" load faster.
• Stability improvements.
```

### ja-JP

```text
• 保存やログインなど少し時間がかかるボタンは、押すとロックされ「保存中」のように進み具合を表示します。
• 入力エラーは、入力欄から次へ移るときにお知らせします。
• リスト下の広告と「広告を見て1回使う」の広告がより速く表示されます。
• 安定性を改善しました。
```

### App Store (iOS 21)

Play 와 같은 문안(ko · en-US · ja).

## 1.4.4 (versionCode 44 / iOS 빌드 20)

안정성 회차다(2026-12-29). 안드로이드의 목소리 등록 동의 창을 다른 알림 창과 같은 모양으로 합쳤고(두 앱 모두 iOS 시스템 알럿 결),
iOS 는 정하는 화면이 없는 옛 호칭 저장값을 더는 읽지 않는다. 그 밖은 안 쓰는 코드 정리다. 같은 때 서버는 일부 지역에서 계정 확인·클립
받기가 500 으로 멈추던 것을 고쳤다(DB 클라이언트를 요청마다 만든다 — 앱과 무관하게 먼저 나간다). 법무 문서 변경 없음.

### Play (Android 44)

### ko-KR

```text
• 목소리 등록 동의 창을 다른 안내 창과 같은 모양으로 정돈했어요.
• 안정성을 높였어요.
```

### en-US

```text
• The voice registration consent dialog now matches the app's other dialogs.
• Stability improvements.
```

### ja-JP

```text
• 音声登録の同意画面を、ほかの案内画面と同じデザインに整えました。
• 安定性を改善しました。
```

### App Store (iOS 빌드 20)

### ko

```text
• 안정성을 높였어요.
```

### en-US

```text
• Stability improvements.
```

### ja

```text
• 安定性を改善しました。
```

---

## 1.4.3 (versionCode 43 / iOS 빌드 19)

첫 사용을 다듬는 회차다(2026-12-21). 알람이 울린 뒤 한 번 묻는 한 줄 질문(두 앱), 새로 깐 안드로이드에서 기본 목소리 셋이
몇 분 동안 '정리 중' 으로 빠지던 것 수정, 카드 안 행 구분선. 그 밖은 내부 정리다(중복·죽은 코드, 의존성, Room 32). 법무 문서 변경 없음.
Play 문안에만 첫 줄(기본 목소리)이 있다 — iOS 에는 그 문제가 없었다.

### Play (Android 43)

### ko-KR

```text
• 처음 설치한 직후에도 기본 목소리 4종을 바로 고를 수 있어요.
• 알람이 울린 뒤 어땠는지 묻는 짧은 질문이 알람 목록에 한 번 보여요. 답은 고르기만 하면 돼요.
• 설정과 목록의 구분선을 정돈했어요.
• 안정성을 높였어요.
```

### en-US

```text
• All four default voices are available right after a fresh install.
• After an alarm rings, the alarm list shows a short one-time question about how it went. Just pick an answer.
• Tidied the divider lines in settings and lists.
• Stability improvements.
```

### ja-JP

```text
• 初回インストール直後でも、標準の音声4種をすぐに選べるようになりました。
• アラームが鳴ったあと、感想をたずねる短い質問がアラーム一覧に一度だけ表示されます。選ぶだけで答えられます。
• 設定と一覧の区切り線を整えました。
• 安定性を改善しました。
```

### App Store (iOS 빌드 19)

### ko

```text
• 알람이 울린 뒤 어땠는지 묻는 짧은 질문이 알람 목록에 한 번 보여요. 답은 고르기만 하면 돼요.
• 설정과 목록의 구분선을 정돈했어요.
• 안정성을 높였어요.
```

### en-US

```text
• After an alarm rings, the alarm list shows a short one-time question about how it went. Just pick an answer.
• Tidied the divider lines in settings and lists.
• Stability improvements.
```

### ja

```text
• アラームが鳴ったあと、感想をたずねる短い質問がアラーム一覧に一度だけ表示されます。選ぶだけで答えられます。
• 設定と一覧の区切り線を整えました。
• 安定性を改善しました。
```

---

## 1.4.2 (versionCode 42 / iOS 빌드 18)

첫 사용을 줄이는 회차다(2026-12-15). 받기 화면이 첫 알람에 쓸 목소리 하나만 기다린다, 직접 입력 칸 예문, 알람 목록의 미리듣기
안내 카드, 직접 입력 한도 안내의 '이용권 보기'. 서버·법무 문서 변경 없음. 문안은 GPT 초안(2026-12-15)이고 오너 확인 전이다.
두 스토어 문안이 같다.

### Play (Android 42) · App Store (iOS 빌드 18)

### ko-KR

```text
• 처음 설치한 뒤 첫 알람에 쓸 기본 목소리 하나만 내려받으면 시작할 수 있어 대기 시간이 짧아졌어요.
• 직접 입력 칸에 예문이 보여요.
• 무료 사용자에게는 결제 없이 내 목소리로 한 문장을 들어 볼 수 있다는 안내가 알람 목록에 보여요.
• 직접 입력 횟수를 모두 썼을 때 안내에서 바로 이용권 화면으로 이동할 수 있어요.
```

### en-US

```text
• Initial setup is quicker, as you can get started after downloading just one default voice for your first alarm.
• The text input field now shows an example sentence.
• Free users now see a notice in the alarm list about previewing one sentence in their own voice without making a purchase.
• When you reach your text input limit, you can go straight to the subscription screen from the notice.
```

### ja-JP

```text
• 初回インストール後は、最初のアラームに使う標準の音声を1つダウンロードすれば始められるようになり、待ち時間が短くなりました。
• 直接入力欄に例文が表示されます。
• 無料でご利用中の方には、購入せずに自分の声で1文を試聴できる案内がアラーム一覧に表示されます。
• 直接入力の利用回数を使い切ったときは、案内からそのままプラン画面へ進めます。
```

---

## 1.4.1 (versionCode 41 / iOS 빌드 17)

목소리 미리듣기를 듣지 않아도 저장할 수 있다(2026-12-14 오너), 재동의 직후 홈에 남던 '필수 동의' 안내를 걷는다(안드로이드).
법무 문서는 9 그대로. 문안은 GPT 초안(2026-12-14)이고 오너 확인 전이다. 두 스토어 문안이 같다.

### Play (Android 41) · App Store (iOS 빌드 17)

### ko-KR

```text
• 목소리 미리듣기를 끝까지 듣지 않아도 바로 저장할 수 있어요.
• 약관에 다시 동의한 뒤 안내 문구가 남지 않도록 고쳤어요.
```

### en-US

```text
• You can now save your voice without listening to the full preview.
• We fixed a message that stayed on screen after you agreed to the terms again.
```

### ja-JP

```text
• 声の試聴を最後まで聞かなくても、すぐに保存できます。
• 利用規約に再同意した後も案内が残る問題を直しました。
```

---

## 1.4.0 (versionCode 40 / iOS 빌드 16)

결제 전 목소리 미리 들어 보기(저장하지 않으면 1시간 뒤 삭제), 목소리 등록 화면에서 관계·호칭 칸 삭제(등록한 목소리는 기본 문구를
읽는다 — 말투 분석 대기가 없어졌다), 무료 계정의 알람·목소리 목록 끝 배너 광고, 회원 탈퇴를 설정 화면(로그아웃 아래)으로 옮김.
법무 문서 9 를 싣는다. 문안은 GPT 초안(2026-12-14)이고 오너 확인 전이다. 두 스토어 문안이 같다(Play 최대 367자 — en-US).

### Play (Android 40) · App Store (iOS 빌드 16)

### ko-KR

```text
• 결제 전에 녹음하거나 음성 파일을 올려 그 목소리로 만든 인사 한 문장을 들어 볼 수 있어요. 저장해서 알람에 쓰려면 플러스가 필요해요.
• 목소리 등록에 필요한 입력 칸이 줄고 준비 시간이 짧아졌어요.
• 무료 계정은 알람 목록과 목소리 목록 맨 아래에 배너 광고가 보여요. 알람이 울리는 화면에는 광고가 없어요.
• 회원 탈퇴 메뉴를 설정 화면의 로그아웃 아래로 옮겼어요.
```

### en-US

```text
• You can record or upload audio to preview one greeting in that voice before paying. Saving it for alarms requires Plus.
• Voice registration now has fewer fields and a shorter preparation time.
• Free accounts see banner ads at the bottom of the alarm and voice lists. There are no ads on the ringing screen.
• Account deletion has moved to Settings, below Log out.
```

### ja-JP

```text
• 支払い前に録音するか音声ファイルをアップロードして、その声で作ったあいさつを1文試聴できます。保存してアラームに使うにはプラスが必要です。
• 声の登録に必要な入力項目が減り、準備時間が短くなりました。
• 無料アカウントでは、アラーム一覧と声の一覧の一番下にバナー広告が表示されます。アラームが鳴る画面には広告はありません。
• 退会メニューを設定画面のログアウトの下に移しました。
```

---

1.3.0 이전(1.2.1~1.3.0) 회차의 원문은 2026-12-30 에 이 파일에서 뺐다 — `git show 154f0668b:docs/product/release-notes.md`.
