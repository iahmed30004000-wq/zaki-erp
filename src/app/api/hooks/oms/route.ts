import { after } from 'next/server';
import { db } from '@/core/db';
import { OMS, POKE_EVENT } from '@/core/links/contract';
import { raiseLatest } from '@/core/links/inbox';
import { HEADER_SIGNATURE, HEADER_TIMESTAMP, verifySignature } from '@/core/links/signature';
import { signingKey } from '@/core/links/state';
import { readSecret } from '@/core/settings/settings';
import { runLinkPass } from '@/jobs/pass';

/**
 * The order system's signed delivery (`erp.events_available`): «في أحداث جديدة». The body is the raw text the signature covers.
 * Without the signing secret typed in «الربط», or with a signature that does not match, nothing happens and the answer says only «no».
 */
export async function POST(req: Request): Promise<Response> {
  const raw = await req.text();
  const secret = await readSecret(db, signingKey(OMS));
  const verdict = verifySignature({ secret, timestamp: req.headers.get(HEADER_TIMESTAMP), signature: req.headers.get(HEADER_SIGNATURE), rawBody: raw });
  if (verdict !== 'OK') return Response.json({ code: 'signature.refused' }, { status: 401 });

  let body: { event?: unknown; data?: { latest_seq?: unknown } } | null = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ code: 'body.bad' }, { status: 400 });
  }
  if (body?.event !== POKE_EVENT) return Response.json({ ok: true, ignored: true });
  const latest = body.data?.latest_seq;
  if (typeof latest === 'number' && Number.isSafeInteger(latest) && latest >= 0) await raiseLatest(db, OMS, latest);
  after(() => runLinkPass(db).catch(() => undefined));
  return Response.json({ ok: true }, { status: 202 });
}
