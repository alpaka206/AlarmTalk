// 손으로 복사돼 있던 base64 인코더(오디오 응답·콘솔 nonce)와 구글 서비스 계정의 PEM 해석을 공용 함수로 옮겼다
// (`base64Encode` — lib/jose.ts, `pemToPkcs8` — lib/pem.ts). 출력과 동작이 예전과 같아야 한다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64Encode, base64UrlEncode } from '../src/lib/jose';
import { newNonce } from '../src/lib/admin/ui';
import { getGoogleAccessToken } from '../src/lib/google-oauth';

afterEach(() => vi.unstubAllGlobals());

describe('base64Encode', () => {
  it('표준 base64(패딩 포함) — 오디오 응답의 audio_base64 와 같은 글자', () => {
    const bytes = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0x00, 0x3e, 0x3f]);
    expect(base64Encode(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    expect(base64Encode(new Uint8Array([0xfb]))).toBe('+w==');
    expect(base64Encode('한글')).toBe(Buffer.from('한글', 'utf-8').toString('base64'));
  });

  it('base64url 은 거기서 +/ 를 바꾸고 패딩을 뗀다', () => {
    const bytes = new Uint8Array([0xfb, 0xff, 0xbf]);
    expect(base64UrlEncode(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    expect(base64UrlEncode(new Uint8Array([0xfb]))).toBe('-w');
  });

  it('콘솔 nonce 는 16바이트의 표준 base64 다', () => {
    const nonce = newNonce();
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(Buffer.from(nonce, 'base64')).toHaveLength(16);
  });
});

describe('구글 서비스 계정 키 — pemToPkcs8 로 읽는다', () => {
  it('PEM 개인키로 RS256 assertion 을 서명해 토큰을 받는다', async () => {
    const keys = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(
      (await crypto.subtle.exportKey('pkcs8', keys.privateKey)) as ArrayBuffer,
    );
    const body = Buffer.from(pkcs8)
      .toString('base64')
      .match(/.{1,64}/g)!
      .join('\n');
    const pem = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
    let assertion = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        assertion = new URLSearchParams(String(init.body)).get('assertion') ?? '';
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), {
          status: 200,
        });
      }),
    );

    const token = await getGoogleAccessToken(
      { client_email: 'svc-pem@test', private_key: pem },
      'scope-pem-test',
    );

    expect(token).toBe('tok');
    const [header, payload, signature] = assertion.split('.');
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      keys.publicKey,
      Buffer.from(signature!, 'base64url'),
      new TextEncoder().encode(`${header}.${payload}`),
    );
    expect(verified).toBe(true);
  });
});
