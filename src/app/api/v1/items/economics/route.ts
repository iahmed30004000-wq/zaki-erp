import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { itemsEconomics } from '@/core/doors/items-economics';
import { getSetting } from '@/core/settings/settings';

/** `erp-mediabuyer.v1`: the economics of each product, a page at a time (`?cursor=<code>&limit=`). */
export const GET = withDoor(db, 'mediabuyer.read', async (req, access) => {
  if (!access.costs) return Response.json({ code: 'costs.required' }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const max = await getSetting(db, 'doors.pageSize');
  const asked = Number.parseInt(q.get('limit') ?? '', 10);
  const r = await itemsEconomics(db, { cursor: q.get('cursor') ?? undefined, limit: Number.isFinite(asked) && asked > 0 ? Math.min(asked, max) : max });
  return Response.json({ system: 'erp', version: '1', generated_at: new Date().toISOString(), data: { items: r.items, next_cursor: r.next } });
});
