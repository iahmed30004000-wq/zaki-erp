import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { workspaceAssemblyOrders } from '@/core/doors/workspace-view';
import { getSetting } from '@/core/settings/settings';

/** `erp-workspace.v1`: the assembly orders (`?state=OPEN|DONE|CANCELLED`), each with a link that opens it. */
export const GET = withDoor(db, 'workspace.read', async (req, access) => {
  const q = new URL(req.url).searchParams;
  const state = q.get('state') ?? undefined;
  if (state && !['OPEN', 'DONE', 'CANCELLED'].includes(state)) return Response.json({ code: 'state.bad' }, { status: 400 });
  const max = await getSetting(db, 'doors.pageSize');
  const asked = Number.parseInt(q.get('limit') ?? '', 10);
  const r = await workspaceAssemblyOrders(db, { costs: access.costs, state, cursor: q.get('cursor') ?? undefined, limit: Number.isFinite(asked) && asked > 0 ? Math.min(asked, max) : max });
  return Response.json({ system: 'erp', version: '1', generated_at: new Date().toISOString(), data: { items: r.items, next_cursor: r.next } });
});
