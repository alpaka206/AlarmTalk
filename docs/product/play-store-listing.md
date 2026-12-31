# Google Play 스토어 문구 (ko-KR · en-US · ja-JP)

Play Console 에 올리는 값의 원본이다. 콘솔을 고칠 때는 이 파일을 먼저 고치고 같은 값을 올린다. App Store 는
[`app-store-listing.md`](app-store-listing.md) 가 같은 역할을 한다. 설명 본문은 두 스토어가 같고, 끝의 'Android에서'·
결제·권한·링크 절만 Play 것이다.

- 상한: 제목 30자 · 짧은 설명 80자 · 전체 설명 4000자. 출시 노트(언어당 500자)는 [`release-notes.md`](release-notes.md).
- **스토어 문구에 줄표(`—`)를 쓰지 않는다**(2026-10-11 오너 지적 — AI 가 쓴 글처럼 읽힌다). 소제목은
  `■ 이름: 설명`(ja 는 전각 `：`), 하위 항목은 `◦` 로 쓴다. 규칙은 [`app-store-listing.md`](app-store-listing.md) 와 같다.
- Play 등록정보는 앱 버전과 무관하게 바꿀 수 있다 — App Store 와 달리 새 버전을 기다리지 않는다.

## 지금 상태 (2026-12-30)

- 게재 중인 버전은 [`docs/qa/dev-test-handoff.md`](../qa/dev-test-handoff.md) 「스토어 상태」 가 최신이다(여기 베끼지 않는다).
- 게시 중인 전체 설명은 **(E) v1.4** 다. 원문은 `git show 079180e0d:docs/product/play-store-listing.md` 「전체 설명 — (E)」.
- **(F) 는 v1.5(로그인 없음)용 원문**이다 — 아래 「전체 설명 — (F)」. 그보다 앞의 판((A)~(D)·INTERIM)은 git 에만 둔다.

## 판과 게시 조건

| 판 | 무엇 | 언제 올리나 |
|---|---|---|
| (E) | v1.4 — 결제 전 미리 들어 보기·광고 보상·배너 광고 | 게시 중 |
| **(F)** | (E) 에서 '녹음 알람'(1.5 에서 알람 설정의 직접 녹음을 없앴다)을 빼고, 로그인을 말하던 세 줄(「목소리와 개인정보」 탈퇴 줄 → 데이터 삭제 · 「이용 안내」 로그인 줄 · 「Android에서」 로그인 줄 → 구매 복원)만 고친 판 | **1.5 Android 가 프로덕션에 게재된 뒤.** Play 등록정보는 모든 설치 사용자가 보므로, 옛 앱이 남아 있는 동안 '로그인 없이' 를 먼저 말하지 않는다 |
| + R1 · R2 | 결제 문단 끝에 붙이는 앱 해지·환불 문장 | 아래 조건을 관찰한 뒤, 그때 게재 중인 판에 붙인다 |

- **W — 날씨 문장.** 2026-10-16 에 세 나라 지역 목록 전부(대한민국 17·일본 47·미국 69)의 공식 예보가 prod 에 있는 것을 확인해
  모든 판에 날씨 문장이 있다. 지역 목록이 늘면 그 지역까지 다시 확인한다(방법은 [`app-store-listing.md`](app-store-listing.md) 「게시 조건」 W).
- **R1 · R2 — 앱 해지·환불 문장.** 앱 안 해지는 코드로만 확인했고 운영에서 실행해 본 적이 없다. Google Play 로
  직접 결제한 구독은 Play `cancel` 이 성공한 뒤에만 '종료일에 해지' 를, `revoke`(비례 환불)가 성공한 뒤에만
  '지금 해지' 를 반영하고, 실패하면 502 로 Play 에서 해지하라고 안내한다. App Store 결제는 앱에서 해지할 수 없다.
  - R1 은 E1 뒤에 붙인다: 운영 서비스 계정의 Play `cancel` 권한과 앱 '종료일에 해지' 한 번을 관찰.
  - R2 는 E2 뒤에, R1 다음에만 붙인다: 실결제 구독의 '지금 해지'(비례 환불)를 관찰.
  - 그 전 게시본은 Play 스토어에서 해지하는 방법만 말한다.

## 정책 메모 (Play 메타데이터 정책 — 2026-09-30 원문 확인)

