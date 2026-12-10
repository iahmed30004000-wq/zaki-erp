import { db } from '@/core/db';
import { WORKSPACE } from '@/core/links/contract';
import { HEADER_SIGNATURE, HEADER_TIMESTAMP, verifySignature } from '@/core/links/signature';
import { signingKey } from '@/core/links/state';
import { ApprovalError, openDraft, readApproval } from '@/core/links/workspace/approved-request';
import { getSetting, readSecret } from '@/core/settings/settings';

/**
 * The task system's signed delivery of an approved money request (`approval.approved`, contract `workspace-erp.v1`). The signature is checked first, on the raw text, with the
 * secret typed in «الربط»; the timestamp may be seconds or milliseconds. A good delivery opens ONE draft «مصروف بانتظار التسجيل» — a repeat answers the same and opens nothing —
 * and moves no wallet. Off (404) until the owner switches approved requests on.
 */
export async function POST(req: Request): Promise<Response> {
  const raw = await req.text();
  const secret = await readSecret(db, signingKey(WORKSPACE));
  const verdict = verifySignature({ secret, timestamp: req.headers.get(HEADER_TIMESTAMP), signature: req.headers.get(HEADER_SIGNATURE), rawBody: raw });
  if (verdict !== 'OK') return Response.json({ code: 'signature.refused' }, { status: 401 });
  if (!(await getSetting(db, 'workspace.approvalsOn'))) return Response.json({ code: 'door.not_found' }, { status: 404 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ code: 'body.bad' }, { status: 400 });
  }
  if ((body as { event?: unknown } | null)?.event !== 'approval.approved') return Response.json({ ok: true, ignored: true });
  try {
    const r = await openDraft(db, readApproval(body));
    return Response.json({ ok: true, draft: r.id, created: r.created }, { status: r.created ? 201 : 200 });
  } catch (e) {
    if (e instanceof ApprovalError) return Response.json({ code: e.code }, { status: 422 });
    throw e;
  }
}
