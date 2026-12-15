/**
 * 광고 수익(AdMob) — **하루 여러 번 받아 적고**(크론), 개요 화면이 읽는다. `docs/spec/admin-console.md` 「광고 수익」.
 *
 * AdMob API 는 서비스 계정을 받지 않는다 — AdMob 계정 주인이 한 번 허용한 OAuth 갱신 토큰으로 읽는다(읽기 전용 범위).
 * 표(마이그레이션 #162)
 *  - `ad_revenue_daily`: 날짜 × 플랫폼 × 광고 형식 → 예상 수익(마이크로 단위)·노출·클릭·요청. 같은 칸을 다시 받으면 덮는다.
 *    날짜는 **AdMob 보고서의 날짜**다(계정 시간대) — 한국 시각으로 다시 자를 수 없다.
 *  - `ad_revenue_sync`: 마지막 시도·성공 시각, 마지막 오류, 받아 본 날짜 범위(그 안에서 줄이 없는 날은 0 이다).
 * 어느 표에도 사람을 가리키는 값이 없다(AdMob 이 모아 준 숫자뿐이다).
 */
import type { Client } from '@libsql/client/web';
import type { Env } from '../../types';
import { logStructured } from '../logger';

/** 화면에 그대로 보여도 되는 오류(바깥 응답 본문은 싣지 않는다). */
export class AdRevenueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdRevenueError';
  }
}

/** 한 회차가 다시 받는 날 수 — AdMob 은 며칠 동안 숫자를 고친다(예상 수익). */
export const AD_REVENUE_LOOKBACK_DAYS = 14;
/** 수익을 받는 통화. 마이크로 단위(1원 = 1,000,000)로 온다. */
export const AD_REVENUE_CURRENCY = 'KRW';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REPORT_URL = (publisher: string) => `https://admob.googleapis.com/v1/accounts/${publisher}/networkReport:generate`;
const PUBLISHER_RE = /^pub-\d{6,24}$/;

type AdEnv = Pick<
  Partial<Env>,
  | 'ADMOB_REPORT_CLIENT_ID'
  | 'ADMOB_REPORT_CLIENT_SECRET'
  | 'ADMOB_REPORT_REFRESH_TOKEN'
  | 'ADMOB_PUBLISHER_ID'
  | 'ADMOB_REWARDED_AD_UNITS'
>;

/** 게시자 id(`pub-…`). 따로 넣지 않았으면 보상형 광고 단위의 전체 id(`ca-app-pub-…/…`)에서 읽는다. */
export function adPublisherId(env: AdEnv): string | null {
  const explicit = env.ADMOB_PUBLISHER_ID?.trim();
  if (explicit) return PUBLISHER_RE.test(explicit) ? explicit : null;
  const m = /ca-app-(pub-\d{6,24})\//.exec(env.ADMOB_REWARDED_AD_UNITS ?? '');
  return m ? m[1]! : null;
}

/** 빠진 설정 이름(화면의 '필요한 설정'). 비어 있으면 연결된 것이다. */
export function adRevenueMissingSettings(env: AdEnv): string[] {
  const missing: string[] = [];
  if (!env.ADMOB_REPORT_CLIENT_ID?.trim()) missing.push('ADMOB_REPORT_CLIENT_ID');
  if (!env.ADMOB_REPORT_CLIENT_SECRET?.trim()) missing.push('ADMOB_REPORT_CLIENT_SECRET');
  if (!env.ADMOB_REPORT_REFRESH_TOKEN?.trim()) missing.push('ADMOB_REPORT_REFRESH_TOKEN');
  if (!adPublisherId(env)) missing.push('ADMOB_PUBLISHER_ID');
  return missing;
}

export interface AdRevenueRow {
  day: string;
  platform: string;
  format: string;
  earningsMicros: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  matchedRequests: number;
}

function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function dateParts(day: string): { year: number; month: number; day: number } {
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)) };
}