- 메타데이터는 앱 기능을 정확히 반영해야 한다 → W.
- 설명에 출처 없는·익명 이용자 후기를 둘 수 없다 → 옛 설명의 이용자 후기를 뺐다.
- 제목은 30자 이하이고, 제목·아이콘·개발자 이름에 순위·가격·프로모션 표현과 이모지·반복 특수문자를 쓰지 않는다 →
  새 제목에는 '무료' 같은 말이 없다.
- 스팸성 키워드를 금한다 → 해시태그 목록을 뺐다.
- 목소리는 본인 것이나 권리자에게 허락받은 것만 등록할 수 있다(앱 규칙) → 연예인·캐릭터 목소리를 권하지 않는다.
- 설명의 연락처는 연락 페이지 URL 만 쓴다(개인 메일·주소를 넣지 않는다).

## 제목 · 짧은 설명

| 언어 | 제목 | 짧은 설명(게시 중 — (F) 는 아래) |
|---|---|---|
| ko-KR | `알람톡: 목소리 알람 시계` (14/30) | 좋아하는 목소리로 깨는 아침. 녹음 그대로 울리는 알람, 날씨·운세 문구, 등록한 목소리로 읽는 새 문장까지. (61/80) |
| en-US | `AlarmTalk: Voice Alarm Clock` (28/30) | Wake to a loved voice: recorded alarms, weather & fortune, a voice you register. (80/80) |
| ja-JP | `アラームトーク：声の目覚まし時計` (16/30) | 好きな声で目覚める朝。録音そのままのアラーム、天気・運勢メッセージ、登録した声で読む新しい文まで。 (49/80) |

**짧은 설명 — (F)**(2026-12-31: 1.5 에서 알람 설정의 '직접 녹음' 을 없앴다 — '녹음 그대로 울리는 알람' 을 뺀다. 전체 설명 (F) 와 같이 1.5 게재 뒤에 바꾼다):

| 언어 | (F) 짧은 설명 |
|---|---|
| ko-KR | 좋아하는 목소리로 깨는 아침. 날씨·운세·응원 문구부터 등록한 목소리로 읽는 새 문장까지. (50/80) |
| en-US | Wake to a loved voice: weather, fortune, cheer-ups and a voice you register. (76/80) |
| ja-JP | 好きな声で目覚める朝。天気・運勢・応援メッセージから、登録した声で読む新しい文まで。 (42/80) |

## 전체 설명 — (F) v1.5 (로그인 없음)

**(E)(v1.4 게시본)에서 세 줄만 고친 판이다**(2026-12-30). 나머지는 (E) 와 한 글자도 다르지 않다. 로그인을 없앤 근거와 동작은
[`docs/spec/session-and-auth.md`](../spec/session-and-auth.md) 「로그인 없음」.

| 자리 | (E) | (F) |
|---|---|---|
| 「목소리와 개인정보」 탈퇴 줄 | 탈퇴 신청 → 30일 뒤 삭제, 그 전에 다시 로그인하면 취소 | 설정의 '데이터 삭제' → 이 폰의 알람·설정이 지워지고 서버 데이터는 30일 뒤 삭제(되돌리기 없음) |
| 「이용 안내」 첫 줄 | 로그인이 필요해요 | 로그인 없이 바로 써요 |
| 「Android에서」 첫 줄 | Google 또는 이메일로 로그인 | 폰을 바꾸거나 다시 깔면 '이전 구매 복원' 으로 플러스와 목소리를 이어 쓴다 |

- en-US 는 상한까지 1자 남았다 — R1·R2 를 붙일 때는 다른 줄을 줄여야 한다.
- 짧은 설명·결제 문단은 (E) 와 같다(`plan-gates.md` 「신규 1개월 무료」).

### ko-KR (2797/4000)

