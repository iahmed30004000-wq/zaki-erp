import { withAuth } from '@/core/auth/guard';
import { db } from '@/core/db';
import { readProof } from '@/core/stock/proof';

type Ctx = { params: Promise<{ id: string }> };

/** The photo of an expense's receipt, by the EXPENSE's id (never a bare file id, so no other photo can be read through here), to a person who may see the wallets. */
export const GET = withAuth<Ctx>('wallets.view', async (_req, { params }) => {
  const e = await db.expense.findUnique({ where: { id: (await params).id }, select: { proofFileId: true } });
  const f = e?.proofFileId ? await readProof(db, e.proofFileId) : null;
  if (!f) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(f.data), {
    headers: { 'content-type': f.mime, 'content-length': String(f.size), 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' },
  });
});
