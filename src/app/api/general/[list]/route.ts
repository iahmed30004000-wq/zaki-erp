import { withAuth } from '@/core/auth/guard';
import { db } from '@/core/db';
import { listOf } from '@/core/registry/lists';
import { RegistryError, createRow, optionsOf } from '@/core/registry/service';

type Ctx = { params: Promise<{ list: string }> };

/** The choices of a list for any form's drop-down: names only, so every signed-in person may read them. */
export const GET = withAuth<Ctx>(null, async (req, { params }) => {
  const def = listOf((await params).list);
  if (!def) return Response.json({ error: 'قائمة غير موجودة' }, { status: 404 });
  const includeStopped = new URL(req.url).searchParams.get('stopped') === '1';
  return Response.json({ rows: await optionsOf(db, def.key, { includeStopped }) });
});

/** «+ جديد» inside a form: creates the row and returns it, so the form selects it at once. Needs the list's own key. */
export const POST = withAuth<Ctx>(null, async (req, { params, user }) => {
  const def = listOf((await params).list);
  if (!def) return Response.json({ error: 'قائمة غير موجودة' }, { status: 404 });
  if (!user.permissions.has(def.permission)) return Response.json({ error: 'ما عندك صلاحية تضيف هون' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return Response.json({ error: 'طلب غير صحيح' }, { status: 400 });
  const values = Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  try {
    return Response.json(await createRow(db, def.key, values, user.id), { status: 201 });
  } catch (e) {
    if (e instanceof RegistryError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
});