function num(value: unknown): number {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/**
 * 보고서 응답 → 줄. 응답은 `header`·`row`·`footer` 중 하나를 가진 객체의 **배열**이다(스트림을 REST 가 배열로 준다).
 * 모양이 다르면 던진다 — 조용히 0 줄로 읽으면 '수익 없음' 으로 보인다.
 */
export function parseNetworkReport(body: unknown): AdRevenueRow[] {
  if (!Array.isArray(body)) throw new AdRevenueError('AdMob 보고서 모양이 달라 읽지 못했어요');
  const rows: AdRevenueRow[] = [];
  let sawFooter = false;
  for (const item of body) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (o.footer) sawFooter = true;
    const row = o.row as { dimensionValues?: Record<string, { value?: unknown }>; metricValues?: Record<string, Record<string, unknown>> } | undefined;
    if (!row) continue;
    const date = String(row.dimensionValues?.DATE?.value ?? '');
    if (!/^\d{8}$/.test(date)) throw new AdRevenueError('AdMob 보고서의 날짜를 읽지 못했어요');
    // 줄은 있는데 지표가 빠져 있으면 0 으로 읽는다 — AdMob 은 값이 0 인 지표를 싣지 않는다(proto3 JSON 의 기본값 생략).
    // 줄 자체가 없는 날과는 다르다: 그쪽은 받아 본 범위로 가른다(`loadAdRevenue`).
    const metric = (name: string, key: 'microsValue' | 'integerValue') => num(row.metricValues?.[name]?.[key]);
    rows.push({
      day: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
      platform: String(row.dimensionValues?.PLATFORM?.value ?? 'unknown').toLowerCase().slice(0, 32),
      format: String(row.dimensionValues?.FORMAT?.value ?? 'unknown').toLowerCase().slice(0, 32),
      earningsMicros: Math.round(metric('ESTIMATED_EARNINGS', 'microsValue')),
      impressions: Math.round(metric('IMPRESSIONS', 'integerValue')),
      clicks: Math.round(metric('CLICKS', 'integerValue')),
      adRequests: Math.round(metric('AD_REQUESTS', 'integerValue')),
      matchedRequests: Math.round(metric('MATCHED_REQUESTS', 'integerValue')),
    });
  }
  if (!sawFooter) throw new AdRevenueError('AdMob 보고서가 끝까지 오지 않았어요');
  return rows;
}

/**
 * 응답 본문을 JSON 으로 읽는다. ⚠ 파싱 예외를 그대로 던지지 말 것 — `SyntaxError` 의 메시지에 본문 일부가 실려 크론 로그와
 * Sentry 로 올라간다(코덱스 #1037). 고정 문장으로 바꾼다.
 */
async function readJson(res: Response, what: string): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new AdRevenueError(`${what} 응답을 읽지 못했어요`);
  }
}

/** 갱신 토큰 → 접근 토큰 → 보고서. 하위 요청 2 개. */
export async function fetchAdRevenue(env: AdEnv, from: string, to: string, fetchImpl: typeof fetch = fetch): Promise<AdRevenueRow[]> {
  const publisher = adPublisherId(env);
  if (!publisher) throw new AdRevenueError('게시자 id 가 없어요');
  const tokenRes = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.ADMOB_REPORT_CLIENT_ID!.trim(),
      client_secret: env.ADMOB_REPORT_CLIENT_SECRET!.trim(),
      refresh_token: env.ADMOB_REPORT_REFRESH_TOKEN!.trim(),
    }).toString(),
  });
  if (!tokenRes.ok) {
    // 400 `invalid_grant` 는 허용이 풀렸다는 뜻이다(철회·동의 화면이 '테스트' 상태라 7일 만료) — 다시 허용해야 한다.
    throw new AdRevenueError(
      tokenRes.status === 400 || tokenRes.status === 401
        ? 'AdMob 읽기 허용이 풀렸어요. 다시 허용해 주세요(ADMOB_REPORT_REFRESH_TOKEN)'
        : `AdMob 인증이 실패했어요(${tokenRes.status})`,
    );
  }
  const access = ((await readJson(tokenRes, 'AdMob 인증')) as { access_token?: unknown } | null)?.access_token;
  if (typeof access !== 'string' || !access) throw new AdRevenueError('AdMob 인증 응답을 읽지 못했어요');
  const reportRes = await fetchImpl(REPORT_URL(publisher), {
    method: 'POST',
    headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      reportSpec: {
        dateRange: { startDate: dateParts(from), endDate: dateParts(to) },
        dimensions: ['DATE', 'PLATFORM', 'FORMAT'],
        metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS', 'MATCHED_REQUESTS'],
        localizationSettings: { currencyCode: AD_REVENUE_CURRENCY },
      },
    }),
  });
  if (!reportRes.ok) throw new AdRevenueError(`AdMob 보고서를 받지 못했어요(${reportRes.status})`);
  return parseNetworkReport(await readJson(reportRes, 'AdMob 보고서'));
}

