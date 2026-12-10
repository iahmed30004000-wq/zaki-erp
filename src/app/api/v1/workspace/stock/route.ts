import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { workspaceStock } from '@/core/doors/workspace-view';
import { getSetting } from '@/core/settings/settings';

/** `erp-workspace.v1`: the stock with its batches. Prices appear only for a key made by a holder of the cost key. */
export const GET = withDoor(db, 'workspace.read', async (req, access) => {
  const q = new URL(req.url).searchParams;
  const max = await getSetting(db, 'doors.pageSize');
  const asked = Number.parseInt(q.get('limit') ?? '', 10);
  const r = await workspaceStock(db, { costs: access.costs, cursor: q.get('cursor') ?? undefined, limit: Number.isFinite(asked) && asked > 0 ? Math.min(asked, max) : max });
  return Response.json({ system: 'erp', version: '1', generated_at: new Date().toISOString(), data: { items: r.items, next_cursor: r.next } });
});
