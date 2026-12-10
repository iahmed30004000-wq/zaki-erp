'use server';

import { revalidatePath } from 'next/cache';
import { audit } from '@/core/audit/log';
import { requirePermission, requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { saveOwnTheme, saveRoleTheme } from '@/core/layout/theme';

export async function chooseMyTheme(theme: string): Promise<void> {
  const user = await requireUser();
  await saveOwnTheme(db, user.id, theme);
  revalidatePath('/', 'layout');
}

/** A default theme for a role; null clears it. */
export async function chooseRoleTheme(roleId: string, theme: string | null): Promise<void> {
  const me = await requirePermission('layout.manage');
  await saveRoleTheme(db, roleId, theme);
  await audit(db, { userId: me.id, action: 'theme.role', entity: 'Role', entityId: roleId, after: { theme } });
  revalidatePath('/', 'layout');
}