export interface AdRevenueSyncOutcome {
  status: 'unconfigured' | 'ok' | 'failed';
  stored: number;
}

function publicMessage(err: unknown): string {
  return err instanceof AdRevenueError ? err.message : '예상하지 못한 오류로 받지 못했어요(워커 로그 참고)';
}

/**
 * 한 회차 — 지난 [AD_REVENUE_LOOKBACK_DAYS]일을 다시 받아 덮는다. 설정이 없으면 DB 도 부르지 않는다.
 * 받은 범위의 옛 줄은 지우고 새로 적는다 — 그날 줄이 사라졌으면(형식이 바뀜) 옛 숫자가 남지 않게.
 *
 * ⚠ **받아 본 범위는 이어져 있을 때만 잇는다**(코덱스 #1037). 오래 끊겼다 다시 받으면(새 범위의 첫날이 옛 마지막 날의 다음 날보다
 * 뒤) 범위를 새로 시작한다 — 그 사이는 받아 본 적이 없어 0 이 아니라 '기록 없음' 이다.
 */
export async function runAdRevenueSync(
  db: Client,
  env: AdEnv,
  now: Date,
  hooks: { onError?: (err: unknown) => void; fetchImpl?: typeof fetch } = {},
): Promise<AdRevenueSyncOutcome> {
  if (adRevenueMissingSettings(env).length > 0) return { status: 'unconfigured', stored: 0 };
  const at = now.toISOString();
  const to = at.slice(0, 10);
  const from = addDays(to, -(AD_REVENUE_LOOKBACK_DAYS - 1));
  try {
    const rows = await fetchAdRevenue(env, from, to, hooks.fetchImpl);
    // AdMob 날짜는 계정 시간대라 요청 범위를 하루 벗어난 줄이 올 수 있다 — 범위 안만 적는다(지운 범위와 같게).
    const inRange = rows.filter((r) => r.day >= from && r.day <= to);
    await db.batch(
      [
        { sql: `DELETE FROM ad_revenue_daily WHERE day >= ? AND day <= ?`, args: [from, to] },
        ...inRange.map((r) => ({
          sql: `INSERT INTO ad_revenue_daily
                  (day, platform, format, earnings_micros, impressions, clicks, ad_requests, matched_requests, currency, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (day, platform, format) DO UPDATE SET
                  earnings_micros = earnings_micros + excluded.earnings_micros,
                  impressions = impressions + excluded.impressions,
                  clicks = clicks + excluded.clicks,
                  ad_requests = ad_requests + excluded.ad_requests,
                  matched_requests = matched_requests + excluded.matched_requests`,
          args: [r.day, r.platform, r.format, r.earningsMicros, r.impressions, r.clicks, r.adRequests, r.matchedRequests, AD_REVENUE_CURRENCY, at],
        })),
        {
          sql: `INSERT INTO ad_revenue_sync (id, last_attempt_at, last_success_at, last_error, covered_from, covered_to)
                VALUES (1, ?, ?, NULL, ?, ?)
                ON CONFLICT (id) DO UPDATE SET
                  last_attempt_at = excluded.last_attempt_at,
                  last_success_at = excluded.last_success_at,
                  last_error = NULL,
                  covered_from = CASE
                    WHEN covered_from IS NULL OR covered_to IS NULL THEN excluded.covered_from
                    WHEN excluded.covered_from > date(covered_to, '+1 day') THEN excluded.covered_from
                    ELSE MIN(covered_from, excluded.covered_from)
                  END,
                  covered_to = excluded.covered_to`,
          args: [at, at, from, to],
        },
      ],
      'write',
    );
    logStructured('info', { at: 'scheduled.ad_revenue', status: 'ok', stored: inRange.length });
    return { status: 'ok', stored: inRange.length };
  } catch (err) {
    hooks.onError?.(err);
    try {
      await db.execute({
        sql: `INSERT INTO ad_revenue_sync (id, last_attempt_at, last_error) VALUES (1, ?, ?)
              ON CONFLICT (id) DO UPDATE SET last_attempt_at = excluded.last_attempt_at, last_error = excluded.last_error`,
        args: [at, publicMessage(err)],
      });
    } catch {
      // 상태 한 줄을 못 적어도 잃는 것은 화면의 안내뿐이다 — 원래 오류는 위에서 올렸다.
    }
    return { status: 'failed', stored: 0 };
  }
}

