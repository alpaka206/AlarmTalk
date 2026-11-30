/**
 * **미리 구워 둔 스톡 클립을 R2 와 DB 에 게시한다.**
 *
 * `scripts/prerender-stock-preview.ts` 가 만든 `voice-preview/` 의 바이트 — 사람이 들어 본 소리 — 를 올린다.
 * **배포 때 서버가 다시 합성하지 않는다.** 그게 이 스크립트의 존재 이유다:
 *
 *  - 예전에는 배포 직후 cron 이 240개를 5분에 6개씩 구웠다. **3시간 20분** 동안 기본
 *    목소리로 테마를 고를 수 없었고(`freeBucketsFor` 가 완전한 세트만 노출한다),
 *    그 창 때문에 리뷰 지적이 줄줄이 나왔다 — 마이그레이션 사이 cron 경합, 부분 매니페스트,
 *    실패 타깃의 배치 독점, 그리고 **결정론적 키를 둘러싼 삭제 경합 전부**.
 *  - 미리 올려 두면 **동시에 굽는 렌더가 없다.** 경합이 성립하지 않는다.
 *
 * ⚠ **키는 서버가 계산하는 것과 한 글자도 달라선 안 된다.** 그래서 `computeTtsCacheKey`·
 *   `generatedTtsObjectKey`·`TTS_MODEL_ID`·`TTS_LOUDNESS_BOOST_DB` 를 **서버 소스에서 그대로 가져다 쓴다**
 *   (베끼지 않는다). 어긋나면 `findMissingStockTargets` 가 이 클립을 '없다' 로 세어
 *   cron 이 같은 자리를 다시 굽고, 그때부터 옛 경합이 되살아난다.
 *
 * 멱등하다 — 이미 게시된 자리는 건너뛴다. 중간에 끊기면 다시 돌리면 이어서 한다.
 *
 * **교체 갈래**(2026-09-30): 같은 자리에 살아 있는 행이 있는데 그 `audio_url` 이 지금 문구·모델로 계산한 키와
 * 다르면(= 원장 `request_hash` 가 새 캐시 키와 다르면 — 키가 결정론적이라 둘은 같은 질문이다) **같은 message_id 에
 * 소리만 갈아 끼운다**(`replaceStockClipInPlace`). 합성 모델을 바꾼 회차(eleven_v3 → eleven_v4_turbo)가 이 길로
 * 간다 — 행을 은퇴시키지 않으므로 앱에 차단 화면이 뜨지 않고, 앱은 바뀐 `audio_url` 을 보고 다시 받는다.
 * ⚠ `POST /api/admin/seed-stock-clips?reset=` 은 쓰지 말 것 — 행을 지우고 알람을 sound-only 로 뗀다.
 *
 * **음량**(2026-10-08): 서버는 모든 합성을 `TTS_LOUDNESS_BOOST_DB` 만큼 올려 묶는다. 게시본도 같아야 해서, 들어 본
 * 바이트를 **같은 셈·같은 인코더로 올린 사본**(`mp3-loudness-boost.ts` — 다시 합성하지 않는다)을 만들어 그걸 올린다.
 * 시청본은 손대지 않는다. 다시 묶어도 커지지 않는 클립(봉우리가 높은 시우 거의 전부)은 들어 본 소리를 그대로 두고
 * 표지만 단 사본이다 — 다시 묶으면 약 0.45 dB 작아져서 올리기가 오히려 소리를 줄인다(`boostMp3` 의 `reencoded`).
 * 올린 값은 캐시 키에도 들어가므로(`loudnessBoostDb` — 서버 `generateStockClip` 과 같은 값; 그대로 둔 클립도 같다)
 * 올리기 전에 게시한 클립은 키가 달라 위 교체 갈래로 간다 — dev 의 올리기 전 v4 클립도, prod 의 v3 클립도.
 * ⚠ 풀기에 macOS 내장 `afconvert` 를 쓴다 — 이 스크립트는 macOS 에서 돌린다.
 *
 * 사용 (packages/backend 에서):
 *   npm run publish:stock -- --env dev --dry-run   # 무엇을 올릴지·바꿀지만 본다([예정]·[교체])
 *   npm run publish:stock -- --env dev
 *   npm run publish:stock -- --env prod
 *   npm run publish:stock -- --env dev --category cheer_v2      # 새 묶음은 이름을 대야 올린다(스펙 §5-4)
 *   npm run publish:stock -- --env prod --all                   # 공개 뒤 전 카테고리를 다시 게시할 때
 *   npm run publish:stock -- --env dev --release cheer_v2 --dry-run   # 다 올라갔는지 보고 공개할 것을 보여 준다
 *   npm run publish:stock -- --env dev --release cheer_v2       # 공개 표식(`stock_content_releases`)을 적는다
 *
 * ⚠ **기본은 옛 묶음과 묶음이 없는 카테고리만 다룬다.** 새 묶음(`cheer_v2`·`wake`)은 `--category`(또는 `--all`)로만 올린다 —
 *   새 문구를 굽지 않은 채 돌린 게시(모델 교체 등)가 그 시청본이 없다는 이유로 멈추지 않게. 올린 행은 공개 전까지
 *   매니페스트에 안 나온다. 문구 원본·검수표·비용 dry-run 은 스펙 §5-4 「원본은 JSON 하나다」.
 *
 * ⚠ **R2 버킷과 DB 는 환경별로 따로다**(dev `voice-alarm-voices` / prod
 *   `voice-alarm-voices-prod`). 합성은 한 번이지만 **게시는 두 번** 해야 한다.
 *
 * ⚠ **`retired_at`(#110) 이 없는 DB 에서는 아무것도 하지 않고 먼저 멈춘다.** 살아 있는 행이 옛 소리를
 *   가리키면 위 교체 갈래가 같은 id 에 소리만 바꾼다(2026-09-30 전에는 건너뛰었다 — 그래서 #110 이 먼저
 *   은퇴시켜야 했다). R2 업로드만 먼저 해 두는 것은 무해하다 — 키가 결정론적이라
 *   나중에 이 스크립트가 **같은 자리에 같은 바이트를 다시 PUT** 하고, 그때 원장 행이 그
 *   키를 가리키게 된다.
 *
 * ⚠ 다만 '무해' 는 **미아가 회수되기 때문이 아니다.** 백엔드에는 버킷을 훑는 경로가 아예
 *   없다 — 삭제는 `pending_external_deletions` 큐로만 돌고, 그 큐를 채우는 것도 TTL 스윕도
 *   전부 `generated_audio_assets` **행에서 출발한다**(`audio-retention.ts`). 행이 없는
 *   오브젝트는 아무도 찾지 못하므로 **영구히 남는다.** 키가 어긋난 채 올린 바이트는
 *   `wrangler r2 object delete` 로 손수 지워야 한다.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

import { createClient, type Client } from '@libsql/client';
import { stockContentSet, stockContentSetForCategory } from '@alarmtalk/shared';

import {
  STOCK_CLIP_PRESETS,
  SYSTEM_VOICE_LIBRARY_USER_ID,
  systemStockTexts,
  clipTailSilenceMs,
} from '../src/lib/stock-clips.ts';
import { computeTtsCacheKey, generatedTtsObjectKey, STOCK_TTS_CACHE_SCOPE } from '../src/lib/audio-cache.ts';
import { renderStamp, stockPublishRenderSettings, type RenderStamp } from '../src/lib/render-fingerprint.ts';
import { ledgerAudioUrlFor, replaceStockClipInPlace } from '../src/lib/stock-clip-replace.ts';
import { ELEVENLABS_TTS_OUTPUT_FORMAT } from '../src/lib/elevenlabs.ts';
import { TTS_LOUDNESS_BOOST_DB, TTS_MODEL_ID, TTS_VOICE_SETTINGS } from '../src/lib/tts-model.ts';
import { afconvertDecoder, AlreadyBoostedError, boostMp3 } from './mp3-loudness-boost.ts';
import {
  computeFingerprint,
  fingerprintKey,
  loadFingerprints,
} from './stock-preview-fingerprint.ts';

/**
 * `voice-provider.ts` 의 elevenlabs 갈래와 같은 값. 바뀌면 캐시 키가 갈라진다.
 * 모델(`TTS_MODEL_ID`)과 합성 설정(`TTS_VOICE_SETTINGS` — 지문에 들어간다)은 서버 상수를 그대로 쓴다.
 */