```text
좋아하는 목소리로 깨는 아침.

알람톡(AlarmTalk · アラームトーク)은 목소리로 깨워 주는 알람이에요.
• 무료: 기본 목소리 4종이 기상 인사·날씨·운세·응원·약 같은 준비된 문구를 읽어 줘요.
• 플러스: 내 목소리나 허락받은 목소리를 등록하면, AI 음성 합성으로 그 목소리가 녹음에 없던 새 문장도 읽어 줘요.
수학 문제나 흔들기 같은 해제 미션 없이, 듣고 싶은 목소리로 일어나요.

■ 무료: 기본 목소리 알람
• 알람은 요일마다 반복하거나 한 번만 울리게 만들 수 있어요.
• 기본 목소리 4종(시우·미나·도현·애니)이 앱 언어(한국어·영어·일본어)로 알람을 읽어 줘요. 목소리 대신 알람음으로 울리게 할 수도 있어요.
• 문구는 날씨·운세·응원·약 중에서 골라요.
  ◦ 날씨: 그날 날씨(맑음·비·눈·미세먼지·더위·추위 등)에 맞는 문구. 지역은 대한민국·일본·미국의 지역 목록에서 골라요.
  ◦ 운세: 성별·생년월일·태어난 시간으로 고르는, 재미로 보는 오늘의 운세
  ◦ 응원·약: 울릴 때마다 미리 준비된 다음 문구로 바뀌어요.
• 직접 입력: 내가 쓴 문장을 AI가 기본 목소리로 읽어 줘요. 새로 만들기는 월 3회예요. 무료 3회를 다 쓴 뒤 광고를 끝까지 보면 기본 목소리로 한 번 더 만들 수 있어요(광고로 받는 횟수는 한 달에 최대 10번).
• 미리 들어 보기: 무료 계정도 결제 전에 녹음하거나 음성 파일을 올려 그 목소리로 만든 인사 한 문장을 들어 볼 수 있어요. 저장해서 알람에 쓰려면 플러스가 필요하고, 저장하지 않은 목소리와 녹음은 1시간 뒤 삭제돼요.
• 무료 계정은 알람 목록과 목소리 목록 맨 아래에 배너 광고가 보여요. 알람이 울리는 화면에는 광고가 없어요.
• 공휴일에는 끄기(대체·임시 공휴일 포함, 한국·일본·미국 달력), 다시 울림, 목소리 크기 조절도 있어요.

■ 플러스: 등록한 목소리로 새 문장까지
• 앱에서 녹음하거나 음성 파일(12초~2분)을 올려 목소리 1개를 등록해요. 본인 목소리이거나, 권리를 가진 사람에게 허락받은 목소리만 등록할 수 있어요.
• 등록한 목소리는 AI 음성 합성으로 녹음에 없던 문장을 읽어요. 기본 목소리와 같은 준비된 문구(기상 인사·날씨·운세·응원·약)를 쓰고, 음성은 서버에서 미리 만들어 폰에 받아 둬요.
• 직접 입력: 내가 쓴 문장을 등록한 목소리로도 AI가 읽어 줘요. 새로 만들기는 기본 목소리와 합쳐 월 30회예요.
• 알람을 읽어 줄 언어는 한국어·영어·일본어 중에서 골라요.
• 목소리는 한 계정에 1개, 등록·교체는 한 달에 한 번 할 수 있어요.
• 플러스는 광고가 없어요.

■ 믿고 맡기는 알람
• 울리는 순간에는 인터넷이 필요 없어요. 소리를 미리 폰에 받아 두어 비행기 모드에서도 제시간에 울려요.
• 잠금 화면에서도 울리고, 알람이 울리는 동안 목소리를 반복해서 들려줘요.

■ 목소리와 개인정보
• 등록한 목소리는 내 알람에만 쓰이고, 원본 음성을 앱 밖으로 내려받는 기능은 없어요.
• 이용권이 끝나 무료로 돌아가도 알람은 남고, 등록한 목소리를 쓰던 알람은 기본 목소리(미나)로 울려요. 등록한 목소리는 3일 보관한 뒤 삭제돼요(3일 안에 이용권을 다시 시작하면 원래 목소리로 돌아와요).
• 설정에서 '데이터 삭제'를 누르면 이 폰의 알람과 설정이 지워지고, 서버에 저장된 데이터(목소리·직접 입력 문구와 그 음성 등)는 30일 뒤 삭제돼요. 단, 법령이나 처리방침에 따라 따로 보관하는 기록(결제·거래 기록은 최대 5년 등)과 백업·로그는 각 보관 기간이 끝나면 삭제돼요.
• 음성 생체정보 처리 동의를 철회하면 등록한 목소리와 녹음 원본이 삭제돼요.

■ 이용 안내
• 로그인 없이 바로 써요. 이메일이나 SNS 계정을 받지 않아요.
• 목소리 등록과 문구 준비에는 인터넷이 필요해요.
• 알람 권한을 허용해야 제시간에 울려요.
• 직접 입력 횟수는 한국 시간 매월 1일에 다시 채워지고, 이 폰에 남아 있는 음성을 다시 쓰면 줄지 않아요.
• 앱 화면은 한국어·영어·일본어를 지원해요.

■ Android에서
• 폰을 바꾸거나 다시 설치하면 이용권 화면의 '이전 구매 복원'으로 플러스와 등록한 목소리를 이어 써요.
• 진동 패턴 17가지와 알람음 크기를 알람마다 고르고, 울리는 화면에서 다시 울림 간격을 1분씩 바꿀 수 있어요.
• 잠겨 있거나 앱을 보고 있으면 전체 화면으로, 다른 화면을 쓰는 중이면 배너로 울려요.
• 재부팅·시간대 변경·시각 변경 뒤에도 알람을 다시 예약해요.

■ 이용권과 결제
플러스는 매월 자동 갱신되는 Google Play 정기 결제예요. 처음 구독하면 1개월 무료 체험이 적용될 수 있고(대상은 Google Play가 정해요), 체험이 끝나면 자동으로 결제돼요. 가격과 갱신 조건은 앱의 구매 화면에서 확인할 수 있어요. Google Play 스토어의 [결제 및 정기 결제]에서 해지하면 이번 결제 기간(무료 체험 포함)이 끝날 때까지 쓸 수 있고, 체험 중에 해지하면 결제되지 않아요.

■ 권한
• 필수: 알림·정확한 알람·전체 화면 알림(제시간에, 잠금 화면에서 울리기), 포그라운드 서비스(울리는 동안 소리 유지, 목소리 문구 받기), 오디오 설정·절전 해제·진동, 재부팅 뒤 재예약, 네트워크(울리는 순간에는 쓰지 않음)
• 선택: 마이크(녹음할 때). 허용하지 않아도 기본 목소리와 음성 파일 업로드는 쓸 수 있어요.
• 알람 해제를 막는 기기 관리자 권한이나 접근성 권한은 쓰지 않아요.

개인정보 처리방침: https://alarm-talk.com/privacy/
이용약관: https://alarm-talk.com/terms/
고객 지원: https://alarm-talk.com/contact/
```

