'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/core/audit/log';
import { requirePermission } from '@/core/auth/guard';
import { MIN_PASSWORD_LENGTH } from '@/core/auth/password';
import { createUserRecord, setPasswordRecord } from '@/core/auth/users';
import { scopeRowsOf, setScope } from '@/core/auth/scope';
import { destroyAllSessions } from '@/core/auth/session';
import { StockError } from '@/core/stock/errors';
import { db } from '@/core/db';

export interface UserState {
  error?: string;
  ok?: boolean;
}

const Create = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(200),
  roleId: z.string().min(1),
});

export async function createUser(_prev: UserState, formData: FormData): Promise<UserState> {
  const me = await requirePermission('users.manage');
  const parsed = Create.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'تأكد من الاسم والإيميل وكلمة مرور من 10 أحرف أو أكتر' };
  const d = parsed.data;
  if (await db.user.findUnique({ where: { email: d.email } })) return { error: 'الإيميل مستعمل' };
  if (!(await db.role.findUnique({ where: { id: d.roleId } }))) return { error: 'اختار دور' };
  await createUserRecord(db, me.id, d);
  revalidatePath('/admin/users');
  return { ok: true };
}

/** The last active owner can be neither stopped nor moved out of the owner role — the system must keep a hand that can open it. */
async function wouldLeaveNoOwner(userId: string, next: { roleId?: string; status?: string }): Promise<boolean> {
  const target = await db.user.findUnique({ where: { id: userId }, include: { role: true } });
  if (!target || target.role.systemCode !== 'owner' || target.status !== 'ACTIVE') return false;
  const leaving = (next.status !== undefined && next.status !== 'ACTIVE') || (next.roleId !== undefined && next.roleId !== target.roleId);
  if (!leaving) return false;
  const owners = await db.user.count({ where: { status: 'ACTIVE', role: { systemCode: 'owner' } } });
  return owners <= 1;
}

export async function updateUser(userId: string, _prev: UserState, formData: FormData): Promise<UserState> {
  const me = await requirePermission('users.manage');
  const parsed = z.object({ name: z.string().trim().min(1).max(80), roleId: z.string().min(1), status: z.enum(['ACTIVE', 'STOPPED']) }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'تأكد من البيانات' };
  const before = await db.user.findUnique({ where: { id: userId } });
  if (!before) return { error: 'المستخدم مو موجود' };
  if (await wouldLeaveNoOwner(userId, parsed.data)) return { error: 'ما بينفع: هاد آخر مالك فعّال بالنظام' };
  await db.user.update({ where: { id: userId }, data: parsed.data });
  if (parsed.data.status === 'STOPPED' || parsed.data.roleId !== before.roleId) await destroyAllSessions(db, userId);
  await audit(db, { userId: me.id, action: 'user.update', entity: 'User', entityId: userId, before: { name: before.name, roleId: before.roleId, status: before.status }, after: parsed.data });
  revalidatePath('/admin/users');
  return { ok: true };
}

export async function setUserPassword(userId: string, _prev: UserState, formData: FormData): Promise<UserState> {
  const me = await requirePermission('users.manage');
  const pw = String(formData.get('password') ?? '');
  if (pw.length < MIN_PASSWORD_LENGTH) return { error: 'كلمة المرور لازم تكون 10 أحرف أو أكتر' };
  await setPasswordRecord(db, me.id, userId, pw);
  revalidatePath('/admin/users');
  return { ok: true };
}

/** «نطاق المخازن» of one person: the countries and warehouses they work in (nothing ticked = no limit). Replaces the old scope, audited. */
export async function saveScopeAction(userId: string, _prev: UserState, formData: FormData): Promise<UserState> {
  const me = await requirePermission('users.manage');
  if (!(await db.user.findUnique({ where: { id: userId }, select: { id: true } }))) return { error: 'المستخدم مو موجود' };
  const countryIds = formData.getAll('country').map(String);
  const warehouseIds = formData.getAll('warehouse').map(String);
  const before = await scopeRowsOf(db, userId);
  try {
    await setScope(db, userId, { countryIds, warehouseIds });
  } catch (e) {
    if (e instanceof StockError) return { error: e.message };
    throw e;
  }
  await audit(db, { userId: me.id, action: 'user.scope', entity: 'User', entityId: userId, before, after: { countryIds, warehouseIds } });
  revalidatePath('/admin/users');
  return { ok: true };
}