const PROVIDER = 'elevenlabs';
const OUTPUT_FORMAT = 'mp3';

/** 교체 후의 시스템 목소리. `migrations.ts` #111 · 시청본 생성기와 **같은 값**이어야 한다. */
const VOICES = [
  { name: '시우', profileId: '70000000-0000-4000-9000-000000000101', providerVoiceId: '1W00IGEmNmwmsDeYy7ag' },
  { name: '미나', profileId: '70000000-0000-4000-9000-000000000102', providerVoiceId: 'aiUUgjHa4mpHf6UenZuf' },
  { name: '도현', profileId: '70000000-0000-4000-9000-000000000103', providerVoiceId: 'MFZUKuGQUsGJPQjTS4wC' },
  { name: '애니', profileId: '70000000-0000-4000-9000-000000000104', providerVoiceId: 'OSwaPSNdfituxkWcjlkR' },
];

const LANGUAGES = ['ko', 'en', 'ja'] as const;
type Language = (typeof LANGUAGES)[number];

const BUCKETS: Record<string, string> = {
  dev: 'voice-alarm-voices',
  prod: 'voice-alarm-voices-prod',
};
const ENV_FILES: Record<string, string> = {
  dev: '.dev.vars.dev',
  prod: '.dev.vars.prod',
};

function findRepoRoot(): string {
  // 번들해서 돌리므로 `import.meta.url` 은 임시 폴더를 가리킨다 — cwd 에서 위로 찾는다
  // (`prerender-stock-preview.ts` 와 같은 이유).
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolve(dir, 'packages/backend')) && existsSync(resolve(dir, 'apps'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`저장소 뿌리를 못 찾았다(cwd=${process.cwd()}). packages/backend 에서 실행할 것.`);
}

const REPO_ROOT = findRepoRoot();
const BACKEND_DIR = resolve(REPO_ROOT, 'packages/backend');
const PREVIEW_ROOT = resolve(REPO_ROOT, 'voice-preview');
/**
 * 음량을 올린 게시본 사본을 두는 곳(`<언어>/<목소리>/<파일>`). 실행마다 다시 만든다 — 시청본에서 결정론적으로
 * 나오므로 남은 사본을 믿지 않는다. 올리기 전에 들어 보고 싶으면 `--dry-run` 뒤 여기서 듣는다.
 */
