# 합성 모델·음량을 바꿀 때 — 게시된 클립을 **제자리에서** 다시 굽는다

> 근거: [`docs/spec/voice-and-message.md`](../spec/voice-and-message.md) §5-3·§10, [`docs/spec/tts-render-and-budget.md`](../spec/tts-render-and-budget.md).
> v4 Turbo 전환(#124, 2026-09-30)과 +4 dB(2026-10-08) 회차의 단계별 기록·실측은 git 이력에 있다(2026-12-30 에 줄였다).

- **값은 코드 상수다** — `packages/backend/src/lib/tts-model.ts` 의 `TTS_MODEL_ID`·`TTS_LOUDNESS_BOOST_DB`. 워커 시크릿으로 바꾸는 길은 없다.
  배포하면 **새로 만드는 소리만** 바뀐다. 이미 게시된 클립은 저절로 다시 굽히지 않는다.
- **대상별로 따로 돈다.**
  - 클론 사전렌더: 큐 재적재 마이그레이션(#124 처럼) → cron 이 같은 message_id 에 덮어쓴다. 앱이 켜져 있으면 `POST /voice/:id/prerender/advance` 가 앞당긴다.
  - 시스템 스톡(4목소리 × 3언어 × 20): `npm run preview:stock` 으로 시청본을 굽고 → 사람이 듣고 → `npm run publish:stock -- --env dev|prod` 의 **교체 갈래**(dev 먼저, main 배포 뒤 prod).
  - 직접 입력: 미리 굽지 않는다. 그 사람이 다시 받을 때 새 설정으로 굽고 세지 않는다.
  - 앱 번들 인사말·랜딩 미리듣기: `preview:stock -- --category greeting` → `res/raw` → `npm run boost:greetings`, 앱 릴리스에 싣는다.
- ⚠ **은퇴시키지 않는다.** 은퇴는 화면 글자가 바뀔 때만이다. 제자리 교체는 앱이 바뀐 `audio_url` 을 보고 다시 받고, 받기 전까지 옛 파일로 울린다(무음 없음).
- **예산을 정하지 않으면 굽지 않는다.** `preview:stock` 은 `TTS_RERENDER_BATCH_MAX_CHARS`·`TTS_RERENDER_CONCURRENCY`(로컬 환경 변수)가 없으면 dry-run 이다.
  목록·예상 글자는 관리자 `GET /admin/tts/render-backlog`. ElevenLabs 키는 dev·prod 공용이라 운영 생성과 같은 한도에서 나간다.
- ⚠ **모델을 바꾸면 목소리 높이 보정이 꺼진다**(`appliedPitchSemitones` — 보정값은 등록 때의 모델 기준이다). 바꾸기 전에 그대로 둘지 먼저 정한다.
- `publish:stock` 의 `[보류]` 줄은 같은 `request_hash` 를 다른 오브젝트가 쥐고 있다는 뜻이다. 그 자리는 바꾸지 않았고 옛 소리로 계속 울린다.
  `generated_audio_assets` 행을 보고 원인을 찾은 뒤 다시 돌린다(사용자 행은 손으로 지우지 않는다).
- **완료 확인**: `npm run publish:stock -- --env <dev|prod> --dry-run` 의 끝줄이 `게시 0개 · 교체 0개 · 이미 있음 240개`. 번들은 `npm run boost:greetings -- --check`.
- **되돌리기**: 상수를 되돌리고(revert) 같은 절차를 반대로 한 번 더 돈다. 게시하지 않았으면 되돌릴 것이 없다.
