/**
 * «بيرجع إمتى» (S18, 02 §10.7): when an assembly order is open for a product whose «متاح» is zero (or at its alert level), the ERP tells the order system the day it expects
 * the goods — the day the order opened plus `restock.leadDays` — and how many. When the goods land (the order is done, or a batch comes in and the product is back over its level)
 * the date is cleared. Only a CHANGE is sent. Off by default (`restock.on`); sent through the same outbox as every message to the order system, so with the stand-in it never leaves.
 */
import type { PrismaClient } from '@prisma/client';
import { D, fixed } from '../../money/decimal';
import { getSetting } from '../../settings/settings';
import { OMS } from '../contract';
import { enqueue } from '../outbox';
import { availableOf } from '../workspace/tasks';

export async function syncRestock(client: PrismaClient, now: Date = new Date()): Promise<number> {
  if (!(await getSetting(client, 'restock.on'))) return 0;
  if (!(await client.systemLink.findUnique({ where: { code: OMS }, select: { enabled: true } }))?.enabled) return 0;
  const lead = Math.max(0, await getSetting(client, 'restock.leadDays'));
  const links = await client.productLink.findMany({ select: { itemId: true, omsProductId: true } });
  const itemIds = [...new Set(links.map((l) => l.itemId))];
  if (!itemIds.length) return 0;
  const [avail, alerts, open, marks] = await Promise.all([
    availableOf(client, now),
    client.itemAlert.findMany({ where: { itemId: { in: itemIds } } }),
    client.assemblyOrder.findMany({ where: { status: 'OPEN', productItemId: { in: itemIds } }, orderBy: { openedAt: 'asc' }, select: { productItemId: true, openedAt: true, plannedQty: true } }),
    client.restockMark.findMany({ where: { itemId: { in: itemIds } } }),
  ]);
  const level = new Map(alerts.map((a) => [a.itemId, D(a.level)]));
  const mark = new Map(marks.map((m) => [m.itemId, m]));
  const items: { product_id: string; expected_on: string | null; expected_qty: number | null }[] = [];
  const changes: { itemId: string; on: string | null; qty: string | null }[] = [];
  for (const itemId of itemIds) {
    const out = (avail.get(itemId) ?? D('0')).lte(level.get(itemId) ?? D('0'));
    const first = out ? open.find((o) => o.productItemId === itemId) : undefined;
    const on = first ? new Date(first.openedAt.getTime() + lead * 86_400_000).toISOString().slice(0, 10) : null;
    const qty = first?.plannedQty ? fixed(D(first.plannedQty), 3) : null;
    const was = mark.get(itemId);
    const wasOn = was?.expectedOn ? was.expectedOn.toISOString().slice(0, 10) : null;
    const wasQty = was?.expectedQty ? fixed(D(was.expectedQty), 3) : null;
    if (wasOn === on && wasQty === qty) continue;
    changes.push({ itemId, on, qty });
    for (const l of links.filter((x) => x.itemId === itemId)) items.push({ product_id: l.omsProductId, expected_on: on, expected_qty: qty ? Number.parseInt(fixed(D(qty), 0), 10) : null });
  }
  if (!changes.length) return 0;
  await client.$transaction(async (tx) => {
    for (const c of changes) {
      const data = { expectedOn: c.on ? new Date(`${c.on}T00:00:00Z`) : null, expectedQty: c.qty };
      await tx.restockMark.upsert({ where: { itemId: c.itemId }, update: data, create: { itemId: c.itemId, ...data } });
    }
    await enqueue(tx, { target: OMS, method: 'PUT', path: 'api/v1/erp/restock', orderingKey: 'restock', body: { items } });
  });
  return changes.length;
}
