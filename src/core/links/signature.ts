/**
 * The ecosystem's delivery signature, ported from the order system (`src/lib/leads/pages-signature.ts` and `apps/events.ts`,
 * iahmed30004000-wq/zaki-ai-OSM @ 7cc5527) and made secret-agnostic: the signing secret is typed in «الربط» and stored sealed, never read from the environment.
 *
 * `X-Zaki-Timestamp` (milliseconds) and `X-Zaki-Signature = sha256=<HMAC-SHA256(secret, "<timestamp>.<raw body>")>`.
 * FAIL CLOSED: with no secret every delivery is refused. A timestamp more than five minutes from our clock is stale (a recorded delivery cannot be
 * played back later), and the comparison is constant-time after a length check. A replay inside the window is absorbed by the inbox's unique key.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_WINDOW_MS = 5 * 60_000;

export const HEADER_EVENT = 'x-zaki-event';
export const HEADER_DELIVERY = 'x-zaki-delivery';
export const HEADER_TIMESTAMP = 'x-zaki-timestamp';
export const HEADER_SIGNATURE = 'x-zaki-signature';

/** The signature a sender must have put on this timestamp and this raw body. */
export function sign(secret: string, timestamp: string, rawBody: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
}

export type SignatureVerdict = 'OK' | 'NOT_CONFIGURED' | 'MISSING' | 'STALE' | 'BAD';

export function verifySignature(input: {
  secret: string | null;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  now?: number;
}): SignatureVerdict {
  if (!input.secret) return 'NOT_CONFIGURED';
  if (!input.timestamp || !input.signature) return 'MISSING';
  if (!/^\d{10,16}$/.test(input.timestamp)) return 'BAD';
  // The task system's own rule: seconds (up to 11 digits) or milliseconds. The signature covers the text exactly as sent.
  const raw = Number.parseInt(input.timestamp, 10);
  const at = input.timestamp.length <= 11 ? raw * 1000 : raw;
  if (Math.abs((input.now ?? Date.now()) - at) > SIGNATURE_WINDOW_MS) return 'STALE';
  const want = Buffer.from(sign(input.secret, input.timestamp, input.rawBody));
  const got = Buffer.from(input.signature);
  if (want.length !== got.length) return 'BAD';
  return timingSafeEqual(want, got) ? 'OK' : 'BAD';
}
