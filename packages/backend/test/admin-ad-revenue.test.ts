// 관리자 콘솔 광고 수익(`docs/spec/admin-console.md` 「광고 수익」). 네트워크는 부르지 않는다 — fetch 를 갈아 끼운다.
//  - 보고서 해석: 줄을 읽고, 모양이 다르거나 끝(footer)이 없으면 던진다
//  - 설정: 넷이 다 있어야 연결, 게시자 id 는 보상형 단위의 전체 id 에서도 읽는다
//  - 크론: 두 번 돌려도 같은 행(멱등), 설정이 없으면 DB 도 fetch 도 부르지 않는다, 실패는 한 줄만 남기고 옛 숫자를 지우지 않는다
//  - 화면: 설정 없음 / 숫자 있음(받아 본 범위 안의 빈 날은 0, 범위 밖은 기록 없음)
import { describe, it, expect, beforeEach } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { runMigrations } from '../src/lib/migrations';
import {
  AdRevenueError,
  adPublisherId,
  adRevenueMissingSettings,
  loadAdRevenue,
  parseNetworkReport,
  runAdRevenueSync,
} from '../src/lib/admin/ad-revenue';
import { adRevenuePanel, fmtWon } from '../src/lib/admin/pages';

const ENV = {
  ADMOB_REPORT_CLIENT_ID: 'client',
  ADMOB_REPORT_CLIENT_SECRET: 'secret',
  ADMOB_REPORT_REFRESH_TOKEN: 'refresh',
  ADMOB_PUBLISHER_ID: 'pub-1234567890123456',
};

const row = (date: string, platform: string, format: string, micros: number, impressions: number, clicks = 0) => ({
  row: {
    dimensionValues: { DATE: { value: date }, PLATFORM: { value: platform }, FORMAT: { value: format } },
    metricValues: {
      ESTIMATED_EARNINGS: { microsValue: String(micros) },
      IMPRESSIONS: { integerValue: String(impressions) },
      CLICKS: { integerValue: String(clicks) },
      AD_REQUESTS: { integerValue: String(impressions * 2) },
      MATCHED_REQUESTS: { integerValue: String(impressions) },
    },
  },
});
const report = (...rows: unknown[]) => [{ header: {} }, ...rows, { footer: { matchingRowCount: rows.length } }];

function fakeFetch(body: unknown, calls: string[] = [], status = 200): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (new URL(url).hostname === 'oauth2.googleapis.com') return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}

let db: Client;
beforeEach(async () => {
  db = createClient({ url: ':memory:' });
  await runMigrations(db);
});

describe('보고서 해석', () => {
  it('줄을 읽는다 — 수익은 마이크로, 형식·플랫폼은 소문자', () => {
    const rows = parseNetworkReport(report(row('20261214', 'Android', 'Banner', 12_300_000, 40, 1)));
    expect(rows).toEqual([
      { day: '2026-12-14', platform: 'android', format: 'banner', earningsMicros: 12_300_000, impressions: 40, clicks: 1, adRequests: 80, matchedRequests: 40 },
    ]);
  });

  it('줄이 없는 보고서는 빈 목록이다(광고가 없던 기간)', () => {
    expect(parseNetworkReport(report())).toEqual([]);
  });

  it('배열이 아니거나 끝이 없으면 던진다 — 0 줄로 읽으면 수익 없음으로 보인다', () => {
    expect(() => parseNetworkReport({ error: 'x' })).toThrow(AdRevenueError);
    expect(() => parseNetworkReport([{ header: {} }])).toThrow(AdRevenueError);
    expect(() => parseNetworkReport(report({ row: { dimensionValues: { DATE: { value: '2026-12-14' } } } }))).toThrow(AdRevenueError);
  });
});

