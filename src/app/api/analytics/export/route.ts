import { NextResponse } from 'next/server';
import { withAuth } from '@/core/auth/guard';
import { db } from '@/core/db';
import { analyticsCsv, isExportTab } from '@/core/analytics/export';
import { parseLevel, resolveScope } from '@/core/analytics/scope';
import { periodOf } from '@/core/profit/periods';
import { todayOf } from '@/core/rates/rates';

/** GET /api/analytics/export?tab=products&p=month&level=country&id=… → the tab's rows as a CSV file (same permission as the tab). */
export const GET = withAuth('analytics.view', async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const tab = q.get('tab') ?? '';
  if (!isExportTab(tab)) return NextResponse.json({ error: 'تبويب غير معروف' }, { status: 400 });
  const today = await todayOf(db);
  const { key, period } = periodOf(q.get('p') ?? undefined, today);
  const scope = await resolveScope(db, parseLevel(q.get('level') ?? undefined, q.get('id') ?? undefined));
  const { filename, csv } = await analyticsCsv(db, tab, period, scope, today);
  return new NextResponse(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${filename}-${key}.csv"`, 'cache-control': 'no-store' } });
});
