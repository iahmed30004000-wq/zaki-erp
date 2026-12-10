import { z } from 'zod';
import { db } from '@/core/db';
import { withAuth } from '@/core/auth/guard';

const Body = z.object({ screen: z.string().regex(/^[a-z0-9/_-]{1,60}$/), view: z.enum(['wheel', 'grid', 'list']) });

/** Remember the person's chosen view of a screen (their own row only). */
export const PUT = withAuth(null, async (req, { user }) => {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'طلب غير صحيح' }, { status: 400 });
  const surface = `VIEW:${parsed.data.screen}`;
  const layout = { view: parsed.data.view };
  await db.userLayout.upsert({ where: { userId_surface: { userId: user.id, surface } }, create: { userId: user.id, surface, layout }, update: { layout } });
  return Response.json({ ok: true });
});
