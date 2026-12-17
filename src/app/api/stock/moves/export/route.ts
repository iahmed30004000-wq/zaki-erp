import { NextResponse } from 'next/server';
import { movesCsv } from '@/core/analytics/export';
import { withAuth } from '@/core/auth/guard';
import { db } from '@/core/db';
import { isDay } from '@/core/rates/rates';
import { MOVE_EXPORT_MAX, listMoves } from '@/core/stock/moves';

/**
 * GET /api/stock/moves/export?type=&warehouse=&item=&from=&to= → the stock moves of the same filters as the screen, newest first, as a CSV file (at most MOVE_EXPORT_MAX rows).
 * Same permission as the screen; the value column exists only for a person who holds the cost key, exactly like the screen.
 */
export const GET = withAuth('items.view', async (req, { user }) => {
  const q = new URL(req.url).searchParams;
  const day = (k: string) => (isDay(q.get(k) ?? '') ? (q.get(k) as string) : undefined);
  const withCost = user.permissions.has('costs.view');
  const { rows, more } = await listMoves(db, { type: q.get('type') || undefined, warehouseId: q.get('warehouse') || undefined, itemId: q.get('item') || undefined, from: day('from'), to: day('to'), withCost, take: MOVE_EXPORT_MAX });
  const csv = movesCsv(rows, withCost);
  return new NextResponse(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="moves.csv"`, 'cache-control': 'no-store', ...(more ? { 'x-truncated': '1' } : {}) } });
});
