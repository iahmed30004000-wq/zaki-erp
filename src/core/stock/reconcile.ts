/**
 * «مطابقة المخزون» (02 §3.7): the ERP's numbers against the counter's, per warehouse × item × colour:
 *
 *     ERP on hand           ==  counter available + reserved
 *     ERP open ship lots    ==  counter shipped
 *     ERP mirrored reserved ==  counter reserved
 *
 * A difference is written as a `ReconDiff` and shown; a row that still has an ERP message waiting in the outbox is «بانتظار الإرسال», not a difference.
 * Nothing is corrected by itself: a difference is closed by a count sheet or by a written explanation.
 */
import type { PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { OMS } from '../links/contract';
import { type Conn, type Fetcher, LinkError, connOf, omsGet, scrub } from '../links/oms-client';
import { markFailure, markSuccess } from '../links/state';
import { StockError } from './errors';

export interface CounterRow { warehouse_id: string; item_key: string; variant_key: string; available: number; reserved: number; shipped: number; last_seq?: number }

export type ReconResult =
  | { status: 'OFF' }
  | { status: 'FAILED'; reason: string; runId: string }
  | { status: 'CLEAN' | 'DIFFS'; runId: string; checked: number; diffs: number; waiting: number };

const keyOf = (w: string, i: string, v: string) => `${w}|${i}|${v}`;

/** Every counter row of the order system, page by page. */
export async function readCounters(conn: Conn, fetcher: Fetcher): Promise<{ rows: CounterRow[]; standIn: boolean }> {
  const rows: CounterRow[] = [];
  let after = '';
  let standIn = false;
  for (let page = 0; page < 200; page++) {
    const ans = await omsGet(conn, 'api/v1/erp/counters', { after_key: after, limit: 500 }, fetcher);
    standIn = standIn || ans.standIn;
    const body = ans.json as { items?: CounterRow[]; next_after_key?: string | null } | null;
    if (!body || !Array.isArray(body.items)) throw new LinkError('BAD_ANSWER', 'الجواب مش على شكل العقد');
    rows.push(...body.items);
    if (!body.next_after_key) return { rows, standIn };
    after = body.next_after_key;
  }
  throw new LinkError('BAD_ANSWER', 'عدّاد المتجر أكبر من المعقول');
}

/** What the ERP holds, per row, for the items that are tied to a product of the order system. */
async function erpNumbers(db: PrismaClient) {
  const linked = (await db.productLink.findMany({ select: { itemId: true }, distinct: ['itemId'] })).map((l) => l.itemId);
  const onHand = new Map<string, Dec>();
  const add = (m: Map<string, Dec>, k: string, q: Dec) => m.set(k, (m.get(k) ?? ZERO).plus(q));
  const batches = await db.batch.findMany({ where: { itemId: { in: linked }, qtyOnHand: { gt: 0 } }, select: { warehouseId: true, itemId: true, qtyOnHand: true, variants: { select: { itemVariantId: true, qtyOnHand: true } } } });
  for (const b of batches) {
    if (b.variants.length === 0) add(onHand, keyOf(b.warehouseId, b.itemId, ''), D(b.qtyOnHand));
    else for (const v of b.variants) add(onHand, keyOf(b.warehouseId, b.itemId, v.itemVariantId), D(v.qtyOnHand));
  }
  const shipped = new Map<string, Dec>();
  for (const l of await db.shipLot.groupBy({ by: ['warehouseId', 'itemId', 'itemVariantId'], where: { state: 'SHIPPED', itemId: { in: linked } }, _sum: { qty: true } })) add(shipped, keyOf(l.warehouseId, l.itemId, l.itemVariantId ?? ''), D(l._sum.qty ?? '0'));
  const reserved = new Map<string, Dec>();
  for (const m of await db.counterMirror.findMany({ where: { reserved: { gt: 0 }, itemId: { in: linked } } })) add(reserved, keyOf(m.warehouseId, m.itemId, m.itemVariantId), D(String(m.reserved)));
  return { onHand, shipped, reserved };
}

export async function reconcileStock(db: PrismaClient, opts: { fetcher?: Fetcher; now?: Date } = {}): Promise<ReconResult> {
  const link = await db.systemLink.findUnique({ where: { code: OMS } });
  if (!link?.enabled) return { status: 'OFF' };
  const conn = await connOf(db, OMS);
  if (!conn) return { status: 'OFF' };
  const now = opts.now ?? new Date();
  let counters: CounterRow[];
  try {
    const got = await readCounters(conn, opts.fetcher ?? fetch);
    counters = got.rows;
    await markSuccess(db, OMS, { standIn: got.standIn, now });
  } catch (e) {
    const reason = scrub(e instanceof Error ? e.message : 'خطأ', conn);
    await markFailure(db, OMS, reason, now);
    const run = await db.reconRun.create({ data: { at: now, status: 'FAILED', checked: 0, diffs: 0 } });
    return { status: 'FAILED', reason, runId: run.id };
  }

  const mine = await erpNumbers(db);
  const waitingKeys = new Set((await db.outbox.findMany({ where: { target: OMS, status: 'PENDING', orderingKey: { startsWith: 'stock:' } }, select: { orderingKey: true } })).map((m) => m.orderingKey));
  const theirs = new Map(counters.map((r) => [keyOf(r.warehouse_id, r.item_key, r.variant_key), r]));
  const keys = new Set<string>([...theirs.keys(), ...mine.onHand.keys(), ...mine.shipped.keys(), ...mine.reserved.keys()]);

  const diffs: { warehouseId: string; itemId: string; itemVariantId: string | null; field: string; erp: Dec; oms: Dec }[] = [];
  let waiting = 0;
  for (const k of keys) {
    const [w, i, v] = k.split('|') as [string, string, string];
    if (waitingKeys.has(`stock:${w}:${i}:${v}`)) { waiting++; continue; }
    const o = theirs.get(k);
    const pairs: [string, Dec, Dec][] = [
      ['onHand', mine.onHand.get(k) ?? ZERO, D(String((o?.available ?? 0) + (o?.reserved ?? 0)))],
      ['shipped', mine.shipped.get(k) ?? ZERO, D(String(o?.shipped ?? 0))],
      ['reserved', mine.reserved.get(k) ?? ZERO, D(String(o?.reserved ?? 0))],
    ];
    for (const [field, erp, oms] of pairs) if (!erp.equals(oms)) diffs.push({ warehouseId: w, itemId: i, itemVariantId: v || null, field, erp, oms });
  }
  const run = await db.reconRun.create({
    data: {
      at: now, status: diffs.length ? 'DIFFS' : 'CLEAN', checked: keys.size, diffs: diffs.length,
      rows: { create: diffs.map((d) => ({ warehouseId: d.warehouseId, itemId: d.itemId, itemVariantId: d.itemVariantId, field: d.field, erpValue: fixed(d.erp, 3), omsValue: fixed(d.oms, 3) })) },
    },
  });
  return { status: diffs.length ? 'DIFFS' : 'CLEAN', runId: run.id, checked: keys.size, diffs: diffs.length, waiting };
}

/** «سكّر الفرق»: written explanation, nothing else changes. */
export async function closeDiff(db: PrismaClient, diffId: string, note: string): Promise<void> {
  const text = note.trim().replace(/\s+/g, ' ');
  if (!text) throw new StockError('BAD_INPUT', 'اكتب ليش الفرق مقبول');
  const row = await db.reconDiff.findUnique({ where: { id: diffId } });
  if (!row) throw new StockError('NOT_FOUND', 'الفرق مو موجود');
  if (row.closedAt) throw new StockError('NOT_ALLOWED', 'الفرق مسكّر من قبل');
  await db.reconDiff.update({ where: { id: diffId }, data: { closedAt: new Date(), closedNote: text } });
}

export const FIELD_LABEL: Record<string, string> = { onHand: 'الموجود', shipped: 'المشحون', reserved: 'المحجوز' };

/** The latest run and its open differences (the screen's whole answer). */
export async function reconView(db: PrismaClient) {
  const run = await db.reconRun.findFirst({ orderBy: { at: 'desc' }, include: { rows: { orderBy: { id: 'asc' } } } });
  const take = await getSetting(db, 'reconcile.pageSize');
  const open = (run?.rows ?? []).filter((r) => !r.closedAt);
  const [wh, items] = await Promise.all([
    db.warehouse.findMany({ where: { id: { in: [...new Set(open.map((r) => r.warehouseId))] } }, select: { id: true, name: true } }),
    db.item.findMany({ where: { id: { in: [...new Set(open.map((r) => r.itemId))] } }, select: { id: true, name: true } }),
  ]);
  const wn = new Map(wh.map((x) => [x.id, x.name])), inn = new Map(items.map((x) => [x.id, x.name]));
  const pendingLots = await db.shipLot.aggregate({ where: { batchId: null, beforeOpening: false, state: { in: ['SHIPPED', 'DELIVERED'] } }, _sum: { qty: true }, _count: true });
  const waits = await db.counterWait.findMany({ where: { status: { in: ['WAITING', 'REFUSED'] } }, orderBy: { createdAt: 'asc' }, take: 20 });
  return {
    run: run ? { id: run.id, at: run.at.toISOString(), status: run.status, checked: run.checked, diffs: run.diffs } : null,
    rows: open.slice(0, take).map((r) => ({ id: r.id, warehouse: wn.get(r.warehouseId) ?? '—', item: inn.get(r.itemId) ?? '—', field: FIELD_LABEL[r.field] ?? r.field, erp: r.erpValue.toString(), oms: r.omsValue.toString() })),
    more: Math.max(0, open.length - take),
    pendingLots: pendingLots._count === 0 ? 0 : Number.parseInt(fixed(D(pendingLots._sum.qty ?? '0'), 0), 10),
    waits: waits.map((w) => ({ id: w.id, number: w.number, docType: w.docType, status: w.status, message: w.message ?? '' })),
    waiting: await db.outbox.count({ where: { target: OMS, status: 'PENDING', orderingKey: { startsWith: 'stock:' } } }),
  };
}
