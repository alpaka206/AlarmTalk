/**
 * 알람 문구의 **글자 다루기** — 대괄호 태그, 글자 웃음, 화면 문구, 등록 녹음 전사의 말소리 세기.
 *
 * 2026-12-06 에 Gemini(Vertex)를 통째로 뺐다(오너 결정). 이 파일은 그때까지 `lib/vertex-translate.ts` 에 함께 있던
 * 것 가운데 **모델을 부르지 않는** 부분만 남긴 것이다. 문구를 만들거나 옮기는(번역) 코드는 없다 — 등록 목소리의 대사는
 * 기본 목소리 대사 그대로이고(`lib/stock-clips.ts` `cloneFixedLine`), 직접 입력은 사용자가 친 글 그대로 읽는다.
 */
import { typedLaughterToTags } from './typed-laughter';

/// 대괄호 태그의 **모양**. 이 한 벌이 유일 출처다 — 예전에는 같은 문자셋이 네 군데에
/// 리터럴로 박혀 있어, 하나만 넓히면 "태그로 인식은 되는데 화면에서 안 벗겨지는" 상태가 됐다.
///
/// ⚠ **쉼표를 빼지 말 것.** ElevenLabs v3 태그는 고정 enum 이 아니라 자연어 지시라
/// `[low, controlled]`·`[measured, deliberate]` 같은 두 마디 지시가 흔하다. 쉼표가 빠져
/// 있던 동안 그 형태는 **태그로 인식조차 되지 않아** 그냥 글자로 낭독되거나 뒤 검사에서
/// 통째로 폐기됐다(2026-08-13 실측).
export const TAG_BODY_PATTERN = '[a-z][a-z ,-]{1,48}';
const TAG_RE = new RegExp(`\\[${TAG_BODY_PATTERN}\\]`, 'i');
const TAG_RE_GLOBAL = new RegExp(`\\[${TAG_BODY_PATTERN}\\]`, 'gi');
/// 태그 하나를 **양옆 공백까지** 잡는다 — 지운 자리를 메울 때 공백을 한 번에 본다(`tagGapFill`).
const TAG_WITH_GAP_RE_GLOBAL = new RegExp(`[ \\t]*\\[${TAG_BODY_PATTERN}\\][ \\t]*`, 'gi');


/// 띄어 쓰는 글자인가 — 일본어·중국어는 띄어 쓰지 않으므로 빼고 본다.
function isSpacedWordChar(ch: string): boolean {
  return /[\p{L}\p{N}]/u.test(ch) && !/[぀-ヿ一-鿿]/.test(ch);
}

/**
 * 지운 태그 자리를 무엇으로 메울까 — `TAG_WITH_GAP_RE_GLOBAL` 로 잡은 조각(태그 + 양옆 공백)과 그 자리를 본다.
 *
 * - 문구 처음·끝, 또는 **문장부호 앞**이면 아무것도 남기지 않는다. 공백을 남기면 `Wake up [laughs].` 가
 *   `Wake up .`, `Hello [laughs], now` 가 `Hello , now` 가 된다(Codex #830).
 * - 공백이 있었으면 한 칸 — `일어나 [laughs] 자기야` → `일어나 자기야`.
 * - 붙어 있었으면 양옆이 낱말일 때만 한 칸이다. 빈 문자열로 지우면 `Good[softly]morning` 의 두 낱말이
 *   붙는다(Codex #801). 쉼표·마침표 **뒤**(`할머니,[softly]일어나세요`)도 뒤가 낱말이면 한 칸이다.
 *   일본어·중국어는 띄어 쓰지 않으므로 붙인다.
 */
function tagGapFill(piece: string, offset: number, whole: string): string {
  const before = whole[offset - 1] ?? '';
  const after = whole[offset + piece.length] ?? '';
  if (!before || !after || /[,.!?…;:~〜、。，．！？；：)）」』]/u.test(after)) return '';
  if (/^[ \t]|[ \t]$/.test(piece)) return ' ';
  return isSpacedWordChar(after) && (isSpacedWordChar(before) || /[,.!?…;:]/u.test(before)) ? ' ' : '';
}
// ── 태그 ────────────────────────────────────────────────────────────────────────
// ⚠ **우리는 딜리버리 태그를 붙이지 않는다**(2026-09-30, eleven_v4_turbo 전환 — 스펙 §10).
//
// 남은 대괄호는 둘뿐이다:
//  1. **사용자가 직접 친 것** — 사용자의 글이라 건드리지 않는다.
//  2. **사용자가 친 글자 웃음(ㅋㅋ·haha·www)을 바꾼 `[laughs]`** — v4 도 'ㅋㅋㅋ' 를 '크크크' 로 읽는다(스펙 §9).