// ── 화면 숫자 ──────────────────────────────────────────────────────────────────

export interface AdRevenueSlice {
  earningsMicros: number;
  impressions: number;
  clicks: number;
}

export interface AdRevenueView {
  missing: string[];
  /** 받아 본 마지막 날까지의 30일 — 하루 예상 수익(원). 받아 본 적 없는 날은 null(0 으로 그리지 않는다). */
  points: Array<{ day: string; value: number | null }>;
  latestDay: string | null;
  /** 30일 창의 합. */
  total: AdRevenueSlice & { adRequests: number; matchedRequests: number };
  byFormat: Record<string, AdRevenueSlice>;
  byPlatform: Record<string, AdRevenueSlice>;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
}

export async function loadAdRevenue(db: Client, env: AdEnv): Promise<AdRevenueView> {
  const r = await db.batch(
    [
      { sql: `SELECT last_attempt_at, last_success_at, last_error, covered_from, covered_to FROM ad_revenue_sync WHERE id = 1`, args: [] },
      {
        sql: `SELECT d.day, d.platform, d.format, d.earnings_micros, d.impressions, d.clicks, d.ad_requests, d.matched_requests
              FROM ad_revenue_daily d
              WHERE d.day > date((SELECT covered_to FROM ad_revenue_sync WHERE id = 1), '-30 days')`,
        args: [],
      },
    ],
    'read',
  );
  const s = r[0]!.rows[0];
  const coveredFrom = s?.covered_from == null ? null : String(s.covered_from);
  const latestDay = s?.covered_to == null ? null : String(s.covered_to);
  const perDay = new Map<string, number>();
  const total = { earningsMicros: 0, impressions: 0, clicks: 0, adRequests: 0, matchedRequests: 0 };
  const byFormat: Record<string, AdRevenueSlice> = {};
  const byPlatform: Record<string, AdRevenueSlice> = {};
  const add = (bucket: Record<string, AdRevenueSlice>, key: string, e: number, i: number, c: number) => {
    const b = (bucket[key] ??= { earningsMicros: 0, impressions: 0, clicks: 0 });
    b.earningsMicros += e;
    b.impressions += i;
    b.clicks += c;
  };
  for (const x of r[1]!.rows) {
    const e = Number(x.earnings_micros ?? 0);
    const i = Number(x.impressions ?? 0);
    const c = Number(x.clicks ?? 0);
    perDay.set(String(x.day), (perDay.get(String(x.day)) ?? 0) + e);
    total.earningsMicros += e;
    total.impressions += i;
    total.clicks += c;
    total.adRequests += Number(x.ad_requests ?? 0);
    total.matchedRequests += Number(x.matched_requests ?? 0);
    add(byFormat, String(x.format), e, i, c);
    add(byPlatform, String(x.platform), e, i, c);
  }
  const points: AdRevenueView['points'] = [];
  if (latestDay && coveredFrom) {
    for (let k = 29; k >= 0; k--) {
      const day = addDays(latestDay, -k);
      // 줄이 있는 날은 그 값이다(끊기기 전에 받아 둔 날도 — 합계와 어긋나지 않게, 코덱스 #1037). 줄이 없으면 받아 본 범위
      // 안에서만 광고가 없던 날(0)이고, 범위 밖은 모른다.
      const micros = perDay.get(day);
      points.push({ day, value: micros === undefined && day < coveredFrom ? null : Math.round((micros ?? 0) / 100_000) / 10 });
    }
  }
  return {
    missing: adRevenueMissingSettings(env),
    points,
    latestDay,
    total,
    byFormat,
    byPlatform,
    lastSuccessAt: s?.last_success_at == null ? null : String(s.last_success_at),
    lastAttemptAt: s?.last_attempt_at == null ? null : String(s.last_attempt_at),
    lastError: s?.last_error == null ? null : String(s.last_error),
  };
}
