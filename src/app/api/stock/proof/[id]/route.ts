import { withAuth } from '@/core/auth/guard';
import { db } from '@/core/db';
import { readProof } from '@/core/stock/proof';

type Ctx = { params: Promise<{ id: string }> };

/** The photo of a receipt, served only to a person who may see stock, with the type the database saved (never one the browser guesses). */
export const GET = withAuth<Ctx>('items.view', async (_req, { params }) => {
  const f = await readProof(db, (await params).id);
  if (!f) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(f.data), {
    headers: { 'content-type': f.mime, 'content-length': String(f.size), 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' },
  });
});
