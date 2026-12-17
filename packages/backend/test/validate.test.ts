import { describe, it, expect } from 'vitest';
import { UUID_RE, isValidUUID, clampPage, parsePageParams } from '../src/lib/validate';

describe('UUID_RE', () => {
  it('matches valid UUIDs', () => {
    expect(UUID_RE.test('12345678-1234-1234-1234-123456789012')).toBe(true);
    expect(UUID_RE.test('ABCDEF12-3456-7890-ABCD-EF1234567890')).toBe(true);
  });
  it('rejects invalid formats', () => {
    expect(UUID_RE.test('not-a-uuid')).toBe(false);
    expect(UUID_RE.test('')).toBe(false);
    expect(UUID_RE.test('12345678123412341234123456789012')).toBe(false);
  });
});

describe('isValidUUID', () => {
  it('returns true for valid', () => {
    expect(isValidUUID('a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true);
  });
  it('returns false for invalid', () => {
    expect(isValidUUID('jobs')).toBe(false);
    expect(isValidUUID('123')).toBe(false);
  });
});

describe('parsePageParams', () => {
  it('없거나 숫자가 아니거나 0 이면 50·0', () => {
    expect(parsePageParams(undefined, undefined)).toEqual({ limit: 50, offset: 0 });
    expect(parsePageParams('abc', 'x')).toEqual({ limit: 50, offset: 0 });
    expect(parsePageParams('0', '0')).toEqual({ limit: 50, offset: 0 });
  });
  it('limit 은 1~100, offset 은 0 이상으로 자른다', () => {
    expect(parsePageParams('500', '-3')).toEqual({ limit: 100, offset: 0 });
    expect(parsePageParams('-5', '20')).toEqual({ limit: 1, offset: 20 });
    expect(parsePageParams('7.9', '3.2')).toEqual({ limit: 7, offset: 3 });
  });
});

describe('clampPage', () => {
  it('기본 limit 을 받는다 — 다시 구울 목록은 0 이면 1', () => {
    expect(clampPage(0, 0, 1)).toEqual({ limit: 1, offset: 0 });
    expect(clampPage(Number.NaN, Number.NaN, 1)).toEqual({ limit: 1, offset: 0 });
    expect(clampPage(250, 10, 1)).toEqual({ limit: 100, offset: 10 });
  });
});