### en-US (3888/4000)

```text
Wake up to a voice you love.

AlarmTalk (알람톡 · アラームトーク) wakes you with a voice.
• Free: four default voices read ready-made messages like weather, fortune and encouragement.
• Plus: AI speech synthesis lets a voice you register read new messages it never recorded.
No math, no shaking.

■ Free
• Repeating or one-time alarms
• Four default voices speak the app language (English, Korean or Japanese), or use an alarm sound
• Messages: Weather (the day's weather, from rain to poor air; regions in Korea, Japan and the US), Fortune (for fun, from gender, birth date and time), Encouragement and Meds (each ring plays the next prepared one)
• Type it yourself: AI reads your text in a default voice (3 new a month). After those, watching an ad to the end gives one more (up to 10 a month)
• Preview before paying: record or upload audio on a free account to hear one greeting in that voice. Saving it needs Plus; anything unsaved is deleted after 1 hour
• Free accounts see banner ads below the alarm and voice lists, never on the ringing screen
• Turn off on holidays (incl. substitute and temporary holidays; Korea, Japan or US), snooze, voice volume

■ Plus
• Register one voice per account, once a month, by recording or uploading audio (12 sec to 2 min): yours, or one you have permission to use
• Wake-up, weather, fortune, encouragement and meds messages in that voice are made in advance on our servers and downloaded to your phone, using the same prepared messages as the default voices
• Type it yourself in that voice too (30 new a month, shared with default voices)
• No ads on Plus
• Messages in Korean, English or Japanese

■ Reliable and private
• Rings on time offline (sounds are saved in advance, even in airplane mode), on the lock screen, repeating the voice while it rings
• Your registered voice is used only for your own alarms, and original recordings can't be downloaded from the app
• If your plan ends, alarms stay, and those that used your registered voice ring in a default voice (Mina); your voice is deleted after 3 days unless you restart a plan
• Delete data in Settings erases the alarms and settings on this phone; your server data (voices, typed messages and their audio, etc.) is deleted after 30 days. Records kept by law or our Privacy Policy (e.g., payment records, up to 5 years), backups and logs are deleted when retention ends
• Withdrawing voice biometric consent deletes your voice and original recordings

■ Good to know
• No sign-in needed; registering a voice and preparing messages need internet
• Allow alarm permission so alarms ring on time
• Typed-message counts refill on the 1st of each month (Korea time); reusing audio that's still on this phone doesn't count

■ On Android
• New phone or reinstall? Restore purchases on the plan screen to keep Plus and your voice
• 17 vibration patterns and alarm sound volume per alarm; change snooze time in 1-minute steps while it rings
• Full screen when locked or in the app, a banner otherwise
• Reschedules after reboot, time or time-zone changes

■ Plans and billing
Plus is a monthly auto-renewing Google Play subscription; the price and terms are in the app. First-time subscribers may get a 1-month free trial (Google Play decides who qualifies), and it is charged automatically when the trial ends. If you cancel in Google Play, you keep access until the period ends (including a free trial), and cancelling during the trial means no charge.

■ Permissions
• Required: notifications, exact alarms, full-screen alerts, foreground service, audio settings, wake lock, vibrate, boot and network (not used to ring)
• Optional: microphone, to record (not needed for default voices or audio upload)
• No device admin or accessibility permissions

Privacy Policy: https://alarm-talk.com/en/privacy/
Terms of Service: https://alarm-talk.com/en/terms/
Support: https://alarm-talk.com/en/contact/
```

