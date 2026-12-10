import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { storeMovements } from '@/core/doors/store-movements';

/** `erp-oms.v1`: the store's own movements on its linked wallets. Money is always a string. */
export const GET = withDoor(db, 'oms.read', async (req) => {
  const q = new URL(req.url).searchParams;
  const storeId = q.get('store_id')?.trim();
  if (!storeId) return Response.json({ code: 'store_id.required' }, { status: 400 });
  const limit = Number.parseInt(q.get('limit') ?? '', 10);
  return Response.json(await storeMovements(db, { storeId, from: q.get('from'), to: q.get('to'), cursor: q.get('cursor'), ...(Number.isSafeInteger(limit) ? { limit } : {}) }));
});