const STAGING_ROOT = resolve(BACKEND_DIR, 'node_modules/.cache/publish-stock-clips');

function argValue(name: string): string | undefined {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === name) return argv[i + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}
const hasFlag = (name: string) => process.argv.slice(2).includes(name);

function loadEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of readFileSync(path, 'utf-8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

/** ko 는 `voice-preview/<목소리>/`, en·ja 는 `voice-preview/<언어>/<목소리>/`. */
function previewPath(language: Language, voiceName: string, fileName: string): string {
  return language === 'ko'
    ? resolve(PREVIEW_ROOT, voiceName, fileName)
    : resolve(PREVIEW_ROOT, language, voiceName, fileName);
}

interface Target {
  language: Language;
  voiceName: string;
  profileId: string;
  providerVoiceId: string;
  category: string;
  variant: number;
  baseText: string;
  /** 사람이 들어 본 시청본 — 읽기만 한다. */
  filePath: string;
  /** 그 시청본의 음량을 올린 사본 — **이걸 올린다**(`stageBoostedClips`). */
  stagedPath: string;
}

/**
 * `--category weather,cheer_v2` — 고른 카테고리만. `--all` — 전부. 둘 다 없으면 **옛 묶음(`baseline`)과 묶음이 없는
 * 카테고리만** 다룬다(스펙 §5-4).
 *
 * ⚠ 새 묶음(`cheer_v2`·`wake`)을 기본으로 넣지 않는 이유: 모델을 바꾼 회차처럼 다른 이유로 돌린 게시가, 아직
 *   굽지도 않은 새 문구의 시청본이 없다는 이유로 통째로 멈추면 안 된다. 새 묶음은 이름을 대서(`--category`) 올리고,
 *   다 올렸으면 `--release <묶음>` 으로 공개한다. 공개한 뒤 모든 카테고리를 다시 게시할 때는 `--all`.
 * ⚠ 고르는 데 DB 를 보지 않는다 — 게시본 사본 만들기는 DB 에 손대기 전에 끝나야 한다(회귀
 *   `mp3-loudness-boost-script.test.ts`).
 */
function categoryIncluded(category: string): boolean {
  if (hasFlag('--all')) return true;
  const raw = argValue('--category');
  if (raw) return raw.split(',').map((value) => value.trim()).includes(category);
  return stockContentSetForCategory(category)?.baseline ?? true;
}

function collectTargets(): Target[] {
  const onlyLang = argValue('--lang');
  const onlyVoice = argValue('--voice');
  const targets: Target[] = [];
  for (const language of LANGUAGES) {
    if (onlyLang && onlyLang !== language) continue;
    for (const voice of VOICES) {
      if (onlyVoice && onlyVoice !== voice.name) continue;
      for (const preset of STOCK_CLIP_PRESETS) {
        if (!categoryIncluded(preset.category)) continue;
        const texts = preset.texts[language] as readonly string[] | undefined;
        if (!texts) continue;
        texts.forEach((baseText, variant) => {
          const fileName = `${preset.category}_${String(variant).padStart(2, '0')}.mp3`;
          targets.push({
            language,
            voiceName: voice.name,
            profileId: voice.profileId,
            providerVoiceId: voice.providerVoiceId,
            category: preset.category,
            variant,
            baseText,
            filePath: previewPath(language, voice.name, fileName),
            stagedPath: resolve(STAGING_ROOT, 'boosted', language, voice.name, fileName),
          });
        });
      }
    }
  }
  return targets;
}


/** 이 자리에 이미 살아 있는 프리셋이 있으면 그 id 와 지금 가리키는 소리, 없으면 null. */
async function publishedMessage(
  db: Client,
  target: Pick<Target, 'profileId' | 'category' | 'language' | 'variant'>,
): Promise<{ id: string; audioUrl: string | null } | null> {
  const rows = await db.execute({
    sql: `SELECT id, audio_url FROM messages
           WHERE voice_profile_id = ? AND category = ? AND language = ? AND variant = ?
             AND COALESCE(is_preset, 0) = 1 AND retired_at IS NULL
           LIMIT 1`,
    args: [target.profileId, target.category, target.language, target.variant],
  });
  const row = rows.rows[0];
  if (!row) return null;
  return { id: String(row.id), audioUrl: row.audio_url == null ? null : String(row.audio_url) };
}

/**
 * **원장 행이 빠졌으면 채운다.**
 *
 * ⚠ 건너뛰는 길에도 이 검사가 있어야 한다(리뷰 15차). 예전에는 message 만 있으면 무조건
 *   건너뛰었는데, message INSERT 는 성공하고 원장 INSERT 전에 끊긴 상태가 그대로 남는다 —
 *   다시 돌려도 "이미 있음" 으로 세고 **아무도 그 구멍을 못 고친다.**
 *   `generated_audio_assets` 는 R2 키의 **유일한 출처**라, 없으면 동의 철회·계정 삭제에도
 *   그 오디오를 찾아 지울 수 없다.
 *
 * ⚠ **판정은 message_id 가 아니라 지금 가리키는 오브젝트(`audio_url`)로 한다**(Codex #840). 교체는 같은
 *   message_id 에 소리만 바꾸므로 옛 모델의 원장 행이 그 id 로 남아 있다 — id 로 보면 새 오브젝트의 원장이
 *   빠져도 "있다" 로 읽는다.
 * ⚠ 같은 `request_hash` 를 다른 오브젝트가 쥐고 있으면 채울 수 없다(`UNIQUE`) — 조용히 무시하지 않고
 *   `'hash-taken'` 으로 알린다.
 */
async function repairLedgerIfMissing(
  db: Client,
  target: Target,
  messageId: string,
  cacheKey: string,
  objectKey: string,
  synthesisText: string,
  stamp: RenderStamp,
): Promise<'present' | 'repaired' | 'hash-taken'> {
  const existing = await db.execute({
    sql: 'SELECT 1 FROM generated_audio_assets WHERE audio_url = ? LIMIT 1',
    args: [`r2://${objectKey}`],
  });
  if (existing.rows.length > 0) return 'present';
  if ((await ledgerAudioUrlFor(db, cacheKey)) !== null) return 'hash-taken';
  await db.execute({
    sql: `INSERT INTO generated_audio_assets
            (id, user_id, voice_profile_id, message_id, provider, provider_voice_id,
             model_id, language, request_hash, text,
             audio_url, audio_object_key, audio_format, render_fingerprint, render_revision)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      crypto.randomUUID(), SYSTEM_VOICE_LIBRARY_USER_ID, target.profileId, messageId,
      PROVIDER, target.providerVoiceId, TTS_MODEL_ID, target.language,
      cacheKey, synthesisText, `r2://${objectKey}`, objectKey, OUTPUT_FORMAT,
      stamp.fingerprint, stamp.revision,
    ],
  });
  return 'repaired';
}

