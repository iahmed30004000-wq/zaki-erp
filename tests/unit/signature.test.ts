import { describe, expect, it } from 'vitest';
import { SIGNATURE_WINDOW_MS, sign, verifySignature } from '@/core/links/signature';

const SECRET = 'test-signing-secret';
const NOW = 1_800_000_000_000;
const body = '{"event":"erp.events_available","data":{"latest_seq":5}}';
const ts = String(NOW);

describe('the delivery signature', () => {
  it('a delivery signed with the secret is accepted', () => {
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: sign(SECRET, ts, body), rawBody: body, now: NOW })).toBe('OK');
  });
  it('the shape is sha256= and HMAC over "<ts>.<raw body>"', () => {
    expect(sign(SECRET, ts, body)).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(sign(SECRET, ts, body)).not.toBe(sign(SECRET, ts, body + ' '));
  });
  it('a wrong secret, a changed body and a changed timestamp are all refused', () => {
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: sign('test-other', ts, body), rawBody: body, now: NOW })).toBe('BAD');
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: sign(SECRET, ts, body), rawBody: body + 'x', now: NOW })).toBe('BAD');
    const later = String(NOW + 1000);
    expect(verifySignature({ secret: SECRET, timestamp: later, signature: sign(SECRET, ts, body), rawBody: body, now: NOW })).toBe('BAD');
  });
  it('fails closed: no secret, no headers, a junk timestamp', () => {
    expect(verifySignature({ secret: null, timestamp: ts, signature: sign(SECRET, ts, body), rawBody: body, now: NOW })).toBe('NOT_CONFIGURED');
    expect(verifySignature({ secret: SECRET, timestamp: null, signature: null, rawBody: body, now: NOW })).toBe('MISSING');
    expect(verifySignature({ secret: SECRET, timestamp: 'abc', signature: 'sha256=00', rawBody: body, now: NOW })).toBe('BAD');
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: 'sha256=short', rawBody: body, now: NOW })).toBe('BAD');
  });
  it('a recorded delivery cannot be played back after five minutes', () => {
    const sig = sign(SECRET, ts, body);
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: sig, rawBody: body, now: NOW + SIGNATURE_WINDOW_MS })).toBe('OK');
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: sig, rawBody: body, now: NOW + SIGNATURE_WINDOW_MS + 1 })).toBe('STALE');
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature: sig, rawBody: body, now: NOW - SIGNATURE_WINDOW_MS - 1 })).toBe('STALE');
  });
});
