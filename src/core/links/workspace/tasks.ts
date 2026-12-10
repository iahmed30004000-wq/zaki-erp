/**
 * What the ERP asks the keeper to do, as tasks in the task system (S18, 02 §10.6). The ERP is the CLIENT: it writes a message into its outbox and the delivery
 * (the same one the order system uses, retried until it lands) sends `POST /api/v1/tasks` with an `Idempotency-Key`. A SWEEP finds the documents that need a task;
 * the outbox's unique (target, key) is what makes the same document open one task only — before a retry, after a retry, after a restart.
 *
 * Off by default (`workspace.tasksOn`). A task needs the board of its warehouse (`workspace.boards`); with none it waits quietly and opens once one is set.
 * A task never carries a customer: its words are a document number, an item name and a difference.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../../money/decimal';
import { dayToDate, todayOf, daysBetween } from '../../rates/rates';
import { getSetting } from '../../settings/settings';
import { stockFigures } from '../../stock/figures';
import { WORKSPACE } from '../contract';
import { enqueue } from '../outbox';

type Client = PrismaClient | Prisma.TransactionClient;

export const TASK_PATH = 'api/v1/tasks';
export const CARD_PATH = 'api/v2/messages';

/** A key the task system accepts: 8–128 letters, digits and `. _ : -`. */
export const taskKey = (kind: string, id: string) => `erp:${kind}:${id}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 128);

/** Puts a message in the outbox unless the same key is already there (delivered or not). Returns true when it was new. */
export async function enqueueOnce(client: Client, m: { key: string; path: string; body: unknown }): Promise<boolean> {
  if (await client.outbox.findUnique({ where: { target_key: { target: WORKSPACE, key: m.key } }, select: { id: true } })) return false;
  await enqueue(client, { target: WORKSPACE, method: 'POST', path: m.path, body: m.body, orderingKey: m.key, key: m.key });
  return true;
}

export async function boardsOf(client: Client): Promise<Record<string, string>> {
  try {
    const v = JSON.parse(await getSetting(client, 'workspace.boards')) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, b]) => typeof b === 'string' && b.trim()).map(([k, b]) => [k, String(b).trim()]));
  } catch {
    return {};
  }
}
const boardFor = (boards: Record<string, string>, warehouseId: string | null) => (warehouseId ? boards[warehouseId] : undefined) ?? boards.default;

export interface TaskDraft { kind: string; id: string; warehouseId: string | null; title: string; description?: string; priority?: 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW'; dueDays?: number }

/** What is owed a task right now. Pure reading: the caller decides whether to write. */
export async function dueTasks(client: Client, now: Date): Promise<TaskDraft[]> {
  const out: TaskDraft[] = [];
  const warehouses = new Map((await client.warehouse.findMany({ where: { isActive: true }, select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  const items = new Map((await client.item.findMany({ select: { id: true, name: true } })).map((i) => [i.id, i.name]));

  // 1. a transfer on the road: the receiving warehouse is asked to take it in
  for (const t of await client.transfer.findMany({ where: { status: 'SENT' }, select: { id: true, number: true, toWarehouseId: true }, orderBy: { createdAt: 'asc' } })) {
    out.push({ kind: 'receive', id: t.id, warehouseId: t.toWarehouseId, title: `استلم نقل ${t.number}`, description: `النقل ${t.number} بالطريق لـ${warehouses.get(t.toWarehouseId) ?? 'مخزنك'}. افتحه واستلمه وعدّ القطع.`, priority: 'HIGH', dueDays: 2 });
  }
  // 2. a difference the nightly reconciliation found and nobody closed
  for (const d of await client.reconDiff.findMany({ where: { closedAt: null }, orderBy: { id: 'asc' }, take: 200 })) {
    const diff = D(d.erpValue).minus(D(d.omsValue));
    out.push({ kind: 'recon', id: d.id, warehouseId: d.warehouseId, title: `فرق مطابقة: ${items.get(d.itemId) ?? 'صنف'} ${fixed(diff, 3)}`, description: 'الإدارة العامة ونظام الطلبات مش متفقين على هالرقم. راجع الحركات وسكّر الفرق.', priority: 'NORMAL', dueDays: 3 });
  }
  // 3. a damage waiting for the second pair of eyes
  for (const d of await client.damageOrder.findMany({ where: { status: 'PENDING' }, select: { id: true, number: true, warehouseId: true }, orderBy: { requestedAt: 'asc' } })) {
    out.push({ kind: 'damage', id: d.id, warehouseId: d.warehouseId, title: `إتلاف بانتظار اعتمادك ${d.number}`, description: 'في إتلاف مطلوب ومحتاج موافقتك قبل ما ينسجّل.', priority: 'HIGH', dueDays: 1 });
  }
  // 4. a periodic count: one task per warehouse each `countEveryDays`, named by the period it belongs to
  const every = Math.max(1, await getSetting(client, 'workspace.countEveryDays'));
  const today = await todayOf(client, now);
  const period = Math.floor(daysBetween('1970-01-01', today) / every);
  for (const [id] of warehouses) out.push({ kind: 'count', id: `${id}-${period}`, warehouseId: id, title: `جرد دوري — ${warehouses.get(id)}`, description: 'افتح جرد جديد للمخزن وعدّ كل صنف.', priority: 'NORMAL', dueDays: 3 });
  return out;
}

/** An item at or under its alert level (the figure is «متاح»: on hand less what is held for orders). */
export async function availableOf(client: Client, now: Date): Promise<Map<string, Dec>> {
  const [figs, held] = await Promise.all([
    stockFigures(client, { withCost: false, now }),
    client.counterMirror.groupBy({ by: ['itemId'], _sum: { reserved: true } }),
  ]);
  const out = new Map<string, Dec>();
  for (const f of figs) out.set(f.itemId, (out.get(f.itemId) ?? ZERO).plus(D(f.onHand)));
  for (const h of held) out.set(h.itemId, (out.get(h.itemId) ?? ZERO).minus(h._sum.reserved ? D(String(h._sum.reserved)) : ZERO));
  return out;
}

/** «مادة قرّبت تخلص»: one task per fall under the level; the task is remembered on the alert row and forgotten when the item is back over it. */
async function lowStock(client: Client, now: Date, boards: Record<string, string>): Promise<number> {
  const alerts = await client.itemAlert.findMany();
  if (!alerts.length) return 0;
  const avail = await availableOf(client, now);
  const names = new Map((await client.item.findMany({ where: { id: { in: alerts.map((a) => a.itemId) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  let n = 0;
  for (const a of alerts) {
    const left = avail.get(a.itemId) ?? ZERO;
    const low = left.lte(D(a.level));
    if (!low) {
      if (a.taskOpenAt) await client.itemAlert.update({ where: { itemId: a.itemId }, data: { taskOpenAt: null } });
      continue;
    }
    if (a.taskOpenAt) continue;
    const board = boards.default ?? Object.values(boards)[0];
    if (!board) continue;
    const key = taskKey('low', `${a.itemId}-${await todayOf(client, now)}`);
    await enqueueOnce(client, { key, path: TASK_PATH, body: { title: `مادة قرّبت تخلص: ${names.get(a.itemId) ?? 'مادة'}`, description: `المتاح ${fixed(left, 3)} وحد التنبيه ${fixed(D(a.level), 3)}. جهّز طلب شراء أو أمر تجميع.`, boardId: board, priority: 'HIGH', externalRef: key } });
    await client.itemAlert.update({ where: { itemId: a.itemId }, data: { taskOpenAt: now } });
    n++;
  }
  return n;
}

/** One pass: writes the tasks that are due and not yet written. Returns how many were new. Safe to run as often as wanted. */
export async function sweepTasks(client: PrismaClient, now: Date = new Date()): Promise<number> {
  if (!(await getSetting(client, 'workspace.tasksOn'))) return 0;
  const link = await client.systemLink.findUnique({ where: { code: WORKSPACE }, select: { enabled: true } });
  if (!link?.enabled) return 0;
  const boards = await boardsOf(client);
  let n = 0;
  for (const t of await dueTasks(client, now)) {
    const board = boardFor(boards, t.warehouseId);
    if (!board) continue;
    const key = taskKey(t.kind, t.id);
    const due = t.dueDays ? new Date(dayToDate(await todayOf(client, now)).getTime() + t.dueDays * 86_400_000).toISOString().slice(0, 10) : undefined;
    const body = { title: t.title, ...(t.description ? { description: t.description } : {}), boardId: board, priority: t.priority ?? 'NORMAL', ...(due ? { dueDate: due } : {}), externalRef: key };
    if (await enqueueOnce(client, { key, path: TASK_PATH, body })) n++;
  }
  return n + (await lowStock(client, now, boards));
}
