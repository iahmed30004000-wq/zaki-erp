'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { parseLayout, type Layout } from '@/core/layout/arrangement';
import { surfaceDef } from '@/core/layout/registry';
import { saveRoleLayout } from '@/core/layout/store';
import { audit } from '@/core/audit/log';

/** The owner's base arrangement for a role. Cosmetic only: it removes nothing a door still guards. */
export async function saveForRole(roleId: string, surface: string, layout: Layout): Promise<void> {
  const me = await requirePermission('layout.manage');
  if (!surfaceDef(surface) || !(await db.role.findUnique({ where: { id: roleId } }))) return;
  await saveRoleLayout(db, me.id, roleId, surface, parseLayout(layout));
  revalidatePath('/', 'layout');
}

export async function clearForRole(roleId: string, surface: string): Promise<void> {
  const me = await requirePermission('layout.manage');
  if (!surfaceDef(surface)) return;
  await db.layoutPreset.deleteMany({ where: { roleId, surface } });
  await audit(db, { userId: me.id, action: 'layout.role.clear', entity: 'LayoutPreset', entityId: `${roleId}:${surface}` });
  revalidatePath('/', 'layout');
}
