import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { storeSummary } from '@/core/doors/store-summary';

/** `erp-oms.v1`: the store's net for a month with its formula text. */
export const GET = withDoor(db, 'oms.read', async (req) => {
  const q = new URL(req.url).searchParams;
  const storeId = q.get('store_id')?.trim();
  const month = q.get('month')?.trim() ?? '';
  if (!storeId) return Response.json({ code: 'store_id.required' }, { status: 400 });
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Response.json({ code: 'month.bad' }, { status: 400 });
  return Response.json({ system: 'erp', version: '1', generated_at: new Date().toISOString(), data: await storeSummary(db, storeId, month) });
});