### ja-JP (2627/4000)

```text
好きな声で目覚める朝を。

アラームトーク(AlarmTalk・알람톡)は、声で起こしてくれるアラームです。
• 無料：基本の声4種類が、起床のあいさつ・天気・運勢・応援・薬など、あらかじめ用意されたメッセージを読み上げます。
• プラス：自分の声や許可を得た声を登録すると、AI音声合成で、録音にない新しいメッセージもその声が読み上げます。
計算問題やシェイクのようなミッションはなく、聞きたい声で目を覚ませます。

■ 無料：基本の声のアラーム
• 曜日ごとの繰り返しも、1回だけのアラームも設定できます。
• 基本の声4種類が、アプリの言語(日本語・韓国語・英語)でアラームを読み上げます。声の代わりにアラーム音で鳴らすこともできます。
• メッセージは天気・運勢・応援・薬から選べます。
  ◦ 天気：その日の天気(晴れ・雨・雪・PM2.5・暑さ・寒さなど)に合わせたメッセージ。地域は韓国・日本・アメリカの地域一覧から選びます。
  ◦ 運勢：性別・生年月日・生まれた時間から選ぶ、お楽しみの今日の運勢
  ◦ 応援・薬：鳴るたびに、あらかじめ用意された次のメッセージに切り替わります。
• 自分で入力：書いた文をAIが基本の声で読み上げます。新しく作れるのは月3回までです。無料の3回を使い切ったあと広告を最後まで見ると、基本の声でもう1回作れます(広告で受け取れるのは月10回まで)。
• 試聴：無料アカウントでも、支払い前に録音するか音声ファイルをアップロードして、その声で作ったあいさつを1文試聴できます。保存してアラームに使うにはプラスが必要で、保存していない声と録音は1時間後に削除されます。
• 無料アカウントでは、アラーム一覧と声の一覧の一番下にバナー広告が表示されます。アラームが鳴る画面には広告はありません。
• 祝日はオフにする(振替休日・臨時祝日を含む。日本・韓国・米国のカレンダー)、スヌーズ、声の音量調整も使えます。

■ プラス：登録した声で新しいメッセージも
• アプリで録音するか、音声ファイル(12秒〜2分)をアップロードして、声を1つ登録します。登録できるのは、本人の声か、権利を持つ人から許可を得た声だけです。
• 登録した声は、AI音声合成で録音にない文を読み上げます。基本の声と同じ、あらかじめ用意されたメッセージ(起床のあいさつ・天気・運勢・応援・薬)を使い、音声はサーバーであらかじめ作ってスマホにダウンロードします。
• 自分で入力：書いた文を、登録した声でもAIが読み上げます。新しく作れるのは基本の声と合わせて月30回までです。
• 読み上げる言語は、日本語・韓国語・英語から選べます。
• 声は1アカウントに1つ。登録・変更は月1回までです。
• プラスでは広告は表示されません。

■ 安心して任せられるアラーム
• 鳴る瞬間にインターネットは不要です。音をあらかじめスマホに保存するので、機内モードでも時間どおりに鳴ります。
• ロック画面でも鳴り、アラームが鳴っている間は声を繰り返し流します。

■ 声とプライバシー
• 登録した声は自分のアラームにだけ使われます。元の音声をアプリの外にダウンロードする機能はありません。
• プランが終わって無料に戻ってもアラームは残り、登録した声を使っていたアラームは基本の声(ミナ)で鳴ります。登録した声は3日間保管したあと削除されます(3日以内にプランを再開すれば元の声に戻ります)。
• 設定の「データを削除」を押すと、このスマホのアラームと設定が消え、サーバーに保存されたデータ(声・入力したメッセージとその音声など)は30日後に削除されます。ただし、法令やプライバシーポリシーに基づき別途保管する記録(決済・取引記録は最長5年など)とバックアップ・ログは、それぞれの保管期間が終わると削除されます。
• 音声の生体情報の処理への同意を撤回すると、登録した声と元の録音が削除されます。

■ ご利用にあたって
• ログインは不要です。メールやSNSアカウントは受け取りません。
• 声の登録とメッセージの準備にはインターネット接続が必要です。
• 時間どおりに鳴らすには、アラームの権限を許可してください。
• 自分で入力の回数は韓国時間の毎月1日にまた使えるようになり、このスマホに残っている音声をもう一度使っても減りません。
• アプリは日本語・韓国語・英語に対応しています。

■ Androidでは
• 機種変更や再インストールのときは、プラン画面の「以前の購入を復元」でプラスと登録した声を引き継げます。
• 17種類の振動パターンとアラーム音の音量をアラームごとに選べ、鳴動画面でスヌーズ間隔を1分ずつ変えられます。
• ロック中やアプリを開いているときは全画面で、それ以外のときはバナーで鳴ります。
• 再起動・タイムゾーン変更・時刻変更のあともアラームを再設定します。

■ プランとお支払い
プラスは毎月自動更新されるGoogle Playの定期購入です。はじめて購読する方には1か月の無料体験が適用されることがあり(対象はGoogle Playが決めます)、体験が終わると自動で請求されます。料金と更新条件はアプリの購入画面でご確認いただけます。Google Playストアの[お支払いと定期購入]で解約すると、現在の請求期間(無料体験を含む)が終わるまで使え、体験中に解約すれば請求されません。

■ 権限
• 必須：通知・正確なアラーム・全画面通知(時間どおりに、ロック画面で鳴らす)、フォアグラウンドサービス(鳴動中の再生維持、声のメッセージの保存)、オーディオ設定・スリープ解除・バイブレーション、再起動後の再設定、ネットワーク(鳴る瞬間には使いません)
• 任意：マイク(録音するとき)。許可しなくても、基本の声と音声ファイルのアップロードは使えます。
• アラームの解除を妨げる端末管理者権限やユーザー補助(アクセシビリティ)権限は使用しません。

プライバシーポリシー: https://alarm-talk.com/ja/privacy/
利用規約: https://alarm-talk.com/ja/terms/
サポート: https://alarm-talk.com/ja/contact/
```

