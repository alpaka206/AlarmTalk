/**
 * `sync-worker-secrets.ts` 가 워커에 올리는 키 목록과 고르는 규칙.
 *
 * 스크립트 본문은 실행하면 곧바로 `wrangler secret bulk` 를 부르므로 테스트가 가져다 쓸 수
 * 없다 — 그래서 **고르는 규칙만** 여기 따로 둔다(`test/worker-secret-keys.test.ts` 가 잠근다).
 */

export const WORKER_SECRET_KEYS = [
  'ELEVENLABS_API_KEY',
  // `ELEVENLABS_TTS_MODEL_ID` 는 없앴다(2026-09-30) — 합성 모델은 `lib/tts-model.ts` 의 `TTS_MODEL_ID` 상수가
  // 정한다. 워커에 값이 남아 있어도 코드가 읽지 않는다(치울 거면 `wrangler secret delete ELEVENLABS_TTS_MODEL_ID
  // --env <dev|production>`).
  'TURSO_DATABASE_URL',
  'TURSO_AUTH_TOKEN',
  'GOOGLE_CLIENT_ID',
  // `GOOGLE_VERTEX_*` 는 없앴다(2026-12-06) — Gemini(Vertex)를 쓰는 코드가 없다. 워커에 남은 옛 값은 코드가 읽지 않으니
  // `wrangler secret delete GOOGLE_VERTEX_CREDENTIALS_JSON --env <dev|production>` 로 치운다(`GOOGLE_VERTEX_LOCATION`·
  // `GOOGLE_VERTEX_MODEL` 도 같다. `.dev.vars.*` 의 줄은 여기 없는 키라 올라가지 않는다).
  'RESEND_API_KEY',
  'AUTH_EMAIL_FROM',
  'AUTH_EMAIL_REPLY_TO',
  'JWT_SECRET',
  'PASSWORD_PEPPER',
  'INIT_DB_SECRET',
  'SENTRY_DSN',
  'FIREBASE_PROJECT_ID',
  // 푸시(FCM) 서비스계정 + 결제(Google Play) + 공휴일(KR).
  // 백엔드가 읽는데 sync 목록에서 빠져 있어 추가. 빈 값은 자동 skip.
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
  'ANDROID_PACKAGE_NAME',
  // 관리자 콘솔 스토어 다운로드 — Play 통계 보고서 버킷(`gs://pubsite_prod_rev_…`). 비밀은 아니지만 같은 길로 올린다. 빈 값은 skip.
  'PLAY_REPORTS_BUCKET',
  'GOOGLE_RTDN_VERIFICATION_TOKEN',
  'ADMIN_SECRET',
  // 관리자 콘솔 시험 발송의 기본 받는 사람(이메일) — 저장소가 공개라 코드에 두지 않는다. 빈 값은 skip.
  'ADMIN_TEST_PUSH_EMAIL',
  'KASI_SERVICE_KEY',
  // 기상청 단기예보 서비스 키(일반 인증키 Decoding) — 한국 지역 날씨(`lib/weather-kma.ts`). 필수는 아니다
  // (dev 에는 없을 수 있다 — 없으면 KR 날씨만 미해결, 운영은 슬롯마다 경보).
  // `OPEN_METEO_API_KEY` 는 없앴다(2026-10-01 — 날씨 원천을 나라별 공식 예보로 바꿨다). 워커에 남은 값은 코드가
  // 읽지 않으니 `wrangler secret delete OPEN_METEO_API_KEY --env <dev|production>` 로 치운다.
  'KMA_SERVICE_KEY',
  // Apple — **세 갈래이고 키가 서로 다르다.** 빈 값은 자동 skip.
  //  1) 로그인 검증: APPLE_BUNDLE_ID 하나(애플 공개키 JWKS 검증이라 비밀키 불필요)
  //  2) 탈퇴 시 연결 해제: APPLE_TEAM_ID + APPLE_SIGNIN_* (Sign in with Apple 키)
  //  3) 결제 검증: APPLE_ISSUER_ID + APPLE_KEY_ID + APPLE_PRIVATE_KEY
  //     (App Store Server API 키 — 2)와 **다른 키**다. 한 이름에 몰면 결제가 죽는다.)
  'APPLE_BUNDLE_ID',
  'APPLE_TEAM_ID',
  'APPLE_SIGNIN_KEY_ID',
  'APPLE_SIGNIN_PRIVATE_KEY',
  'APPLE_ISSUER_ID',
  'APPLE_KEY_ID',
  'APPLE_PRIVATE_KEY',
  //  5) 스토어 다운로드(App Store Connect API — 분석 보고서): ASC_API_* (+ APPLE_BUNDLE_ID 재사용). 위 셋과 다른 키다.
  'ASC_API_ISSUER_ID',
  'ASC_API_KEY_ID',
  'ASC_API_PRIVATE_KEY',
  //  4) 푸시(APNs): APNS_KEY_ID + APNS_PRIVATE_KEY (+ APPLE_TEAM_ID 재사용)
  'APNS_KEY_ID',
  'APNS_PRIVATE_KEY',
  // AdMob 보상형 광고 단위(쉼표 구분) — 서버 확인 콜백(`routes/ads.ts`)이 이 단위만 적립한다. 비어 있으면 광고 보상이
  // 꺼진다(`docs/spec/ad-rewards.md`). 비밀은 아니지만 환경별로 달라 같은 길로 올린다(코덱스 #924).
  'ADMOB_REWARDED_AD_UNITS',
  // 광고 **신규 시청** 스위치(`true` 면 켜짐). 비거나 다른 값이면 새 승인 세션을 만들지 않는다 — 이미 승인한 시청의 정산은
  // 그대로다(`lib/ad-reward-sessions.ts` `adRewardViewingEnabled`). 운영 연결 전까지 비워 둔다.
  'ADMOB_REWARDED_ADS_ENABLED',
  // 카카오 어드민 키 — 탈퇴 파기 뒤 카카오 연결 끊기(`lib/kakao-oauth.ts` `unlinkKakaoUser`). 로그인 확인에는 필요 없다
  // (앱 ID 는 wrangler.toml 의 `KAKAO_APP_ID`). 비어 있으면 skip — 파기 때 연결을 못 끊고 경보가 올라간다.
  'KAKAO_ADMIN_KEY',
  // `PERSO_API_KEY`(랜딩 이벤트 메시지 클립)는 없앴다(2026-12-07 — 이벤트 페이지와 함께). 워커에 남은 값은 코드가 읽지
  // 않으니 `wrangler secret delete PERSO_API_KEY --env <dev|production>` 로 치운다.
  // `PERSONAL_PROMO_STARTS_AT`(기간 한정 개인 플랜의 시작 스위치)는 없앴다(2026-11-23 — 그 행사와 함께). 워커에 남은 값은
  // 코드가 읽지 않으니 `wrangler secret delete PERSONAL_PROMO_STARTS_AT --env <dev|production>` 로 치운다(`.dev.vars.*` 의
  // 줄은 여기 없는 키라 올라가지 않는다).
  // 합성 예산(`lib/tts-budget.ts`) — 운영자가 정하는 숫자. 비어 있으면 대량 작업은 dry-run, 공급자 잔여는 조회하지 않는다.
  'TTS_RERENDER_BATCH_MAX_CHARS',
  'TTS_RERENDER_CONCURRENCY',
  'TTS_PROVIDER_REMAINING_ALERT_CHARS',
] as const;