function uploadToR2(bucket: string, key: string, filePath: string, env: Record<string, string>): void {
  execFileSync(
    'npx',
    ['wrangler', 'r2', 'object', 'put', `${bucket}/${key}`, '--file', filePath, '--remote', '--content-type', 'audio/mpeg'],
    {
      cwd: BACKEND_DIR,
      stdio: 'pipe',
      env: {
        ...process.env,
        CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN ?? '',
        CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID ?? '',
      },
    },
  );
}

/**
 * **들어 본 시청본을 서버와 같은 만큼 올린 게시본 사본을 만든다**(`mp3-loudness-boost.ts`).
 *
 * DB 에 손대기 전에 대상 전부를 만든다 — 하나라도 못 만들면(afconvert 없음·깨진 파일·이미 올린 파일) 아무것도
 * 게시하지 않고 멈춘다. 그래야 '일부만 올린 크기' 로 섞이지 않는다.
 * ⚠ 시청본에 표지가 있으면(누가 올린 사본을 `voice-preview/` 에 넣었다) 멈춘다 — 그대로 올리면 두 번 올라간다.
 * 끝에 몇 개를 다 올렸고·덜 올렸고·그대로 뒀는지, 다시 묶은 것이 실제로 얼마나 커졌는지(순 변화 — 다시 묶는 손실까지
 * 친 값)를 한 줄로 보여 준다.
 */
async function stageBoostedClips(targets: Target[]): Promise<boolean> {
  const decode = afconvertDecoder(resolve(STAGING_ROOT, 'decode'));
  const fullGainDb = TTS_LOUDNESS_BOOST_DB;
  let limited = 0;
  let kept = 0;
  const netDbs: number[] = [];
  for (const target of targets) {
    const label = `${target.language}/${target.voiceName}/${target.category}_${String(target.variant).padStart(2, '0')}`;
    if (!(fullGainDb > 0)) {
      // 0 이면 서버도 굽지 않고 제공자 MP3 를 그대로 쓴다(`needsVoiceBake`) — 들어 본 바이트를 그대로 올린다.
      // 키에서도 음량이 빠지므로 올리기 전의 키·바이트로 돌아간다.
      mkdirSync(dirname(target.stagedPath), { recursive: true });
      writeFileSync(target.stagedPath, readFileSync(target.filePath));
      continue;
    }
    try {
      // 새로 굽는 것(공개 전 묶음·인사말)만 끝에 무음을 붙인다 — 서버 `generateStockClip` 과 같은 판정이다.
      const boosted = await boostMp3(readFileSync(target.filePath), decode, {
        tailSilenceMs: clipTailSilenceMs(target.category, { clone: false }),
      });
      mkdirSync(dirname(target.stagedPath), { recursive: true });
      writeFileSync(target.stagedPath, boosted.bytes);
      if (!boosted.reencoded) {
        // 다시 묶으면 들어 본 것보다 작아지는 클립 — 소리는 그대로, 표지만 달았다.
        kept += 1;
        continue;
      }
      netDbs.push(boosted.netDb!);
      // 봉우리(−0.2 dBFS)에 닿아 덜 올린 클립 — 정해진 동작이지만 몇 개인지는 보여 준다.
      if (20 * Math.log10(boosted.gain) < fullGainDb - 0.005) limited += 1;
    } catch (error) {
      const message =
        error instanceof AlreadyBoostedError
          ? `시청본에 음량 표지(${error.markerDb} dB)가 있다 — voice-preview/ 에는 받은 원본만 둔다(올린 사본을 넣지 말 것)`
          : (error as Error).message;
      console.error(`⚠ 게시본을 만들지 못했다 — ${label}: ${message}`);
      return false;
    }
  }
  console.log(
    fullGainDb > 0
      ? `음량 +${fullGainDb} dB(TTS_LOUDNESS_BOOST_DB) 게시본 ${targets.length}개 — ` +
          `다 올린 것 ${targets.length - limited - kept}개, 봉우리 때문에 덜 올린 것 ${limited}개, ` +
          `다시 묶어도 커지지 않아 소리를 그대로 둔 것 ${kept}개${netChangeSummary(netDbs)} · ` +
          resolve(STAGING_ROOT, 'boosted')
      : `음량 값이 0 이다 — 들어 본 바이트 ${targets.length}개를 그대로 올린다`,
  );
  return true;
}