## 결제 문단 끝에 붙일 문장 (R1 · R2)

'■ 이용권과 결제' 문단의 마지막 문장 바로 뒤에 붙인다(ko·en 은 앞에 공백 한 칸, ja 는 공백 없이).

**ko-KR** — R1 (52자)

```text
앱의 이용권 화면에서 '종료일에 해지'를 골라도 이번 결제 기간이 끝날 때까지 쓸 수 있어요.
```

R2 (101자)

```text
Google Play 정기 결제를 직접 하고 있다면 앱에서 '지금 해지'를 골라 바로 끝낼 수도 있고, 이때 남은 기간에 해당하는 금액은 Google Play를 통해 비례 환불돼요.
```

**en-US** — R1 (59자)

```text
Choosing "Cancel on the end date" in the app does the same.
```

R2 (117자)

```text
If you pay via Google Play yourself, "Cancel now" in the app ends it at once with a prorated refund from Google Play.
```

**ja-JP** — R1 (42자)

```text
アプリのプラン画面で「終了日に解約」を選んでも、現在の請求期間が終わるまで使えます。
```

R2 (100자)

```text
ご自身でGoogle Playの定期購入をしている場合は、アプリで「今すぐ解約」を選んですぐに終了することもでき、その場合は残りの期間に応じた金額がGoogle Playを通じて日割りで返金されます。
```

## 길이

| 칸 | 상한 | ko-KR | en-US | ja-JP |
|---|---|---|---|---|
| 제목 | 30 | 14 | 28 | 16 |
| 짧은 설명 | 80 | 61 | 80 | 49 |
| 전체 설명 — (F) | 4000 | 2797 | 3888 | 2627 |
| R1 · R2 를 붙이면 더해지는 글자(앞 공백 포함) | — | +53 · +102 | +60 · +118 | +42 · +100 |

글자 수는 유니코드 코드 포인트 수이고 줄바꿈은 1자로 센다. 문구를 고치면 다시 센다.
