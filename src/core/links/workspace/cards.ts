/**
 * Cards into a topic of the task system (`POST /api/v2/messages`, S18): a short note that something finished — a transfer that arrived, an assembly order that is done.
 * Off by default (`workspace.cardsOn`), and it needs the topic's door name (`workspace.cardsTopic`). Written to the outbox once per document, like the tasks.
 * A card carries a document number and a status only: no customer, no price.
 */
import type { PrismaClient } from '@prisma/client';
import { getSetting } from '../../settings/settings';
import { WORKSPACE } from '../contract';
import { CARD_PATH, enqueueOnce, taskKey } from './tasks';

export async function sweepCards(client: PrismaClient): Promise<number> {
  if (!(await getSetting(client, 'workspace.cardsOn'))) return 0;
  const topic = (await getSetting(client, 'workspace.cardsTopic')).trim();
  if (!topic) return 0;
  if (!(await client.systemLink.findUnique({ where: { code: WORKSPACE }, select: { enabled: true } }))?.enabled) return 0;
  let n = 0;
  const put = async (kind: string, id: string, title: string, status: 'ok' | 'warn', lines: { label: string; value: string }[]) => {
    const key = taskKey(`card-${kind}`, id);
    if (await enqueueOnce(client, { key, path: CARD_PATH, body: { topicKey: topic, card: { title, status, lines } } })) n++;
  };
  const whs = new Map((await client.warehouse.findMany({ select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  for (const t of await client.transfer.findMany({ where: { status: { in: ['RECEIVED', 'RECEIVED_WITH_DIFFERENCE'] } }, orderBy: { createdAt: 'asc' }, select: { id: true, number: true, status: true, toWarehouseId: true } })) {
    await put('transfer', t.id, `وصل النقل ${t.number}`, t.status === 'RECEIVED' ? 'ok' : 'warn', [{ label: 'للمخزن', value: whs.get(t.toWarehouseId) ?? '' }, { label: 'الحالة', value: t.status === 'RECEIVED' ? 'وصل كامل' : 'وصل بفرق' }]);
  }
  for (const a of await client.assemblyOrder.findMany({ where: { status: 'DONE' }, orderBy: { openedAt: 'asc' }, select: { id: true, number: true, warehouseId: true } })) {
    await put('assembly', a.id, `خلص أمر التجميع ${a.number}`, 'ok', [{ label: 'المخزن', value: whs.get(a.warehouseId) ?? '' }]);
  }
  return n;
}
