/**
 * 스톡 스크립트 공용 — 기본 목소리·언어·파일 이름·저장소 뿌리.
 *
 * 시청본(`prerender-stock-preview.ts`)·게시(`publish-stock-clips.ts`)·합성량(`stock-content-cost.ts`)이 목소리 목록을
 * 세 벌, 언어를 두 벌, 저장소 뿌리 찾기를 세 벌(`boost-bundled-greetings.ts` 포함) 따로 들고 있었다. 갈라지면 시청본과
 * 게시본이 다른 목소리·다른 파일을 가리킨다 — 여기 하나만 고친다.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { STOCK_CONTENT_LANGUAGES } from '@alarmtalk/shared';

/**
 * 교체 후의 시스템(기본) 목소리 4종. `migrations.ts` #111 과 **같은 값**이어야 한다 — 다르면 시청본·게시본과 실제
 * 알람이 다른 목소리가 된다. 미나는 #111 이 안 건드리는 유일한 목소리다.
 */
export const SYSTEM_VOICES = [
  {
    name: '시우',
    profileId: '70000000-0000-4000-9000-000000000101',
    providerVoiceId: '1W00IGEmNmwmsDeYy7ag',
  },
  {
    name: '미나',
    profileId: '70000000-0000-4000-9000-000000000102',
    providerVoiceId: 'aiUUgjHa4mpHf6UenZuf',
  },
  {
    name: '도현',
    profileId: '70000000-0000-4000-9000-000000000103',
    providerVoiceId: 'MFZUKuGQUsGJPQjTS4wC',
  },
  {
    name: '애니',
    profileId: '70000000-0000-4000-9000-000000000104',
    providerVoiceId: 'OSwaPSNdfituxkWcjlkR',
  },
] as const;

/** 스톡 클립을 굽는 언어 — 카탈로그(`@alarmtalk/shared` 의 `STOCK_CONTENT_LANGUAGES`)와 같은 목록이다. */
export const STOCK_LANGUAGES = STOCK_CONTENT_LANGUAGES;
export type StockLanguage = (typeof STOCK_LANGUAGES)[number];

/** 클립 하나의 이름(확장자 없이) — `<카테고리>_<변형 두 자리>`. 시청본 폴더·지문 표·게시 로그가 같은 이름을 쓴다. */
export function stockClipBaseName(category: string, variant: number): string {
  return `${category}_${String(variant).padStart(2, '0')}`;
}

/** 클립 파일 이름 — `<카테고리>_<변형 두 자리>.mp3`. */
export function stockClipFileName(category: string, variant: number): string {
  return `${stockClipBaseName(category, variant)}.mp3`;
}

/**
 * 저장소 뿌리.
 *
 * ⚠ `import.meta.url` 로 잡지 않는다. 스톡 스크립트는 extensionless import 를 쓰는 서버 소스를 그대로 가져오므로
 *   **esbuild 로 번들해서** 돌리는데, 그러면 `import.meta.url` 이 번들 위치(임시 폴더)를 가리켜 `voice-preview/` 를 못
 *   찾는다. 실제로 그렇게 "240개 전부 없음" 으로 읽었다. cwd 에서 위로 올라가며 찾는다.
 */
export function findRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolve(dir, 'packages/backend')) && existsSync(resolve(dir, 'apps')))
      return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    `저장소 뿌리를 못 찾았다(cwd=${process.cwd()}). packages/backend 에서 실행할 것.`,
  );
}