/** 다시 묶은 클립들의 순 변화(dB) — 가장 작은 것~가장 큰 것과 중앙. 없으면 빈 글자. */
function netChangeSummary(netDbs: number[]): string {
  if (netDbs.length === 0) return '';
  const sorted = [...netDbs].sort((a, b) => a - b);
  const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return ` · 다시 묶은 ${sorted.length}개의 순 변화 ${signed(sorted[0]!)}~${signed(sorted[sorted.length - 1]!)} dB(중앙 ${signed(median)})`;
}

/**
 * **묶음을 공개한다**(`--release cheer_v2`, 스펙 §5-4 「공개 순서」 ⑥).
 *
 * 4목소리 × 3언어 × 전 항목이 이 환경에 **살아 있는 행으로 다 게시됐는지** 확인한 뒤에만 `stock_content_releases` 에 표식을
 * 적는다. 하나라도 빠졌으면 적지 않고 1 로 끝난다 — 부분 묶음을 공개하면 앱이 받다 만 문구를 '쓸 수 있음' 으로 본다.
 * 공개는 되돌리지 않는다(표식을 지우는 경로를 두지 않는다). 다시 돌려도 같다(`INSERT OR IGNORE`).
 */
async function releaseContentSet(db: Client, envName: string, setId: string, dryRun: boolean): Promise<void> {
  const set = stockContentSet(setId);
  if (!set) throw new Error(`stock-content.json 에 묶음 ${setId} 가 없다.`);
  if (set.baseline) {
    console.log(`${setId} 는 공개 표식 없이도 살아 있는 묶음이다 — 할 일이 없다.`);
    return;
  }
  const missing: string[] = [];
  for (const language of LANGUAGES) {
    for (const voice of VOICES) {
      for (let variant = 0; variant < set.items.length; variant += 1) {
        const target = { profileId: voice.profileId, category: set.category, language, variant };
        const row = await publishedMessage(db, target);
        if (!row?.audioUrl) missing.push(`${language}/${voice.name}/${set.category}_${String(variant).padStart(2, '0')}`);
      }
    }
  }
  if (missing.length > 0) {
    console.error(`⚠ ${envName} 에 아직 게시되지 않은 자리 ${missing.length}개 — 공개하지 않는다. 먼저 --category ${set.category} 로 게시할 것.`);
    for (const label of missing.slice(0, 5)) console.error(`  ${label}`);
    if (missing.length > 5) console.error(`  … 외 ${missing.length - 5}개`);
    process.exitCode = 1;
    return;
  }
  if (dryRun) {
    console.log(`[공개 예정] ${envName} · ${setId} (${set.items.length}개 × ${VOICES.length}목소리 × ${LANGUAGES.length}언어)`);
    return;
  }
  await db.execute({
    sql: 'INSERT OR IGNORE INTO stock_content_releases (content_set) VALUES (?)',
    args: [setId],
  });
  console.log(`[공개] ${envName} · ${setId} — 이제 매니페스트·expected_variants·클론 보충에 나온다.`);
}

