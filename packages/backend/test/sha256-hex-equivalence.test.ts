// 손으로 만든 SHA-256 hex 를 `sha256Hex`(lib/jose.ts)로 바꿨다 — 저장된 값이 걸린 두 곳의 출력이 한 글자도 달라지면 안 된다.
//  - `prehashPassword`: 저장된 비밀번호 해시가 bcrypt(이 값)이다. 달라지면 모든 이메일 계정이 로그인하지 못한다.
//  - `pseudonymizeUserId`: 보존 결제 기록의 가명이다. 달라지면 같은 사람의 기록이 서로 이어지지 않는다.
// 기대값은 바꾸기 전 구현(crypto.subtle.digest → 바이트마다 hex 2자리)과 독립 구현(파이썬 hashlib)으로 구했다.
import { describe, expect, it } from 'vitest';
import { applyPepper, hashPassword, prehashPassword, verifyPassword } from '../src/lib/password';
import { pseudonymizeUserId } from '../src/lib/account-deletion';

async function legacyHex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('SHA-256 hex 를 공용 함수로 옮겨도 출력이 같다', () => {
  it('비밀번호 사전 해시 — 알려진 값과 예전 구현 그대로', async () => {
    const password = '비밀번호-한글-🔑';
    const pepper = 'pep';
    const expected = '076ab9b27b23b67792200a1773c039d915270e1f563ffcab1b46a7b9ef9ae0d7';
    expect(await prehashPassword(password, pepper)).toBe(expected);
    expect(await legacyHex(applyPepper(password, pepper))).toBe(expected);
  });

  it('바꾸기 전 스킴으로 만든 해시를 그대로 검증한다', async () => {
    const hash = await hashPassword('correct-horse', 'pep');
    expect(await verifyPassword('correct-horse', hash, 'pep')).toBe(true);
  });

  it('결제 기록 가명 — 알려진 값과 예전 구현 그대로(빈 salt 포함)', async () => {
    expect(await pseudonymizeUserId('user-123', 'salt')).toBe(
      '7624614ed6769eb7a4a5bff100ad4ab137139219b922861e344a7c72fa380f82',
    );
    expect(await pseudonymizeUserId('user-123', '')).toBe(
      '1bac0fff0131538e8a1c46578f0100bc09ef000056078420162d18e2b1fe0934',
    );
    expect(await pseudonymizeUserId('user-123', 'salt')).toBe(await legacyHex('user-123:salt'));
  });
});