/**
 * 웃음 태그인가(`[laughs]`·`[giggles]`·`[chuckles]`·`[laughs nervously]` …).
 *
 * 화면 문구에서는 서버가 넣은 웃음만 벗긴다(`withoutServerLaughter`).
 *
 * 글자 웃음을 대괄호에 넣은 것(`[haha]`·`[lol]`·`[www]`)도, 거기에 꾸밈말을 붙인 것(`[haha loudly]`·`[lol nervously]`)도
 * 웃음이다(Codex #830) — `[laughs nervously]` 를 웃음으로 보는 것과 같다.
 */
export function isLaughterTag(tag: string): boolean {
  const normalized = normalizeTag(tag);
  if (!normalized) return false;
  if (['laugh', 'giggl', 'chuckl'].some((word) => normalized.includes(word))) return true;
  return normalized.split(/[\s,]+/).some((word) => {
    const spoken = typedLaughterToTags(word);
    return spoken !== word && !hasSpokenWords(spoken);
  });
}

/// 태그를 벗기고도 낭독할 말(글자·숫자)이 남는가. 문장부호만 남으면 말이 없는 것이다.
function hasSpokenWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(normalizeAlarmTextWithoutTags(text));
}

/// 글에 든 웃음 태그를 이름별로 센다(`[chuckles]` 두 번 → `chuckles: 2`).
function laughterTagCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tag of (text.match(TAG_RE_GLOBAL) ?? []).filter(isLaughterTag)) {
    const name = normalizeTag(tag);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/**
 * 직접 입력의 글자 웃음(ㅋㅋ·haha·www·(笑))을 합성용 `[laughs]` 로 바꾼다(`lib/typed-laughter.ts`).
 *
 * ⚠ **웃음만 있는 문구('ㅋㅋㅋ')는 그대로 둔다.** 바꾸면 합성 글자가 태그뿐이라 낭독할 말이 없다 —
 *   태그뿐인 요청을 제공자가 어떻게 합성하는지는 확인하지 않았다. 예전과 같은 글자로 보내는 쪽이 안전하다.
 */
export function speakTypedLaughter(text: string): string {
  const converted = typedLaughterToTags(text);
  // 문장부호만 남아도('ㅋㅋㅋ!'·'haha…') 낭독할 말이 없는 것이다 — 글자·숫자가 남아야 한다(Codex #830).
  return converted !== text && hasSpokenWords(converted) ? converted : text;
}


/**
 * 등록 녹음에 **말소리가 있다**고 볼 최소 전사 길이 — `speechCharCount` 로 센 글자 수다.
 *
 * 등록(`POST /voice/clone`)은 이보다 짧으면 목소리를 만들지 않는다(`VOICE_CLONE_NO_SPEECH`). 20자는 한두 마디다 — 등록 녹음은
 * 12초 이상이라 읽어 내려간 녹음의 전사는 수십~수백 자다(`docs/spec/voice-and-message.md` §4-1).
 */
export const MIN_SPEECH_TRANSCRIPT_CHARS = 20;

/** 전사 속 소리 표시 — 괄호·대괄호(전각 포함) 한 겹. 등록 대본(`packages/shared/src/voice-enrollment-script.json`)에는 이 글자가 없다. */
const TRANSCRIPT_SOUND_TAG = /\([^()]*\)|\[[^[\]]*\]|（[^（）]*）|［[^［］]*］/g;

/**
 * 전사에서 **말소리로 셀 글자 수** — 소리 표시(`(laughter)`·`(footsteps)`·`[music]` 같은 괄호 속)를 빼고 앞뒤 공백을
 * 걷은 글자 수(UTF-16 단위). `MIN_SPEECH_TRANSCRIPT_CHARS` 와 견주는 값은 언제나 이것이다.
 *
 * ⚠ **전사 길이를 그대로 세지 말 것**(2026-10-11). Scribe 는 소리 표시를 **기본으로** 붙인다(`tag_audio_events` 기본값
 * true — `ElevenLabsClient.speechToText` 는 그 값을 보내지 않는다). 그대로 세면 TV·선풍기·발소리만 든 녹음이
 * `(background noise) (footsteps) (door closes)` 로 20자를 넘겨 '말소리가 있다' 가 되고, 쓸 수 없는 목소리가 만들어진다
 * (2026-10-10 prod ALARMTALK-BACKEND-F 가 막으려는 바로 그 등록). 세는 것만 말소리로 한다.
 */
export function speechCharCount(transcript: string): number {
  return transcript.replace(TRANSCRIPT_SOUND_TAG, '').trim().length;
}

export function extractTags(text: string): string[] {
  // ⚠ 정규식을 여기 다시 쓰지 말 것 — `TAG_BODY_PATTERN` 한 곳에서 파생한다.
  const matches = text.match(TAG_RE_GLOBAL) ?? [];
  return Array.from(new Set(matches.map((tag) => normalizeTag(tag))));
}

function normalizeTag(tag: string): string {
  return tag.replace(/^\[/, '').replace(/\]$/, '').trim().toLowerCase();
}

export function normalizeAlarmTextWithoutTags(text: string): string {
  return text
    .replace(new RegExp(`\\s*\\[${TAG_BODY_PATTERN}\\]\\s*`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 표시/저장 문구(messageText)용: 사용자가 직접 입력한 대괄호는 그대로 보존하고, 그 밖의 대괄호는 벗긴다.
//
// - originalText 에 대괄호가 있으면: 사용자가 친 것이므로 합성 텍스트를 그대로 쓴다(트림만).
//   '[after lunch]'·'오늘도 [happy]'·'[calm]'만 입력해도 문구가 안 지워진다.
// - 없으면: 합성 텍스트 안의 대괄호는 서버가 넣은 것(글자 웃음을 바꾼 `[laughs]`)이거나 옛 태그뿐이므로
//   위치·개수와 무관하게 모두 제거하고 내부 공백을 한 칸으로 정리한다(normalizeAlarmTextWithoutTags 재사용).
//   우리는 이제 태그를 붙이지 않지만(위 「태그」 머리말), 프리셋 경로는 빈 원문을 넘겨 이 갈래로 온다.
//
// ⚠ 사용자가 대괄호를 쳤으면 합성 글자에 서버가 넣은 웃음(`[laughs]` — 사용자가 친 ㅋㅋ 를 바꾼 것)은 소리로만 남기고
//   화면에는 싣지 않는다(스펙 §9, Codex #830) — 사용자가 대괄호로 친 웃음 태그만 친 수만큼 남긴다(`withoutServerLaughter`).
export function deriveAlarmDisplayText(synthesisText: string, originalText: string): string {
  if (TAG_RE.test(originalText.trim())) {
    return withoutServerLaughter(synthesisText.trim(), laughterTagCounts(originalText));
  }
  return normalizeAlarmTextWithoutTags(synthesisText);
}

/// 화면 문구용 — 사용자가 대괄호로 친 웃음 태그(`userTags`, 친 수만큼)만 남기고 나머지 웃음 태그는 벗긴다.
/// 벗길 것이 없으면 **공백까지 그대로** 돌려준다(캐시 키가 화면 문구를 그대로 싣는다 — `routes/tts.ts` `cacheKeyText`).
function withoutServerLaughter(text: string, userTags: ReadonlyMap<string, number>): string {
  const userLeft = new Map(userTags);
  const stripped = text.replace(TAG_WITH_GAP_RE_GLOBAL, (piece: string, offset: number, whole: string) => {
    if (!isLaughterTag(piece.trim())) return piece;
    const name = normalizeTag(piece.trim());
    const left = userLeft.get(name) ?? 0;
    if (left > 0) {
      userLeft.set(name, left - 1);
      return piece;
    }
    return tagGapFill(piece, offset, whole);
  });
  return stripped === text ? text : stripped.replace(/[ \t]{2,}/g, ' ').trim();
}

