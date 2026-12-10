'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/core/audit/log';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { cleanKeys, copyRole, resetRoleToDefault } from '@/core/permissions/roles';

export interface RoleState {
  error?: string;
  ok?: boolean;
  id?: string;
}

const Name = z.string().trim().min(2).max(60);

export async function createRole(_prev: RoleState, formData: FormData): Promise<RoleState> {
  const me = await requirePermission('roles.manage');
  const name = Name.safeParse(formData.get('name'));
  if (!name.success) return { error: 'اكتب اسم للدور' };
  if (await db.role.findUnique({ where: { name: name.data } })) return { error: 'في دور بنفس الاسم' };
  const role = await db.role.create({ data: { name: name.data } });
  await audit(db, { userId: me.id, action: 'role.create', entity: 'Role', entityId: role.id, after: { name: role.name } });
  revalidatePath('/admin/roles');
  return { ok: true, id: role.id };
}

export async function copyRoleAction(fromId: string, _prev: RoleState, formData: FormData): Promise<RoleState> {
  const me = await requirePermission('roles.manage');
  const name = Name.safeParse(formData.get('name'));
  if (!name.success) return { error: 'اكتب اسم للنسخة' };
  if (await db.role.findUnique({ where: { name: name.data } })) return { error: 'في دور بنفس الاسم' };
  const id = await copyRole(db, fromId, name.data);
  if (!id) return { error: 'الدور مو موجود' };
  await audit(db, { userId: me.id, action: 'role.copy', entity: 'Role', entityId: id, after: { from: fromId, name: name.data } });
  revalidatePath('/admin/roles');
  return { ok: true, id };
}

/** Save a role's name and keys. The owner's own role is never trimmed: someone must always be able to open the system. */
export async function saveRole(roleId: string, name: string, keys: string[]): Promise<RoleState> {
  const me = await requirePermission('roles.manage');
  const role = await db.role.findUnique({ where: { id: roleId }, include: { permissions: true } });
  if (!role) return { error: 'الدور مو موجود' };
  const n = Name.safeParse(name);
  if (!n.success) return { error: 'اكتب اسم للدور' };
  const clash = await db.role.findUnique({ where: { name: n.data } });
  if (clash && clash.id !== roleId) return { error: 'في دور بنفس الاسم' };
  const next = role.systemCode === 'owner' ? role.permissions.map((p) => p.permission) : cleanKeys(keys);
  await db.$transaction(async (tx) => {
    await tx.role.update({ where: { id: roleId }, data: { name: n.data } });
    if (role.systemCode !== 'owner') {
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.rolePermission.createMany({ data: next.map((permission) => ({ roleId, permission })) });
    }
    await audit(tx, {
      userId: me.id,
      action: 'role.save',
      entity: 'Role',
      entityId: roleId,
      before: { name: role.name, keys: role.permissions.map((p) => p.permission).sort() },
      after: { name: n.data, keys: [...next].sort() },
    });
  });
  // Everyone holding the role gets the new keys at their next request: the guard reads them live.
  revalidatePath('/admin/roles');
  return { ok: true };
}

export async function resetRole(roleId: string): Promise<RoleState> {
  const me = await requirePermission('roles.manage');
  const role = await db.role.findUnique({ where: { id: roleId } });
  if (!role || role.systemCode === 'owner') return { error: 'ما في افتراضي لهالدور' };
  const ok = await resetRoleToDefault(db, roleId);
  if (!ok) return { error: 'ما في افتراضي لهالدور' };
  await audit(db, { userId: me.id, action: 'role.reset', entity: 'Role', entityId: roleId });
  revalidatePath('/admin/roles');
  return { ok: true };
}
