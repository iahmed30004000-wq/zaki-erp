import { describe, expect, it } from 'vitest';
import { hintOf, seal, unseal } from '@/core/crypto/seal';
import { redact, REDACTED } from '@/core/audit/redact';
import { isTest, read, walk } from '../helpers/files';

const KEY = 'ab'.repeat(32);
const OTHER = 'cd'.repeat(32);

describe('a secret never leaves', () => {
  it('sealing round-trips, never shows the plain text, and uses a fresh nonce each time', () => {
    const plain = 'sk_live_example_value_1234';
    const a = seal(plain, KEY);
    const b = seal(plain, KEY);
    expect(a).not.toContain(plain);
    expect(a).not.toEqual(b);
    expect(unseal(a, KEY)).toBe(plain);
  });

  it('a wrong key or a tampered value is refused, not decrypted to garbage', () => {
    const s = seal('value', KEY);
    expect(() => unseal(s, OTHER)).toThrow();
    const [v, iv, tag, data] = s.split('.');
    const flipped = Buffer.from(data, 'base64url');
    flipped[0] ^= 1;
    expect(() => unseal([v, iv, tag, flipped.toString('base64url')].join('.'), KEY)).toThrow();
    expect(() => unseal('not-sealed', KEY)).toThrow();
  });

  it('only the last four characters are ever shown', () => {
    expect(hintOf('abcdef123456')).toBe('3456');
    expect(hintOf('abc')).toBe('••••');
  });

  it('the audit redaction replaces anything credential-shaped, at any depth', () => {
    const out = redact({ ok: 1, password: 'x', nested: { apiKey: 'k', token: 't', list: [{ sealed: 's' }], fine: 'yes' }, totpSealed: 'z' }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/"(x|k|t|s|z)"/);
    expect(out.password).toBe(REDACTED);
    expect((out.nested as Record<string, unknown>).fine).toBe('yes');
  });

  it('no screen or component reads a sealed value, a password hash or a TOTP secret — they live in src/core only', () => {
    const files = [...walk('src/app'), ...walk('src/components')].filter((f) => /\.tsx?$/.test(f) && !isTest(f));
    const bad = files.filter((f) => /\b(sealed|passwordHash|totpSealed|tokenHash)\b/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('the settings and secrets API has no function that returns a secret to a caller outside the server', () => {
    const src = read('src/core/settings/settings.ts');
    expect(src).toMatch(/select:\s*\{\s*key:\s*true,\s*hint:\s*true\s*\}/); // the list reads key and hint only
    expect(src).toMatch(/Server-side use only/);
  });
});
