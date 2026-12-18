/**
 * **대량 굽기 한 회차** — 로컬 스크립트(`prerender-stock-preview.ts` = `npm run preview:stock`)가 쓴다
 * (`docs/spec/tts-render-and-budget.md` §3). 워커는 대량 굽기를 하지 않는다.
 *
 * | 이름(환경 변수 · 옵션) | 뜻 | 비어 있으면 |
 * | --- | --- | --- |
 * | `TTS_RERENDER_BATCH_MAX_CHARS` · `--max-chars` | 한 회차의 글자 상한 | dry-run |
 * | `TTS_RERENDER_CONCURRENCY` · `--concurrency` | 동시에 부르는 합성 수 | dry-run |
 *
 * 값은 양의 정수만 받는다(`parseBudgetNumber`) — 코드에 기본값을 두지 않는다. 정하지 않은 예산은 **없는 예산**이다.
 */
import { parseBudgetNumber } from '../src/lib/tts-budget.ts';

export interface BulkRenderConfig {
  batchMaxChars: number | null;
  concurrency: number | null;
}

export function readBulkRenderConfig(source: {
  TTS_RERENDER_BATCH_MAX_CHARS?: string | null;
  TTS_RERENDER_CONCURRENCY?: string | null;
}): BulkRenderConfig {
  return {
    batchMaxChars: parseBudgetNumber(source.TTS_RERENDER_BATCH_MAX_CHARS),
    concurrency: parseBudgetNumber(source.TTS_RERENDER_CONCURRENCY),
  };
}

export interface BulkItem {
  characters: number;
}

export interface BulkPlan<T extends BulkItem> {
  mode: 'dry-run' | 'execute';
  /** dry-run 인 이유 — 비어 있는 설정 이름들(값은 싣지 않는다). */
  missing: string[];
  selected: T[];
  selectedCharacters: number;
  deferred: number;
  deferredCharacters: number;
  totalCharacters: number;
  concurrency: number;
}

/**
 * 한 회차를 고른다. 앞에서부터 회차 상한 안에 드는 것만 담는다. 하나라도 정하지 않았으면 **dry-run** 이다 — 고른 목록과
 * 예상 글자만 보여 주고 합성하지 않는다.
 */
export function planBulkRerender<T extends BulkItem>(items: readonly T[], config: BulkRenderConfig): BulkPlan<T> {
  const missing: string[] = [];
  if (config.batchMaxChars === null) missing.push('TTS_RERENDER_BATCH_MAX_CHARS');
  if (config.concurrency === null) missing.push('TTS_RERENDER_CONCURRENCY');

  const cap = config.batchMaxChars ?? Number.POSITIVE_INFINITY;
  const selected: T[] = [];
  let selectedCharacters = 0;
  let totalCharacters = 0;
  for (const item of items) {
    totalCharacters += item.characters;
    if (selectedCharacters + item.characters <= cap) {
      selected.push(item);
      selectedCharacters += item.characters;
    }
  }
  return {
    mode: missing.length === 0 ? 'execute' : 'dry-run',
    missing,
    selected,
    selectedCharacters,
    deferred: items.length - selected.length,
    deferredCharacters: totalCharacters - selectedCharacters,
    totalCharacters,
    concurrency: config.concurrency ?? 1,
  };
}

/** 고른 일을 `concurrency` 개씩 돌린다. 하나가 실패해도 나머지는 계속한다 — 결과는 순서대로. */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const lanes = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        try {
          results[index] = { status: 'fulfilled', value: await run(items[index]!, index) };
        } catch (reason) {
          results[index] = { status: 'rejected', reason };
        }
      }
    }),
  );
  return results;
}
