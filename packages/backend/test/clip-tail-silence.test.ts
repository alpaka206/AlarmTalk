// 새로 굽는 알람 클립 끝의 무음(2026-11-30 오너 "끝에 목소리 안 잘리게 그 여유 공간도 두고").
// ⚠ 이미 게시된 소리(옛 날씨·약·운세·옛 응원)의 키·지문은 그대로여야 한다 — 바뀌면 옛 앱이 문 클립까지 다시 올라간다.
import { describe, expect, it } from 'vitest';

import { computeTtsCacheKey } from '../src/lib/audio-cache';
import { renderFingerprint, serverRenderSettings, stockPublishRenderSettings } from '../src/lib/render-fingerprint';
import { clipTailSilenceMs, STOCK_CLIP_PRESETS } from '../src/lib/stock-clips';
import { CLIP_TAIL_SILENCE_MS, TTS_LOUDNESS_BOOST_DB } from '../src/lib/tts-model';
import { needsVoiceBake, SYNTHESIS_PCM_SAMPLE_RATE, withTailSilence } from '../src/lib/voice-pitch';

describe('클립 끝 무음', () => {
  it('새 묶음·인사말·클론에만 붙이고, 이미 게시된 옛 카테고리에는 붙이지 않는다', () => {
    for (const category of ['cheer_v2', 'wake', 'fortune_v2', 'weather_v2', 'medication_v2', 'greeting']) {
      expect(clipTailSilenceMs(category, { clone: false }), category).toBe(CLIP_TAIL_SILENCE_MS);
    }
    for (const category of ['weather', 'medication', 'fortune', 'cheer', 'love']) {
      expect(clipTailSilenceMs(category, { clone: false }), category).toBe(0);
    }
    // 클론은 사전렌더·보충 전부 — 이미 구운 클립은 다시 굽지 않으므로 새로 굽는 것만이다.
    expect(clipTailSilenceMs('weather', { clone: true })).toBe(CLIP_TAIL_SILENCE_MS);
    // 굽기 목록의 모든 카테고리가 둘 중 하나로 정해진다(모르는 카테고리를 조용히 늘리지 않는다).
    for (const preset of STOCK_CLIP_PRESETS) {
      expect([0, CLIP_TAIL_SILENCE_MS]).toContain(clipTailSilenceMs(preset.category, { clone: false }));
    }
  });

  it('무음은 표본 수로 정확히 붙고, 0 이면 그대로다', () => {
    const voice = new Float32Array([0.1, -0.2, 0.3]);
    const padded = withTailSilence(voice, 500, SYNTHESIS_PCM_SAMPLE_RATE);
    expect(padded.length).toBe(3 + Math.round(0.5 * SYNTHESIS_PCM_SAMPLE_RATE));
    expect(Array.from(padded.slice(0, 3))).toEqual(Array.from(voice));
    expect(padded.slice(3).every((sample) => sample === 0)).toBe(true);
    expect(withTailSilence(voice, 0, SYNTHESIS_PCM_SAMPLE_RATE)).toBe(voice);
    // 무음만 붙여도 굽는다(PCM 으로 받는다).
    expect(needsVoiceBake({ pitchSemitones: 0, loudnessBoostDb: 0, tailSilenceMs: 500 })).toBe(true);
    expect(needsVoiceBake({ pitchSemitones: 0, loudnessBoostDb: 0 })).toBe(false);
  });

  it('붙이지 않은 소리의 키·지문은 예전 그대로고, 붙인 소리만 갈린다', async () => {
    const base = {
      provider: 'elevenlabs',
      providerVoiceId: 'pv',
      voiceProfileId: 'vp',
      modelId: 'eleven_v4_turbo',
      language: 'ko',
      text: '오늘은 날씨가 맑을 거래요!',
      outputFormat: 'mp3',
      scope: 'stock',
      loudnessBoostDb: TTS_LOUDNESS_BOOST_DB,
    };
    const plain = await computeTtsCacheKey(base);
    expect(await computeTtsCacheKey({ ...base, tailSilenceMs: 0 })).toBe(plain);
    expect(await computeTtsCacheKey({ ...base, tailSilenceMs: undefined })).toBe(plain);
    expect(await computeTtsCacheKey({ ...base, tailSilenceMs: CLIP_TAIL_SILENCE_MS })).not.toBe(plain);

    const settings = { provider: 'elevenlabs', providerVoiceId: 'pv', language: 'ko' };
    const publishPlain = await renderFingerprint(stockPublishRenderSettings(settings));
    expect(await renderFingerprint(stockPublishRenderSettings({ ...settings, tailSilenceMs: 0 }))).toBe(publishPlain);
    expect(await renderFingerprint(stockPublishRenderSettings({ ...settings, tailSilenceMs: 500 }))).not.toBe(publishPlain);
    expect(stockPublishRenderSettings({ ...settings, tailSilenceMs: 500 }).pipeline).toBe('preview_mp3>boost>tail');

    const serverPlain = await renderFingerprint(serverRenderSettings({ ...settings, loudnessBoostDb: TTS_LOUDNESS_BOOST_DB }));
    expect(
      await renderFingerprint(serverRenderSettings({ ...settings, loudnessBoostDb: TTS_LOUDNESS_BOOST_DB, tailSilenceMs: 0 })),
    ).toBe(serverPlain);
    expect(
      await renderFingerprint(serverRenderSettings({ ...settings, loudnessBoostDb: TTS_LOUDNESS_BOOST_DB, tailSilenceMs: 500 })),
    ).not.toBe(serverPlain);
  });
});
