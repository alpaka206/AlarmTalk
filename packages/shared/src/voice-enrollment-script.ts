import scriptsJson from './voice-enrollment-script.json';

/**
 * 목소리 등록 화면이 읽으라고 권하는 **제시 대본** — 단일 출처는 옆의 `voice-enrollment-script.json` 이다.
 *
 * 두 앱은 TypeScript 를 못 쓰니 같은 글을 손으로 둔다(안드로이드 `voices2_record_script` — `res/values{,-en,-ja}/strings.xml`,
 * iOS `VoiceCloneUploadFlow.recordingScript`). 예전에는 서버가 이 글로 등록 녹음이 대본을 읽은 것인지 가렸는데,
 * 말투 분석을 2026-12-06 에 없애면서 그 판정도 지웠다 — 지금은 세 벌이 같은 글인지만 지킨다.
 *
 * ⚠ **대본을 고치면 여기도 고친다.** 문장부호·띄어쓰기만 다른 것은 같은 글로 본다(iOS 영어는 줄표를 쓴다). CI lint 의
 * `scripts/check-voice-enrollment-script.py` 가 세 벌을 대조한다.
 */
export const VOICE_ENROLLMENT_SCRIPT_LANGUAGES = ['ko', 'en', 'ja'] as const;
export type VoiceEnrollmentScriptLanguage = (typeof VOICE_ENROLLMENT_SCRIPT_LANGUAGES)[number];

export const VOICE_ENROLLMENT_SCRIPTS: Readonly<Record<VoiceEnrollmentScriptLanguage, string>> =
  scriptsJson;
