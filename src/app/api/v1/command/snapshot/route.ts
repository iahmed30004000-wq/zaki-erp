import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { commandSnapshot } from '@/core/doors/command-snapshot';
import { periodOf } from '@/core/profit/periods';
import { isDay, todayOf } from '@/core/rates/rates';

/** `erp-command.v1`: the snapshot of the numbers. `?from=&to=` (days) bound the profit; without them it is the month so far. */
export const GET = withDoor(db, 'command.read', async (req, access) => {
  if (!access.costs) return Response.json({ code: 'costs.required' }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const from = q.get('from') ?? undefined;
  const to = q.get('to') ?? undefined;
  if ((from && !isDay(from)) || (to && !isDay(to)) || (from && to && from > to)) return Response.json({ code: 'range.bad' }, { status: 400 });
  const today = await todayOf(db);
  const range = from && to ? { from, to } : periodOf('month', today).period;
  return Response.json(await commandSnapshot(db, range));
});
