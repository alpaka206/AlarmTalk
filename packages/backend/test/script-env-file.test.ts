import { describe, expect, it } from 'vitest';
import { argValue, hasFlag, parseEnvText, prodTargetReason } from '../scripts/env-file';

describe('scripts/env-file — 인자·.dev.vars 파서', () => {
  it('두 형식의 인자를 읽는다', () => {
    expect(argValue('--env-file', ['--env-file', '.dev.vars.dev'])).toBe('.dev.vars.dev');
    expect(argValue('--env-file', ['--env-file=.dev.vars.dev'])).toBe('.dev.vars.dev');
    expect(argValue('--env-file', ['--yes'])).toBeUndefined();
    expect(hasFlag('--yes', ['--env-file', 'x', '--yes'])).toBe(true);
  });

  it('주석·빈 줄을 건너뛰고 따옴표 한 쌍을 벗긴다', () => {
    const vars = parseEnvText('# 주석\n\nA=1\nB = "two words" \nC=\'q\'\nNO_EQ\nD=x=y\r\n');
    expect(vars).toEqual({ A: '1', B: 'two words', C: 'q', D: 'x=y' });
  });
});

describe('prodTargetReason — 지우는 스크립트는 운영을 거절한다', () => {
  it('dev 파일·dev 값이면 통과', () => {
    expect(
      prodTargetReason({ envFile: '/x/.dev.vars.dev', env: { TURSO_DATABASE_URL: 'libsql://alarmtalk-dev.turso.io' } }),
    ).toBeNull();
  });

  it('파일 이름에 prod 가 있으면 거절', () => {
    expect(prodTargetReason({ envFile: '/x/.dev.vars.prod', env: {} })).not.toBeNull();
    expect(prodTargetReason({ envFile: '/x/.dev.vars.PRODUCTION', env: {} })).not.toBeNull();
  });

  it('ENVIRONMENT·운영 버킷·운영 DB 주소면 거절 — 값은 이유 문장에 싣지 않는다', () => {
    expect(prodTargetReason({ envFile: 'a', env: { ENVIRONMENT: 'production' } })).not.toBeNull();
    expect(prodTargetReason({ envFile: 'a', env: { R2_BUCKET: 'voice-alarm-voices-prod' } })).not.toBeNull();
    const reason = prodTargetReason({ envFile: 'a', env: { TURSO_DATABASE_URL: 'libsql://secret-prod-host.turso.io' } });
    expect(reason).not.toBeNull();
    expect(reason).not.toContain('secret-prod-host');
  });
});