describe('설정', () => {
  it('넷이 다 있어야 연결이다', () => {
    expect(adRevenueMissingSettings(ENV)).toEqual([]);
    expect(adRevenueMissingSettings({})).toEqual([
      'ADMOB_REPORT_CLIENT_ID',
      'ADMOB_REPORT_CLIENT_SECRET',
      'ADMOB_REPORT_REFRESH_TOKEN',
      'ADMOB_PUBLISHER_ID',
    ]);
  });

  it('게시자 id 는 보상형 단위의 전체 id 에서도 읽고, 모양이 다르면 받지 않는다', () => {
    expect(adPublisherId({ ADMOB_REWARDED_AD_UNITS: 'ca-app-pub-1111222233334444/999,ca-app-pub-1111222233334444/888' })).toBe(
      'pub-1111222233334444',
    );
    expect(adPublisherId({ ADMOB_REWARDED_AD_UNITS: '999,888' })).toBeNull();
    expect(adPublisherId({ ADMOB_PUBLISHER_ID: 'accounts/../x' })).toBeNull();
  });
});

describe('받아 적기', () => {
  const now = new Date('2026-12-15T09:36:00Z');

  it('설정이 없으면 DB 도 fetch 도 부르지 않는다', async () => {
    const calls: string[] = [];
    const out = await runAdRevenueSync(db, {}, now, { fetchImpl: fakeFetch(report(), calls) });
    expect(out.status).toBe('unconfigured');
    expect(calls).toEqual([]);
    expect((await db.execute('SELECT COUNT(*) AS n FROM ad_revenue_sync')).rows[0]!.n).toBe(0);
  });

  it('두 번 돌려도 같은 행이고, 고쳐진 숫자로 덮는다', async () => {
    const first = report(row('20261214', 'Android', 'banner', 5_000_000, 20), row('20261214', 'iOS', 'rewarded', 30_000_000, 2));
    await runAdRevenueSync(db, ENV, now, { fetchImpl: fakeFetch(first) });
    await runAdRevenueSync(db, ENV, now, { fetchImpl: fakeFetch(first) });
    const second = report(row('20261214', 'Android', 'banner', 7_000_000, 25));
    const out = await runAdRevenueSync(db, ENV, now, { fetchImpl: fakeFetch(second) });
    expect(out).toEqual({ status: 'ok', stored: 1 });
    const rows = (await db.execute('SELECT platform, format, earnings_micros, impressions FROM ad_revenue_daily ORDER BY platform')).rows;
    // 다시 받은 범위에서 사라진 줄(iOS 보상형)은 남지 않는다.
    expect(rows.map((r) => ({ ...r }))).toEqual([{ platform: 'android', format: 'banner', earnings_micros: 7_000_000, impressions: 25 }]);
  });

  it('JSON 이 아닌 응답은 고정 문장으로 던진다 — 본문이 로그에 실리지 않는다', async () => {
    const errors: unknown[] = [];
    const notJson = (async (input: RequestInfo | URL) =>
      new URL(String(input)).hostname === 'oauth2.googleapis.com'
        ? new Response(JSON.stringify({ access_token: 'at' }))
        : new Response('<html>secret-body</html>', { status: 200 })) as typeof fetch;
    const out = await runAdRevenueSync(db, ENV, now, { fetchImpl: notJson, onError: (e) => errors.push(e) });
    expect(out.status).toBe('failed');
    expect(errors[0]).toBeInstanceOf(AdRevenueError);
    expect(String((errors[0] as Error).message)).not.toContain('secret-body');
  });

  it('오래 끊겼다 다시 받으면 범위를 새로 시작한다 — 사이는 0 이 아니라 기록 없음', async () => {
    await runAdRevenueSync(db, ENV, new Date('2026-11-30T09:36:00Z'), {
      fetchImpl: fakeFetch(report(row('20261130', 'Android', 'banner', 1_000_000_000, 10))),
    });
    await runAdRevenueSync(db, ENV, new Date('2026-12-20T09:36:00Z'), {
      fetchImpl: fakeFetch(report(row('20261219', 'Android', 'banner', 2_000_000_000, 10))),
    });
    // 끊기기 전에 받아 둔 날은 차트에도 남는다 — 차트 합과 30일 합이 같다.
    const resumed = await loadAdRevenue(db, ENV);
    expect(resumed.points.find((p) => p.day === '2026-11-30')?.value).toBe(1000);
    expect(resumed.points.find((p) => p.day === '2026-12-03')?.value).toBeNull();
    expect(resumed.points.reduce((sum, p) => sum + (p.value ?? 0), 0)).toBe(resumed.total.earningsMicros / 1_000_000);
    await db.execute('DELETE FROM ad_revenue_daily');
    await db.execute('DELETE FROM ad_revenue_sync');
    await runAdRevenueSync(db, ENV, new Date('2026-11-01T09:36:00Z'), { fetchImpl: fakeFetch(report()) });
    await runAdRevenueSync(db, ENV, now, { fetchImpl: fakeFetch(report()) });
    const sync = (await db.execute('SELECT covered_from, covered_to FROM ad_revenue_sync')).rows[0]!;
    expect({ ...sync }).toEqual({ covered_from: '2026-12-02', covered_to: '2026-12-15' });
    const view = await loadAdRevenue(db, ENV);
    expect(view.points.find((p) => p.day === '2026-11-25')?.value).toBeNull();
    expect(view.points.find((p) => p.day === '2026-12-05')?.value).toBe(0);
    // 이어진 회차는 첫날을 지킨다.
    await runAdRevenueSync(db, ENV, new Date('2026-12-20T09:36:00Z'), { fetchImpl: fakeFetch(report()) });
    expect((await db.execute('SELECT covered_from FROM ad_revenue_sync')).rows[0]!.covered_from).toBe('2026-12-02');
  });

  it('실패는 한 줄만 남기고 옛 숫자를 지우지 않는다', async () => {
    await runAdRevenueSync(db, ENV, now, { fetchImpl: fakeFetch(report(row('20261214', 'Android', 'banner', 5_000_000, 20))) });
    const errors: unknown[] = [];
    const out = await runAdRevenueSync(db, ENV, now, { fetchImpl: fakeFetch({}, [], 500), onError: (e) => errors.push(e) });
    expect(out.status).toBe('failed');
    expect(errors).toHaveLength(1);
    expect((await db.execute('SELECT COUNT(*) AS n FROM ad_revenue_daily')).rows[0]!.n).toBe(1);
    const sync = (await db.execute('SELECT last_error, last_success_at FROM ad_revenue_sync')).rows[0]!;
    expect(String(sync.last_error)).toContain('500');
    expect(sync.last_success_at).not.toBeNull();
  });
});

