# Google Play 결제 연동

> 지금 상태만 적는다. 구독 상품 `personal_monthly` 는 `com.alarmtalk.app` 에서 판매 중이고, 구매·서버 검증·RTDN 이 운영에서 돈다.
> 가격과 원가 구조는 [`PRICING.md`](./PRICING.md), 이용권 규칙은 [`docs/spec/plan-gates.md`](docs/spec/plan-gates.md).

## 1. 구성

| 영역 | 위치 |
| --- | --- |
| Billing 라이브러리 | `apps/android-native/app/build.gradle.kts` (`billing-ktx`. `BILLING` 권한은 라이브러리 매니페스트가 병합한다) |
| 구매 플로우(연결·조회·구매·재전송) | `apps/android-native/.../billing/PlayBillingManager.kt` |
| 구매 뒤 서버 확인 호출 | `.../ui/main/MainViewModelBillingActions.kt` |
| 서버 검증·acknowledge | `POST /api/billing/google/confirm` (`packages/backend/src/routes/billing-google.ts`) |
| RTDN 웹훅(갱신·해지·환불 동기화) | `POST /api/billing/google/rtdn` (`packages/backend/src/routes/billing-google-rtdn.ts`) |

## 2. 상품

| 상품 ID | 종류 | 가격 | 오퍼 |
| --- | --- | ---: | --- |
| `personal_monthly` | 자동 갱신 구독, 기본 요금제 `monthly` | 3,900원 | `free-trial-1m` (이 구독을 산 적 없는 사용자에게 1개월 0원 1회) |

상품 ID 를 정하는 곳은 셋이고 함께 맞춘다.

1. Android: `PlayBillingManager.kt` 의 `PlayBillingProducts`
2. 서버: `packages/backend/src/lib/play-subscriptions.ts` 의 `googlePlanKeyFromProductId`
3. DB `plans` 시드: `packages/backend/src/lib/migrations.ts`

파는 상품은 이것 하나다. 콘솔에 남아 있는 옛 상품(1회성 `personal_gift_1m`, 구독 `couple_monthly`·`family_monthly`)은 지우지 않고 꺼 둔 것이다. 다시 켜지 않는다. 서버는 그 상품들의 구매를 400 `UNKNOWN_PRODUCT` 로 돌려준다. 할인·무료 이용은 Play 프로모션 코드와 무료 체험 오퍼로만 준다.

## 3. 가격은 두 곳에 있다

- **Play Console 가격이 실제 청구 가격이다.** 통화, 부가세, 결제는 Play 가 처리한다.
- **DB `plans.price_krw` 는 앱 표시용이다.** Play 가격과 같게 둔다. 바꿀 때는 `migrations.ts` 끝에 새 마이그레이션을 추가한다(이미 적용된 마이그레이션은 고치지 않는다).

```ts
{
  id: <다음 번호>,
  name: 'plan-price-update',
  statements: [`UPDATE plans SET price_krw = <가격> WHERE key = 'personal'`],
},
```

## 4. 서버 비밀값

아래 셋이 없으면 검증·RTDN 라우트가 503(`GOOGLE_BILLING_UNCONFIGURED` / `RTDN_UNCONFIGURED`)을 낸다. `scripts/sync-worker-secrets.ts` 의 동기화 대상이라 `.dev.vars.{dev,prod}` 에 넣고 `npm run secrets:sync:{dev,prod}` 로 올린다.

- `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`: Play Developer API 서비스 계정 키(Play Console 에서 재무 데이터 보기·주문 관리 권한)
- `ANDROID_PACKAGE_NAME`: 운영은 `com.alarmtalk.app`
- `GOOGLE_RTDN_VERIFICATION_TOKEN`: RTDN push URL 의 `?token=` 값과 같아야 한다

## 5. RTDN 연결

Play Console 의 수익 창출 설정에서 Cloud Pub/Sub 토픽을 지정하고, push 구독 URL 을 `https://api.alarm-talk.com/api/billing/google/rtdn?token=<토큰>` 으로 둔다. 토픽에는 `google-play-developer-notifications@system.gserviceaccount.com` 의 게시 권한이 있어야 한다.

## 6. 확인하는 방법

1. 서버 테스트: `cd packages/backend && npm test -- billing`
2. 내부 테스트 트랙 빌드에서 라이선스 테스터 계정으로 구매한다. `confirm` 이 200 이고 `users.plan` 이 `plus` 가 되는지 본다. 결제 테스트는 Play 에 올라간 빌드에서만 된다.
3. Play 에서 구독을 해지하고, RTDN 으로 `cancel_at_period_end` 가 반영되는지 본다.
