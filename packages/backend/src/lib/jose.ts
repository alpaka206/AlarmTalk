/**
 * **base64·base64url·ES256 JWT·SHA-256 hex** — 워커 런타임(WebCrypto)용 공용 조각.
 *
 * 같은 함수가 파일마다 손으로 복사돼 있었다(base64url 인코더 일곱 벌, 디코더 네 벌, ES256 서명 본문 네 벌, SHA-256 hex
 * 여섯 벌). 새 경로는 여기서 가져다 쓴다.
 *
 * ⚠ 애플이 보낸 JWS 를 **검증**하는 `apple-jws.ts` 의 디코더는 일부러 따로 둔다 — 잘못된 입력을 거절하는 규칙이 더 엄격하다.
 */
import { pemToPkcs8 } from './pem';

const encoder = new TextEncoder();

/** 바이트(또는 UTF-8 문자열) → 표준 base64(패딩 있음). */
export function base64Encode(data: ArrayBuffer | Uint8Array | string): string {
  const u8 = typeof data === 'string' ? encoder.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]!);
  return btoa(bin);
}

/** 바이트(또는 UTF-8 문자열) → base64url(패딩 없음). */
export function base64UrlEncode(data: ArrayBuffer | Uint8Array | string): string {
  return base64Encode(data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** base64url(또는 표준 base64, 패딩 유무 무관) → 바이트. 잘못된 글자면 `atob` 이 던진다. */
export function base64UrlDecode(s: string): Uint8Array {
  const normalized = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * ES256(ECDSA P-256 + SHA-256) JWT 서명. 머리·본문은 그대로 JSON 으로 싣는다 — 애플 세 경로(APNs·App Store Server API·
 * Sign in with Apple)와 App Store Connect 가 같은 본문을 쓴다. 키는 PEM(.p8 — 한 줄 `\n` 이스케이프도 받는다, `pemToPkcs8`).
 */
export async function signEs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string,
): Promise<string> {
  const data = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(privateKeyPem) as BufferSource,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(data));
  return `${data}.${base64UrlEncode(sig)}`;
}

/** SHA-256 → 소문자 hex 64자. 문자열은 UTF-8 로 해시한다. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}