describe('화면', () => {
  const now = new Date('2026-12-15T09:36:00Z');

  it('설정이 없으면 연결 대기와 필요한 설정을 말한다', async () => {
    const html = adRevenuePanel(await loadAdRevenue(db, {}), now.getTime());
    expect(html).toContain('연결 대기');
    expect(html).toContain('ADMOB_REPORT_REFRESH_TOKEN');
  });

  it('받아 본 범위 안의 빈 날은 0, 범위 밖은 기록 없음이고 형식별로 나눠 보인다', async () => {
    await runAdRevenueSync(db, ENV, now, {
      fetchImpl: fakeFetch(report(row('20261214', 'Android', 'banner', 12_300_000, 40, 1), row('20261214', 'iOS', 'rewarded', 30_000_000, 2))),
    });
    const view = await loadAdRevenue(db, ENV);
    expect(view.latestDay).toBe('2026-12-15');
    expect(view.points).toHaveLength(30);
    expect(view.points.at(-2)).toEqual({ day: '2026-12-14', value: 42.3 });
    expect(view.points.at(-1)).toEqual({ day: '2026-12-15', value: 0 });
    expect(view.points[0]!.value).toBeNull();
    expect(view.total).toMatchObject({ earningsMicros: 42_300_000, impressions: 42, clicks: 1 });
    const html = adRevenuePanel(view, now.getTime());
    expect(html).toContain('배너 (30일)');
    expect(html).toContain('보상형 (30일)');
    expect(html).toContain('42.3원');
  });

  it('표를 못 읽었으면(배포 직후) 패널만 불러오지 못했다고 말한다', () => {
    expect(adRevenuePanel(null, now.getTime())).toContain('불러오지 못했어요');
  });

  it('원 표기 — 100원 아래는 소수 한 자리', () => {
    expect(fmtWon(12_340_000)).toBe('12.3원');
    expect(fmtWon(1_234_500_000)).toBe('1,235원');
  });
});