/**
 * **dev 에만 올리는 키.** production 파일에 값이 있으면 동기화 자체를 거절한다.
 *
 * - `TTS_DEV_MONTHLY_CHAR_BUDGET` — dev 의 월 합성 글자 상한. 운영 요청을 이 숫자로 막지 않는다(워커도 production 에서는
 *   읽지 않는다 — `lib/tts-budget.ts`).
 * - `PERSONAL_PROMO_ENDS_AT`(기간 한정 개인 플랜의 리허설용 끝)는 없앴다(2026-11-23). dev 워커에 남은 값은
 *   `wrangler secret delete PERSONAL_PROMO_ENDS_AT --env dev` 로 치운다.
 */
export const DEV_ONLY_SECRET_KEYS = ['TTS_DEV_MONTHLY_CHAR_BUDGET'] as const;

export const REQUIRED_SECRET_KEYS = [
  'TURSO_DATABASE_URL',
  'TURSO_AUTH_TOKEN',
  'GOOGLE_CLIENT_ID',
  'JWT_SECRET',
  'PASSWORD_PEPPER',
] as const;

export type WorkerEnvName = 'dev' | 'production';

/**
 * 파일에서 읽은 값 중 이 환경에 올릴 것만 고른다. 빈 값은 건너뛴다(올리지도 지우지도 않는다 —
 * 이미 올라간 값을 지우려면 `wrangler secret delete` 를 써야 한다).
 * @throws production 인데 dev 전용 키에 값이 있으면.
 */
export function selectWorkerSecrets(
  envName: WorkerEnvName,
  values: Record<string, string | undefined>,
): Record<string, string> {
  if (envName === 'production') {
    const leaked = DEV_ONLY_SECRET_KEYS.filter((key) => values[key]?.trim());
    if (leaked.length > 0) {
      throw new Error(
        `${leaked.join(', ')}: dev 전용 키다 — production 에 올리지 않는다(파일에서 지울 것).`,
      );
    }
  }
  const keys: readonly string[] =
    envName === 'production'
      ? WORKER_SECRET_KEYS
      : [...WORKER_SECRET_KEYS, ...DEV_ONLY_SECRET_KEYS];
  const secrets: Record<string, string> = {};
  for (const key of keys) {
    const value = values[key];
    if (value?.trim()) secrets[key] = value;
  }
  return secrets;
}