async function main(): Promise<void> {
  const envName = argValue('--env') ?? 'dev';
  const bucket = BUCKETS[envName];
  const envFile = ENV_FILES[envName];
  if (!bucket || !envFile) throw new Error(`--env 는 dev 또는 prod 다(받은 값: ${envName}).`);
  const dryRun = hasFlag('--dry-run');

  const env = loadEnvFile(resolve(BACKEND_DIR, envFile));

  // 공개(`--release`)는 게시와 따로 돈다 — 올리는 것이 없고, 다 올라갔는지 보고 표식만 적는다.
  const releaseSetId = argValue('--release');
  if (releaseSetId) {
    await releaseContentSet(openDb(env), envName, releaseSetId, dryRun);
    return;
  }

  const targets = collectTargets();

  // ⚠ **지문을 먼저 본다**(리뷰 15차). 파일이 있다는 것만으로 올리면, 옛 대사·옛 설정으로
  //   구운 바이트가 **새 카탈로그로 계산한 키와 문구를 달고** 프로덕션에 올라간다.
  //   실제로 이 작업 중에 그 상태를 만들었다(v3 시절 여운 꼬리 누락본 80개).
  const fingerprints = loadFingerprints(PREVIEW_ROOT);
  const staleFiles: string[] = [];
  for (const t of targets) {
    if (!existsSync(t.filePath)) continue;
    const expected = computeFingerprint({
      providerVoiceId: t.providerVoiceId,
      modelId: TTS_MODEL_ID,
      outputFormat: ELEVENLABS_TTS_OUTPUT_FORMAT,
      voiceSettings: TTS_VOICE_SETTINGS,
      // 서버의 시스템 스톡 갈래(`generateStockClip`)와 **같은 함수**로 문구를 만든다.
      providerText: systemStockTexts(t.baseText).synthesisText,
    });
    if (fingerprints[fingerprintKey(t.language, t.voiceName, `${t.category}_${String(t.variant).padStart(2, '0')}.mp3`)] !== expected) {
      staleFiles.push(`${t.language}/${t.voiceName}/${t.category}_${t.variant}`);
    }
  }
  if (staleFiles.length > 0) {
    console.error(
      `⚠ 지금 카탈로그로 구워지지 않은 시청본 ${staleFiles.length}개 — 먼저 \`npm run preview:stock\` 을 돌릴 것.`,
    );
    for (const label of staleFiles.slice(0, 5)) console.error(`  ${label}`);
    if (staleFiles.length > 5) console.error(`  … 외 ${staleFiles.length - 5}개`);
    process.exitCode = 1;
    return;
  }

  const missingFiles = targets.filter((t) => !existsSync(t.filePath));
  if (missingFiles.length > 0) {
    console.error(`⚠ 시청본이 없는 자리 ${missingFiles.length}개 — 먼저 \`npm run preview:stock\` 을 돌릴 것.`);
    for (const t of missingFiles.slice(0, 5)) console.error(`  ${t.language}/${t.voiceName}/${t.category}_${t.variant}`);
    if (missingFiles.length > 5) console.error(`  … 외 ${missingFiles.length - 5}개`);
    process.exitCode = 1;
    return;
  }

  if (!(await stageBoostedClips(targets))) {
    process.exitCode = 1;
    return;
  }

  const db = openDb(env);

  // ⚠ **`retired_at` 이 없으면 아직 #110 이 안 돌았다.** 그 상태로 진행하면 같은 자리에
  //   살아 있는 옛 행이 있어 전부 건너뛰고, 사용자는 "왜 아무것도 안 올라가지" 로 읽는다.
  //   컬럼이 없으면 아래 조회가 `no such column` 으로 죽으므로 먼저 알아듣게 말한다.
  const columns = await db.execute('PRAGMA table_info(messages)');
  if (!columns.rows.some((row) => String(row.name) === 'retired_at')) {
    console.error(
      `⚠ ${envName} DB 에 messages.retired_at 이 없다 — 마이그레이션 #110 이 아직 안 돌았다.\n` +
        '  배포(=마이그레이션) 뒤에 다시 돌릴 것. 그전에는 옛 프리셋이 같은 자리에 살아 있어\n' +
        '  이 스크립트가 전부 건너뛴다.',
    );
    process.exitCode = 1;
    return;
  }
  // 원장의 렌더 지문 칸(#139)이 없으면 원장 INSERT 가 던져 행마다 실패한다 — 올린 뒤에 알게 되지 않게 먼저 본다.
  const ledgerColumns = await db.execute('PRAGMA table_info(generated_audio_assets)');
  if (!ledgerColumns.rows.some((row) => String(row.name) === 'render_fingerprint')) {
    console.error(
      `⚠ ${envName} DB 에 generated_audio_assets.render_fingerprint 가 없다 — 마이그레이션 #139 가 아직 안 돌았다.\n` +
        '  배포(=마이그레이션) 뒤에 다시 돌릴 것.',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`환경 ${envName} · 버킷 ${bucket} · 대상 ${targets.length}개`);

  let published = 0;
  let replaced = 0;
  let skipped = 0;
  let failed = 0;
  for (const target of targets) {
    const label = `${target.language}/${target.voiceName}/${target.category}_${String(target.variant).padStart(2, '0')}`;
    try {
      const { synthesisText, displayText, deliveryTagsJson } = systemStockTexts(target.baseText);
      // ⚠ **제공자에게 보낸 그 글자로 키를 만든다** — 시청본도 같은 글자로 구웠고, 서버도 같다.
      const cacheKey = await computeTtsCacheKey({
        provider: PROVIDER,
        providerVoiceId: target.providerVoiceId,
        voiceProfileId: target.profileId,
        modelId: TTS_MODEL_ID,
        language: target.language,
        languageCode: target.language,
        text: synthesisText,
        outputFormat: OUTPUT_FORMAT,
        scope: STOCK_TTS_CACHE_SCOPE, // 서버 `generateStockClip` 과 같은 범위 — 사용자 생성과 키가 겹치지 않는다.
        // 올린 음량도 키에 든다 — 서버 `generateStockClip` 의 `loudnessBoostDb` 와 같은 값이고, 올리는 바이트(사본)도
        // 같은 값으로 올렸다. 그래서 올리기 전에 게시한 클립(dev 의 v4)은 키가 달라 아래 교체 갈래로 간다.
        loudnessBoostDb: TTS_LOUDNESS_BOOST_DB,
        // 끝 무음도 키에 든다 — 붙인 바이트(사본)와 같은 값(`clipTailSilenceMs`), 0 이면 빠진다.
        tailSilenceMs: clipTailSilenceMs(target.category, { clone: false }),
      });
      const objectKey = generatedTtsObjectKey(SYSTEM_VOICE_LIBRARY_USER_ID, cacheKey, OUTPUT_FORMAT);
      const audioUrl = `r2://${objectKey}`;
      // 이 게시본의 렌더 지문(#139) — 시청본 MP3 를 음량만 올린 사본이라 굽는 길이 서버 합성과 다르다.
      const stamp = await renderStamp(
        stockPublishRenderSettings({
          provider: PROVIDER,
          providerVoiceId: target.providerVoiceId,
          language: target.language,
          tailSilenceMs: clipTailSilenceMs(target.category, { clone: false }),
        }),
      );
      const size = statSync(target.stagedPath).size;

      const existing = await publishedMessage(db, target);
      // 이미 지금 문구·모델로 게시됐다(키가 결정론적이라 audio_url 이 같으면 request_hash 도 같다).
      // ⚠ **건너뛰기 전에 원장부터 본다**(리뷰 15차). message 는 들어갔는데 원장 INSERT
      //   전에 끊긴 상태가 남을 수 있고, 그냥 건너뛰면 그 구멍을 **아무도 못 고친다.**
      if (existing && existing.audioUrl === audioUrl) {
        if (dryRun) {
          skipped += 1;
          continue;
        }
        const ledger = await repairLedgerIfMissing(
          db, target, existing.id, cacheKey, objectKey, synthesisText, stamp,
        );
        if (ledger === 'hash-taken') {
          failed += 1;
          console.error(`[보류] ${label} — 원장이 빠졌는데 같은 request_hash 를 다른 오브젝트가 쥐고 있어 채울 수 없다`);
          continue;
        }
        if (ledger === 'repaired') console.log(`[원장 복구] ${label}`);
        skipped += 1;
        continue;
      }

      // ⚠ **같은 request_hash 를 다른 오브젝트가 이미 쥐고 있으면 올리지 않는다**(Codex #840). 해시는 전역 UNIQUE
      //   인데 오브젝트 키는 주인을 담는다. 스톡 키는 스톡 범위(`STOCK_TTS_CACHE_SCOPE`)라 사용자 생성과 겹치지
      //   않지만, 겹치는 행이 있으면 그대로 게시할 때 원장 INSERT 가 무시돼 우리 오브젝트가 원장에 없게 된다.
      //   그 자리는 옛 소리로 계속 울린다(`docs/ops/tts-model-rerender.md`). 실패로 세어 명령이 1 로 끝난다.
      const ledgerUrl = await ledgerAudioUrlFor(db, cacheKey);
      if (ledgerUrl !== null && ledgerUrl !== audioUrl) {
        failed += 1;
        console.error(`[보류] ${label} — 같은 request_hash 의 원장 행이 다른 오브젝트(${ledgerUrl})를 가리킨다`);
        continue;
      }

      // ── 교체 갈래: 살아 있는 행이 옛 소리(옛 모델·옛 문구)를 가리킨다 → 같은 message_id 에 소리만 바꾼다.
      if (existing) {
        if (dryRun) {
          console.log(`[교체] ${label}  ${(size / 1024).toFixed(0)}KB  ${existing.audioUrl ?? '(없음)'} → ${objectKey}`);
          replaced += 1;
          continue;
        }
        // 올린 뒤에 행을 바꾼다 — 행이 없는 오브젝트를 가리키는 순간이 없게. 올리는 것은 음량을 올린 사본이다.
        uploadToR2(bucket, objectKey, target.stagedPath, env);
        const outcome = await replaceStockClipInPlace(db, {
          messageId: existing.id,
          previousAudioUrl: existing.audioUrl,
          ownerUserId: SYSTEM_VOICE_LIBRARY_USER_ID,
          voiceProfileId: target.profileId,
          provider: PROVIDER,
          providerVoiceId: target.providerVoiceId,
          modelId: TTS_MODEL_ID,
          language: target.language,
          cacheKey,
          objectKey,
          outputFormat: OUTPUT_FORMAT,
          displayText,
          synthesisText,
          deliveryTagsJson,
          renderFingerprint: stamp.fingerprint,
          renderRevision: stamp.revision,
        });
        if (outcome === 'replaced') {
          replaced += 1;
          console.log(`[교체 ${replaced}] ${label}  ${(size / 1024).toFixed(0)}KB`);
        } else if (outcome === 'hash-taken') {
          // 위 확인과 이 트랜잭션 사이에 누가 해시를 차지했다 — 행은 그대로다(옛 소리). 다시 돌리면 다시 본다.
          failed += 1;
          console.error(`[보류] ${label} — 게시 직전에 같은 request_hash 의 다른 원장 행이 생겼다`);
        } else {
          // 그 사이 다른 게시가 이 행을 바꿨다 — 다시 돌리면 그 값 기준으로 다시 본다. 방금 올린 오브젝트는
          // 지우지 않는다(결정론적 키라 이긴 쪽이 같은 키일 수 있다 — 아래 새 게시 갈래와 같은 이유).
          skipped += 1;
          console.log(`[교체 건너뜀] ${label} — 그 사이 다른 게시가 바꿨다`);
        }
        continue;
      }

      if (dryRun) {
        console.log(`[예정] ${label}  ${(size / 1024).toFixed(0)}KB  ${objectKey}`);
        published += 1;
        continue;
      }

      uploadToR2(bucket, objectKey, target.stagedPath, env);

      const messageId = crypto.randomUUID();
      // ⚠ **두 행을 한 트랜잭션에 넣는다**(리뷰 15차). 나눠 쓰면 message 만 남고 원장이
      //   빠진 상태가 생기는데, `generated_audio_assets` 는 R2 키의 **유일한 출처**라
      //   그러면 동의 철회·계정 삭제에도 그 오디오를 찾아 지울 수 없다.
      const tx = await db.transaction('write');
      let insertedRows = 0;
      try {
        // 조건부 INSERT — 두 번 돌려도 중복 행이 생기지 않는다(서버의 게시 가드와 같은 술어).
        const inserted = await tx.execute({
          sql: `INSERT INTO messages
                  (id, user_id, voice_profile_id, text, synthesis_text, delivery_tags_json,
                   category, language, variant, is_preset, audio_url)
                SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?
                 WHERE NOT EXISTS (
                   SELECT 1 FROM messages
                    WHERE voice_profile_id = ? AND category = ? AND language = ? AND variant = ?
                      AND COALESCE(is_preset, 0) = 1 AND retired_at IS NULL
                 )`,
          args: [
            messageId, SYSTEM_VOICE_LIBRARY_USER_ID, target.profileId,
            displayText, synthesisText, deliveryTagsJson,
            target.category, target.language, target.variant, audioUrl,
            target.profileId, target.category, target.language, target.variant,
          ],
        });
        insertedRows = inserted.rowsAffected ?? 0;
        if (insertedRows > 0) {
          // 위 업로드 전 확인과 같은 판정을 트랜잭션 안에서 한 번 더 한다(Codex #840) — 해시를 다른 오브젝트가
          // 쥐었으면 던져서 message INSERT 까지 되돌린다. 같은 오브젝트의 행이 있으면 그 행을 쓴다.
          const heldBy = await ledgerAudioUrlFor(tx, cacheKey);
          if (heldBy !== null && heldBy !== audioUrl) {
            throw new Error(`같은 request_hash 의 원장 행이 다른 오브젝트(${heldBy})를 가리킨다`);
          }
          if (heldBy === null) await tx.execute({
            sql: `INSERT INTO generated_audio_assets
                    (id, user_id, voice_profile_id, message_id, provider, provider_voice_id,
                     model_id, language, request_hash, text,
                     audio_url, audio_object_key, audio_format, render_fingerprint, render_revision)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              crypto.randomUUID(), SYSTEM_VOICE_LIBRARY_USER_ID, target.profileId, messageId,
              PROVIDER, target.providerVoiceId, TTS_MODEL_ID, target.language,
              cacheKey, synthesisText, audioUrl, objectKey, OUTPUT_FORMAT,
              stamp.fingerprint, stamp.revision,
            ],
          });
        }
        await tx.commit();
      } catch (txError) {
        await tx.rollback().catch(() => {});
        throw txError;
      }

      if (insertedRows === 0) {
        // 그 사이 누군가 같은 자리를 채웠다. **여기서 오브젝트를 지우지 않는다** — 키가
        // 결정론적이라 이긴 쪽이 가리키는 것이 **방금 우리가 올린 그 오브젝트**일 수 있고,
        // 지우면 막 게시된 행이 404 를 가리킨다.
        // ⚠ **보관 스윕이 회수해 주지는 않는다**(2026-09-08 정정 — 예전 주석이 그렇게
        //   적고 있었다). 백엔드는 버킷을 훑지 않는다: 삭제는 `pending_external_deletions`
        //   큐로만 돌고, TTL 스윕은 `generated_audio_assets` 행에서 출발하는 데다
        //   `is_preset = 1` 을 아예 제외한다(`audio-retention.ts`). 이긴 쪽이 다른 글자로
        //   구워 키가 갈라진 경우에만 미아가 생기는데 그건 **영구히 남는다** — 몇 백 KB 라
        //   방치가 오답은 아니고, 지울 거면 사람이 `wrangler r2 object delete` 로 지운다.
        skipped += 1;
        continue;
      }
      published += 1;
      console.log(`[${published}] ${label}  ${(size / 1024).toFixed(0)}KB`);
    } catch (error) {
      failed += 1;
      console.error(`[실패] ${label}  ${(error as Error).message.slice(0, 200)}`);
    }
  }

  console.log(
    `\n게시 ${published}개 · 교체 ${replaced}개 · 이미 있음 ${skipped}개${failed ? ` · 실패 ${failed}개(다시 돌리면 그것만 재시도한다)` : ''}`,
  );
  if (failed > 0) process.exitCode = 1;
}

/** 환경의 DB. 게시 갈래는 게시본 사본을 다 만든 **뒤에** 연다(위 `categoryIncluded` 주석). */
function openDb(env: Record<string, string>): Client {
  return createClient({ url: env.TURSO_DATABASE_URL!, authToken: env.TURSO_AUTH_TOKEN });
}

await main();
