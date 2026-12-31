// 설치 식별자 계정의 요청 바디(2026-12-30, 1.5 — `docs/spec/session-and-auth.md` 「로그인 없음」). 두 앱이 이 모양으로 보낸다.
import { describe, expect, it } from 'vitest';
import {
  AllowAccountMoveSchema,
  InstallAdoptRequestSchema,
  InstallSessionRequestSchema,
  InstallSessionResponseSchema,
  isKnownErrorCode,
} from '../src/index.js';

describe('InstallSessionRequestSchema', () => {
  it('UUID 와 android·ios 를 받는다 — 대문자 UUID(iOS uuidString)도 받는다', () => {
    for (const installId of ['6f1c2b8a-3d4e-4f50-8a61-7b2c3d4e5f60', '6F1C2B8A-3D4E-4F50-8A61-7B2C3D4E5F60']) {
      for (const platform of ['android', 'ios']) {
        expect(InstallSessionRequestSchema.safeParse({ install_id: installId, platform }).success).toBe(true);
      }
    }
  });

  it('UUID 가 아니거나 플랫폼이 틀리면 거절한다', () => {
    for (const body of [
      { install_id: 'not-a-uuid', platform: 'android' },
      { install_id: '', platform: 'android' },
      { install_id: '6f1c2b8a-3d4e-4f50-8a61-7b2c3d4e5f60', platform: 'web' },
      { install_id: '6f1c2b8a-3d4e-4f50-8a61-7b2c3d4e5f60' },
      { platform: 'ios' },
    ]) {
      expect(InstallSessionRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('adopt 바디는 같은 모양이다', () => {
    expect(InstallAdoptRequestSchema).toBe(InstallSessionRequestSchema);
  });

  it('응답의 user.email 은 null 을 받는다(익명 계정)', () => {
    expect(
      InstallSessionResponseSchema.safeParse({
        token: 't',
        user: { id: 'u', email: null, plan: 'free', dynamic_prompt_settings: {} },
        created: true,
      }).success,
    ).toBe(true);
  });

  it('allow_account_move 는 없거나 불리언이다', () => {
    expect(AllowAccountMoveSchema.safeParse(undefined).success).toBe(true);
    expect(AllowAccountMoveSchema.safeParse(true).success).toBe(true);
    expect(AllowAccountMoveSchema.safeParse('true').success).toBe(false);
  });

  it('새 에러 코드가 목록에 있다', () => {
    for (const code of ['INSTALL_ID_INVALID', 'INSTALL_ALREADY_LINKED', 'AUTH_INSTALL_FAILED']) {
      expect(isKnownErrorCode(code), code).toBe(true);
    }
  });
});
