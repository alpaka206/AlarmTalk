/**
 * 기본 목소리 4명 — 앱이 보여 주는 순서 그대로. 히어로 미리듣기(`components/voice-preview.tsx`)와
 * 목소리 탭 그림(`components/sections/whose-voice.tsx`)이 같은 목록·같은 번역 키(`voices.<id>`)를 쓴다.
 * 애니의 파일명은 앱과 같은 이력상 이름이 아니라 표시 이름을 따른다.
 */
export const PREVIEW_VOICES = ["siwoo", "mina", "dohyun", "aeni"] as const;

export type VoiceId = (typeof PREVIEW_VOICES)[number];
