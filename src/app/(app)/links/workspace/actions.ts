'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { audit } from '@/core/audit/log';
import { db } from '@/core/db';
import { setSetting } from '@/core/settings/settings';
import { D } from '@/core/money/decimal';

export interface WsState { error?: string; ok?: boolean }

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** The switches and the maps of the task-system link. Every client stays off until its box is ticked here. */
export async function saveWorkspaceAction(_prev: WsState, fd: FormData): Promise<WsState> {
  const me = await requirePermission('links.manage');
  const days = Number.parseInt(text(fd, 'countEveryDays'), 10);
  const lead = Number.parseInt(text(fd, 'leadDays'), 10);
  if (!Number.isInteger(days) || days < 1 || days > 365) return { error: 'كل كم يوم الجرد؟ اكتب رقم من 1 لـ365' };
  if (!Number.isInteger(lead) || lead < 0 || lead > 365) return { error: 'أيام التجهيز: رقم من 0 لـ365' };
  const warehouses = await db.warehouse.findMany({ where: { isActive: true }, select: { id: true } });
  const boards: Record<string, string> = {};
  for (const w of [...warehouses.map((x) => x.id), 'default']) if (text(fd, `board:${w}`)) boards[w] = text(fd, `board:${w}`);
  await db.$transaction(async (tx) => {
    await setSetting(tx, 'workspace.tasksOn', fd.get('tasksOn') === 'on', me.id);
    await setSetting(tx, 'workspace.cardsOn', fd.get('cardsOn') === 'on', me.id);
    await setSetting(tx, 'workspace.approvalsOn', fd.get('approvalsOn') === 'on', me.id);
    await setSetting(tx, 'restock.on', fd.get('restockOn') === 'on', me.id);
    await setSetting(tx, 'workspace.boards', JSON.stringify(boards), me.id);
    await setSetting(tx, 'workspace.cardsTopic', text(fd, 'topic'), me.id);
    await setSetting(tx, 'workspace.boxWallets', String(fd.get('boxWallets') ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n'), me.id);
    await setSetting(tx, 'workspace.countEveryDays', days, me.id);
    await setSetting(tx, 'restock.leadDays', lead, me.id);
  });
  revalidatePath('/links/workspace');
  return { ok: true };
}

/** «حد التنبيه» of one item: at or under it the item is «قرّبت تخلص». An empty number removes it. */
export async function saveAlertAction(_prev: WsState, fd: FormData): Promise<WsState> {
  const me = await requirePermission('links.manage');
  const itemId = text(fd, 'itemId');
  const raw = text(fd, 'level');
  if (!(await db.item.findUnique({ where: { id: itemId }, select: { id: true } }))) return { error: 'اختار الصنف' };
  if (raw === '') {
    await db.itemAlert.deleteMany({ where: { itemId } });
  } else {
    if (!/^\d+(\.\d{1,3})?$/.test(raw)) return { error: 'الحد رقم موجب (لحد 3 خانات بعد الفاصلة)' };
    await db.itemAlert.upsert({ where: { itemId }, update: { level: D(raw).toString() }, create: { itemId, level: D(raw).toString() } });
  }
  await audit(db, { userId: me.id, action: 'item.alert', entity: 'ItemAlert', entityId: itemId, after: { level: raw === '' ? null : raw } });
  revalidatePath('/links/workspace');
  return { ok: true };
}
