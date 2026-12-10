import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, newTotpSecret, otpauthUri, totpAt, verifyTotp } from '@/core/auth/totp';

// RFC 6238 appendix B: the SHA-1 secret is the ASCII string "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vectors (last six digits of the 8-digit codes)', () => {
    expect(totpAt(RFC_SECRET, 59_000)).toBe('287082');
    expect(totpAt(RFC_SECRET, 1_111_111_109_000)).toBe('081804');
    expect(totpAt(RFC_SECRET, 1_234_567_890_000)).toBe('005924');
    expect(totpAt(RFC_SECRET, 20_000_000_000_000)).toBe('353130');
  });
  it('base32 round-trips', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]+$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
    expect(() => base32Decode('not*base32')).toThrow();
  });
  it('accepts one step of drift either side, and nothing further, and only six digits', () => {
    const t = 1_700_000_000_000;
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t), t)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t - 30_000), t)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t + 30_000), t)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t - 90_000), t)).toBe(false);
    expect(verifyTotp(RFC_SECRET, '12345', t)).toBe(false);
    expect(verifyTotp(RFC_SECRET, 'abcdef', t)).toBe(false);
    expect(verifyTotp(RFC_SECRET, ` ${totpAt(RFC_SECRET, t).slice(0, 3)} ${totpAt(RFC_SECRET, t).slice(3)} `, t)).toBe(true);
  });
  it('builds the link an authenticator app reads', () => {
    expect(otpauthUri('ABC', 'a@b.c', 'ERP')).toBe('otpauth://totp/ERP:a%40b.c?secret=ABC&issuer=ERP');
  });
});
