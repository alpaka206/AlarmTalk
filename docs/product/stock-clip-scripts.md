# 기본 목소리 대사 (스톡 클립)

> 2026-12-30 에 줄였다. 예전에는 이 문서가 대사의 단일 출처였지만 새 묶음(`cheer_v2`·`wake_v1`·`fortune_v2`·`weather_v2`·
> `medication_v2`)이 생기며 원본이 코드로 옮겨 갔고, 이 문서의 대사 목록은 옛 묶음만 담은 채 낡았다. 옛 전문과
> 미구현 제안(주식·환율 `market`)은 git 이력에 있다.

## 대사는 어디에 있나

| 묶음 | 원본 |
| --- | --- |
| 옛 날씨·약·운세·기본 인사말(greeting) | `packages/backend/src/lib/stock-clips.ts` 의 `STOCK_CLIP_PRESETS` 리터럴 |
| 응원(`cheer_v1`·`cheer_v2`)·기상 인사(`wake_v1`)·사주 운세(`fortune_v2`)·새 날씨·새 약 | `packages/shared/src/stock-content.json` — 사람이 읽는 검수표는 [`stock-content-review.md`](stock-content-review.md)(생성 파일) |

규칙(묶음·공개 표식·은퇴)은 [`docs/spec/voice-and-message.md`](../spec/voice-and-message.md) §5-3·§5-4 가 유일 출처다.

## 대사를 쓸 때 지킬 것

기본 목소리 문구는 **적힌 글자 그대로** ElevenLabs 로 간다(번역·검증을 거치지 않는다). 그래서 아래가 유일한 방어선이다.

1. **대괄호 태그를 넣지 않는다**(v4 Turbo — 톤은 문장으로 전한다. `test/stock-clips.test.ts` 가 잠근다).
2. **깨우는 알람이다.** 공감으로 시작해도 끝은 분명히 깨운다.
3. **숫자를 읽지 않는다.** 미리 합성해 두는 문구라 오늘 수치를 담을 수 없다 — 방향과 상태만 말한다.
4. **4개 목소리(시우·미나·도현·애니 — 애니의 내부 식별자는 `narin`)가 같은 대사를 쓴다.**
5. **나간 순서·ID 는 바꾸지 않는다.** 클라가 인덱스로 매칭한다. 게시된 문장을 고치려면 새 묶음을 만든다.
6. **응원은 연애 문구가 아니다**(응원·자기돌봄). 카테고리 id 는 `cheer` 이고 옛 값 `love` 는 읽을 때만 접는다(`normalizeStockCategory`).

## 문구를 바꿀 때

텍스트만 고치고 끝나지 않는다. 옛 행을 은퇴시키거나(화면 글자가 바뀔 때, #110 방식) 제자리 교체하는(소리만 바뀔 때,
#124 방식) 마이그레이션이 함께 가야 한다 — `test/migrations-stock-refresh.test.ts` 가 카탈로그 지문과 마지막 무효화 마이그레이션
이름을 대조한다. 굽기·게시는 `npm run preview:stock` → 사람이 듣는다 → `npm run publish:stock -- --env dev|prod`
([`docs/ops/tts-model-rerender.md`](../ops/tts-model-rerender.md)).
