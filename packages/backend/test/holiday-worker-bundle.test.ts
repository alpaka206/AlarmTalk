// 공휴일 계산이 **워커 묶음에서도** 도는가 — date-holidays 4.x 는 진입점에 따라 시간대 계산기가 갈린다
// (Node `import` = moment-timezone, `browser` = 전역 Temporal). wrangler 는 `browser` 조건으로 묶는데 우리
// compatibility_date 의 workerd 에는 Temporal 이 없다. 이 스위트(vitest, Node)는 Node 진입점을 타므로 그 차이를
// 보지 못한다 — `holidays.ts` 가 계산기를 직접 넘기지 않으면 **테스트는 초록, 운영 /api/holiday 는 전부 500** 이다.
// 그래서 wrangler 와 같은 조건으로 묶은 판을 Temporal 없이 돌려, Node 판과 같은 답이 나오는지 본다.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeHolidays } from '../src/lib/holidays';

type Compute = typeof computeHolidays;

async function loadWorkerBundle(): Promise<Compute> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../src/lib/holidays.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    // wrangler(esbuild)가 워커를 묶을 때 쓰는 조건.
    conditions: ['workerd', 'worker', 'browser'],
    logLevel: 'silent',
  });
  const code = result.outputFiles[0]!.text;
  const mod = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)) as {
    computeHolidays: Compute;
  };
  return mod.computeHolidays;
}

describe('공휴일 — 워커 묶음(browser 조건, Temporal 없음)', () => {
  it('Temporal 이 없는 런타임에서도 Node 판과 같은 공휴일을 낸다', async () => {
    const workerCompute = await loadWorkerBundle();
    const g = globalThis as { Temporal?: unknown };
    const saved = g.Temporal;
    const had = 'Temporal' in g;
    Reflect.deleteProperty(g, 'Temporal');
    try {
      for (const country of ['KR', 'JP', 'US']) {
        const opts = { country, from: '2026-01-01', to: '2027-12-31' };
        expect(workerCompute(opts), country).toEqual(computeHolidays(opts));
      }
    } finally {
      if (had) g.Temporal = saved;
    }
  }, 60_000);
});
