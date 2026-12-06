import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import type { AppEnv } from '../src/types';
import { createMockDB, jsonReq, ID } from './helpers';

const mockDB = createMockDB();

vi.mock('../src/lib/db', () => ({
  getDB: () => mockDB.client,
}));

import ttsRoutes from '../src/routes/tts';
import voiceProfileRoutes from '../src/routes/voice-profile';

function authWithResolvedPk(userId = 'user-1', userPk = 'user-pk-1') {
  return async (c: Context<AppEnv>, next: Next) => {
    c.set('userId', userId);
    c.set('userIdPK', userPk);
    c.set('userEmail', 'user@test.com');
    c.set('userName', 'Test User');
    await next();
  };
}

function buildApp() {
  const app = new Hono<AppEnv>();
  app.use('*', authWithResolvedPk());
  app.route('/tts', ttsRoutes);
  app.route('/vp', voiceProfileRoutes);
  return app;
}

function cloneRequest(): Request {
  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), 'sample.wav');
  form.append('name', '테스트');
  form.append('durationMs', '90000');
  form.append('isDraft', 'true');
  return new Request('http://localhost/vp/clone', { method: 'POST', body: form });
}

beforeEach(() => {
  mockDB.reset();
});

// 알람 쓰기(`POST /alarm`)의 유료 게이트는 서버 알람 사본과 함께 없앴다(#147) — 옛 앱 호환 자리는 저장하지 않으므로
// 막을 것이 없다(`alarm-compat.test.ts`). 유료 목소리의 문은 합성(`/tts/generate`)·클론·오디오 내려받기다.
describe('paid voice access gates', () => {
  it('blocks TTS generation with a personal voice for a resolved free-plan user', async () => {
    mockDB.pushResult([{ plan: 'free' }]);
    // findUsableVoiceProfile: 본인 소유의 (시스템이 아닌) 보이스
    mockDB.pushResult([{ id: ID.alarm, user_id: 'user-pk-1', status: 'ready', is_system: 0 }]);

    const res = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, text: 'hello' }),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).error_code).toBe('VOICE_FEATURE_REQUIRES_PAID_PLAN');
  });

  // ⚠ **2026-10-26 뒤집음** — 무료도 기본 목소리 직접 입력을 월 3회 만든다(`docs/spec/voice-and-message.md` §8). 이 테스트는
  //   예전에 그 반대("무료는 막힌다")를 지키고 있었다. 프리셋 게이트를 통과했음만 본다(그 뒤 한도·합성 단계가 있다).
  it('lets a free-plan user type custom text with a system stock voice (월 3회 기본분)', async () => {
    mockDB.pushResult([{ plan: 'free' }]);
    mockDB.pushResult([]); // findUsableVoiceProfile: owned 보이스 없음
    // findUsableVoiceProfile: 시스템 스톡 보이스
    mockDB.pushResult([{ id: ID.alarm, user_id: 'system-user', status: 'ready', is_system: 1 }]);

    const res = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, text: 'hello' }),
    );

    expect((await res.json()).error_code).not.toBe('FREE_PLAN_PRESET_ONLY');
  });

  // F2: 유료 사용자가 '기본(시스템) 목소리'를 고르면 무료처럼 프리셋(날씨/약)만 허용한다 —
  // 직접 입력(커스텀 텍스트)은 차단(BASIC_VOICE_PRESET_ONLY). 이렇게 커스텀 클론 슬롯 공간을 아낀다.
  // ⚠ **이 테스트가 옛 제한을 고정하고 있었다**(2026-08-11 뒤집음).
  // 유료 사용자가 기본(시스템) 목소리를 고르면 직접 입력이 막혔는데, 이용권을 산 사람이
  // **왜 안 되는지 알 수 없는 벽**을 만나는 자리였다. 시스템 보이스에도
  // `elevenlabs_voice_id` 가 있어 말할 수는 있고, 막던 이유(비용)는 **직접 입력 월 한도**가
  // 이미 세고 있다 — 한도를 차감하는 조건으로 열었다.
  it('lets a paid user type custom text with a basic (system) voice', async () => {
    mockDB.pushResult([{ plan: 'plus' }]); // 유료 사용자
    mockDB.pushResult([]); // findUsableVoiceProfile: 본인 소유 보이스 없음
    // findUsableVoiceProfile: 시스템(기본) 보이스
    mockDB.pushResult([{ id: ID.alarm, user_id: 'system-user', status: 'ready', is_system: 1 }]);

    const res = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, text: 'hello' }),
    );

    // 프리셋 게이트를 통과했음만 본다(그 뒤 동의·합성 단계에서 다른 응답이 날 수 있다).
    expect((await res.json()).error_code).not.toBe('BASIC_VOICE_PRESET_ONLY');
  });

  // 번역은 2026-12-06 에 없앴다 — 옛 앱의 `translate: true` 는 받고 버린다. 친 글 그대로 읽는 직접 입력과 같은 길이라
  // 기본 목소리에서도 막지 않는다(예전에는 번역이라 403 `BASIC_VOICE_PRESET_ONLY` 였다).
  it('treats a legacy translate request as plain manual text on a basic (system) voice', async () => {
    mockDB.pushResult([{ plan: 'plus' }]);
    mockDB.pushResult([]);
    mockDB.pushResult([{ id: ID.alarm, user_id: 'system-user', status: 'ready', is_system: 1 }]);

    const res = await buildApp().request(
      jsonReq('POST', '/tts/generate', {
        voice_profile_id: ID.alarm,
        text: 'hello',
        translate: true,
      }),
    );

    expect((await res.json()).error_code).not.toBe('BASIC_VOICE_PRESET_ONLY');
  });

  // F2 대비군: 유료 사용자가 '자기 커스텀 클론'(is_system=0)을 고르면 직접 입력은 F2 프리셋
  // 게이트에 걸리지 않는다(=BASIC_VOICE_PRESET_ONLY 아님). 커스텀 클론은 전체 기능 사용 가능.
  it('does not apply the basic-voice preset gate to a paid user with their own custom clone', async () => {
    mockDB.pushResult([{ plan: 'plus' }]); // 유료 사용자
    // findUsableVoiceProfile: 본인 소유 커스텀 클론(is_system=0)
    mockDB.pushResult([{ id: ID.alarm, user_id: 'user-pk-1', status: 'ready', is_system: 0 }]);

    const res = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, text: 'hello' }),
    );

    // F2 게이트를 통과했음만 검증한다(그 뒤 동의/합성 단계에서 다른 응답이 날 수 있음).
    expect((await res.json()).error_code).not.toBe('BASIC_VOICE_PRESET_ONLY');
  });

  // ⚠ **2026-12-06 뒤집음** — 초안(결제 전 미리듣기)은 무료에도 연다(오너: "무료 미리듣기 하고 미결제 시 삭제"). 유료가
  //   지키는 것은 확정(승격)·알람에 쓰기다. 무료는 플랜 게이트 대신 24시간 안전 한도를 지나 동의 검사로 간다.
  it('lets a free-plan user start a draft clone — 플랜이 아니라 다음 게이트(동의)에서 멈춘다', async () => {
    mockDB.setConsentMissing(true);
    mockDB.pushResult([{ plan: 'free' }]);
    mockDB.pushResult([{ recent_drafts: 0 }]); // 24시간 안에 만든 초안 수

    const res = await buildApp().request(cloneRequest());

    expect(res.status).toBe(403);
    expect((await res.json()).error_code).toBe('CONSENT_REQUIRED');
  });

  it('무료 계정이 24시간에 초안을 3번 만들었으면 429 VOICE_FREE_PREVIEW_LIMIT_REACHED — 동의·업로드를 보지 않는다', async () => {
    mockDB.setConsentMissing(true);
    mockDB.pushResult([{ plan: 'free' }]);
    mockDB.pushResult([{ recent_drafts: 3 }]);

    const res = await buildApp().request(cloneRequest());

    expect(res.status).toBe(429);
    expect((await res.json()).error_code).toBe('VOICE_FREE_PREVIEW_LIMIT_REACHED');
    expect(mockDB.calls.some((call) => /FROM user_consents/i.test(call.sql))).toBe(false);
  });

  it('유료 계정에는 그 안전 한도를 묻지 않는다', async () => {
    mockDB.setConsentMissing(true);
    mockDB.pushResult([{ plan: 'plus' }]);

    await buildApp().request(cloneRequest());

    expect(mockDB.calls.some((call) => call.sql.includes('recent_drafts'))).toBe(false);
  });

  it('계정 행이 없으면 초안도 만들지 못한다(fail-closed)', async () => {
    mockDB.pushResult([]);

    const res = await buildApp().request(cloneRequest());

    expect(res.status).toBe(403);
    expect((await res.json()).error_code).toBe('VOICE_FEATURE_REQUIRES_PAID_PLAN');
  });

  // 무료의 초안 미리듣기: 문구는 서버가 정한 인사 한 문장뿐이다. 초안이 아닌 내 목소리·미리듣기가 아닌 요청은 그대로 막힌다.
  it('lets a free-plan user hear the confirmation preview of their own draft', async () => {
    mockDB.pushResult([{ plan: 'free' }]);
    mockDB.pushResult([{ id: ID.alarm, user_id: 'user-pk-1', status: 'ready', is_system: 0, is_draft: 1, elevenlabs_voice_id: 'el-draft' }]);

    const res = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, language: 'ko', draft_preview: true }),
    );

    const code = (await res.json()).error_code;
    expect(code).not.toBe('VOICE_FEATURE_REQUIRES_PAID_PLAN');
    expect(code).not.toBe('FREE_PLAN_PRESET_ONLY');
  });

  it('무료는 초안을 미리듣기 말고는 쓸 수 없고, 확정된 내 목소리의 미리듣기도 열리지 않는다', async () => {
    mockDB.pushResult([{ plan: 'free' }]);
    mockDB.pushResult([{ id: ID.alarm, user_id: 'user-pk-1', status: 'ready', is_system: 0, is_draft: 1, elevenlabs_voice_id: 'el-draft' }]);
    const plain = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, text: 'hello' }),
    );
    expect((await plain.json()).error_code).toBe('VOICE_DRAFT_NOT_USABLE');

    mockDB.pushResult([{ plan: 'free' }]);
    mockDB.pushResult([{ id: ID.alarm, user_id: 'user-pk-1', status: 'ready', is_system: 0, is_draft: 0, elevenlabs_voice_id: 'el-1' }]);
    const official = await buildApp().request(
      jsonReq('POST', '/tts/generate', { voice_profile_id: ID.alarm, language: 'ko', draft_preview: true }),
    );
    expect((await official.json()).error_code).toBe('VOICE_PREVIEW_DRAFT_REQUIRED');
  });

  // GET /tts/messages/:id/audio 의 무료 잠금: 다운그레이드로 유료 데이터를 지우지 않고 보존만 하므로,
  // 오디오 서빙 경로가 보이스 소유자의 plan 을 강제하지 않으면 무료 사용자가 유료 합성 오디오를
  // 직접 내려받는 우회가 생긴다(Codex #594 P1). 클론 목소리는 그 주인이 **호출자 본인**이고 유료일 때만 연다
  // (목소리 공유는 2026-10-20 에 없앴다 — 받는 갈래는 내 문구·시스템 스톡 프리셋 둘이다, `message-audio-pair.test.ts`).
  function audioRow(overrides: Record<string, unknown>) {
    return {
      id: ID.message,
      user_id: 'user-pk-1',
      voice_profile_id: ID.alarm,
      text: 'hi',
      synthesis_text: 'hi',
      delivery_tags_json: null,
      audio_url: 'r2://generated/x.mp3',
      category: 'custom',
      is_system: 0,
      owner_id: 'user-pk-1',
      owner_plan: 'plus',
      ...overrides,
    };
  }

  it('locks retained paid-voice audio when the voice owner is on the free plan', async () => {
    mockDB.pushResult([audioRow({ is_system: 0, owner_plan: 'free' })]);

    const res = await buildApp().request(
      new Request(`http://localhost/tts/messages/${ID.message}/audio`),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).error_code).toBe('VOICE_LOCKED_FREE_PLAN');
    // 받는 갈래는 내 문구(내 목소리·시스템 목소리)와 시스템 스톡 프리셋뿐이다 — 받은 알람·공유 목소리 갈래가 없다.
    const sql = mockDB.calls[0]!.sql;
    expect(sql).not.toMatch(/target_user_id|alarm_recipient_state|plan_group|is_shared/);
  });

  it('locks another account\'s clone audio even when that owner is paid — 남의 목소리 갈래는 없다', async () => {
    mockDB.pushResult([audioRow({ is_system: 0, owner_id: 'other-pk', owner_plan: 'plus' })]);

    const res = await buildApp().request(
      new Request(`http://localhost/tts/messages/${ID.message}/audio`),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).error_code).toBe('VOICE_LOCKED_FREE_PLAN');
  });

  it('serves paid-voice audio when the voice owner is still on a paid plan', async () => {
    // audio_url=null 이면 잠금 게이트를 통과한 뒤 404(오디오 없음)로 떨어진다 — R2 목 없이
    // '게이트를 통과했다'만 검증한다(403 이 아님).
    mockDB.pushResult([audioRow({ is_system: 0, owner_plan: 'plus', audio_url: null })]);

    const res = await buildApp().request(
      new Request(`http://localhost/tts/messages/${ID.message}/audio`),
    );

    expect(res.status).not.toBe(403);
    expect((await res.json()).error_code).toBe('MESSAGE_AUDIO_MISSING');
  });

  it('never locks system stock voice audio even for a free-plan owner', async () => {
    mockDB.pushResult([audioRow({ is_system: 1, owner_plan: 'free', audio_url: null })]);

    const res = await buildApp().request(
      new Request(`http://localhost/tts/messages/${ID.message}/audio`),
    );

    expect(res.status).not.toBe(403);
    expect((await res.json()).error_code).toBe('MESSAGE_AUDIO_MISSING');
  });
});
