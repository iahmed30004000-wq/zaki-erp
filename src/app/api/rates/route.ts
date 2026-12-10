import { z } from 'zod';
import { withAuth } from '@/core/auth/guard';
import { db } from '@/core/db';
import { RateInputError, baseCurrency, isDay, rateRows, setManualRate, todayOf } from '@/core/rates/rates';

/** Today's rate of every known currency (or of `?day=YYYY-MM-DD`). Money is always a STRING — never a JSON number. */
export const GET = withAuth('rates.view', async (req) => {
  const asked = new URL(req.url).searchParams.get('day');
  if (asked && !isDay(asked)) return Response.json({ error: 'التاريخ غير صحيح' }, { status: 400 });
  const day = asked ?? (await todayOf(db));
  const rows = await rateRows(db, day);
  return Response.json({
    base: await baseCurrency(db),
    day,
    rates: rows.map((r) => ({ code: r.code, rate: r.today?.rate ?? null, kind: r.today?.kind ?? null, earlier: r.earlier })),
  });
});

const Body = z.object({ code: z.string().min(3).max(5), day: z.string(), rate: z.string() });

/** The owner types a rate for a day. `rate` must be text: a number may already have lost digits on its way here. */
export const PUT = withAuth('rates.manage', async (req, { user }) => {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'الطلب غير صحيح: السعر لازم يجي نص' }, { status: 400 });
  try {
    await setManualRate(db, { ...parsed.data, userId: user.id });
  } catch (e) {
    if (e instanceof RateInputError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
  return Response.json({ ok: true });
});
