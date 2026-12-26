/**
 * What the damage screens read. The cost key is cut on the server: a person without `costs.view` gets no value. The requester's list shows what is free
 * (held units are not offered again); the approver's card carries what the units are worth at their own prices.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { takeValue } from '../stock/fifo';
import { DEBTOR_LABEL, OUTCOME_LABEL, STATUS_LABEL, TARGET_LABEL } from './common';
import { freeQty, heldIn } from './holds';
import { StockError } from '../stock/errors';
import { shortfallValue } from './shortfall';
import { planPieces } from './order-component';

type Client = PrismaClient | Prisma.TransactionClient;

export interface StockChoice { itemId: string; itemName: string; variantId: string | null; variantLabel: string | null; free: string }
export interface BatchChoice {
  batchId: string; number: string; itemId: string; itemName: string; free: string; assembly: boolean; receivedOn: string;
  variants: { id: string; label: string; free: string }[];
  components: { itemId: string; name: string }[];
}

const trim = (v: string) => fixed(D(v), 3).replace(/\.?0+$/, '');

/** What a warehouse holds that can still be damaged: per item (and colour/size), and per batch. Units already held by a waiting request are not counted. */
export async function damageChoices(client: Client, warehouseId: string): Promise<{ stock: StockChoice[]; batches: BatchChoice[] }> {
  const batches = await client.batch.findMany({ where: { warehouseId, qtyOnHand: { gt: 0 } }, include: { variants: true }, orderBy: [{ fifoAt: 'asc' }, { number: 'asc' }] });
  if (batches.length === 0) return { stock: [], batches: [] };
  const [held, items, variants, comps] = await Promise.all([
    heldIn(client, batches.map((b) => b.id)),
    client.item.findMany({ where: { id: { in: [...new Set(batches.map((b) => b.itemId))] } }, select: { id: true, name: true } }),
    client.itemVariant.findMany({ where: { itemId: { in: [...new Set(batches.map((b) => b.itemId))] } }, select: { id: true, label: true } }),
    client.batchComponent.findMany({ where: { batchId: { in: batches.map((b) => b.id) } } }),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  const vlabel = new Map(variants.map((v) => [v.id, v.label]));
  const stock = new Map<string, StockChoice>();
  const out: BatchChoice[] = [];
  for (const b of batches) {
    const parts = b.variants.length ? b.variants.map((v) => ({ id: v.itemVariantId as string | null, free: freeQty(b, v.itemVariantId, held) })) : [{ id: null as string | null, free: freeQty(b, null, held) }];
    for (const p of parts) {
      if (!p.free.greaterThan(ZERO)) continue;
      const k = `${b.itemId}:${p.id ?? ''}`;
      const cur = stock.get(k);
      stock.set(k, { itemId: b.itemId, itemName: name.get(b.itemId) ?? '—', variantId: p.id, variantLabel: p.id ? vlabel.get(p.id) ?? null : null, free: fixed(D(cur?.free ?? '0').plus(p.free), 3) });
    }
    const total = sum(parts.map((p) => p.free));
    if (!total.greaterThan(ZERO)) continue;
    out.push({
      batchId: b.id, number: b.number, itemId: b.itemId, itemName: name.get(b.itemId) ?? '—', free: fixed(total, 3), assembly: b.kind === 'ASSEMBLY', receivedOn: b.receivedAt.toISOString().slice(0, 10),
      variants: b.variants.length ? parts.filter((p) => p.free.greaterThan(ZERO)).map((p) => ({ id: p.id as string, label: vlabel.get(p.id as string) ?? '—', free: fixed(p.free, 3) })) : [],
      components: comps.filter((c) => c.batchId === b.id).map((c) => ({ itemId: c.materialItemId, name: name.get(c.materialItemId) ?? '' })),
    });
  }
  const mats = await client.item.findMany({ where: { id: { in: out.flatMap((b) => b.components.map((c) => c.itemId)) } }, select: { id: true, name: true } });
  const mn = new Map(mats.map((m) => [m.id, m.name]));
  for (const b of out) for (const c of b.components) c.name = mn.get(c.itemId) ?? '—';
  return { stock: [...stock.values()].sort((a, b) => a.itemName.localeCompare(b.itemName, 'ar')), batches: out.map((b) => ({ ...b, free: trim(b.free), variants: b.variants.map((v) => ({ ...v, free: trim(v.free) })) })) };
}

export interface DamageRow {
  id: string;
  number: string;
  status: string;
  statusLabel: string;
  targetLabel: string;
  itemName: string;
  warehouseName: string;
  qty: string;
  reasonName: string;
  note: string | null;
  requestedBy: string;
  requestedOn: string;
  batchNumbers: string[];
  componentName: string | null;
  outcome: string | null;
  outcomeLabel: string | null;
  /** only with the cost key */
  value: string | null;
  /** ORDER_COMPONENT: the number of the open assembly order the broken component is in. */
  orderNumber: string | null;
  defaultOutcome: string;
  defaultExpenseTypeId: string | null;
  needsDebtor: boolean;
  decidedBy: string | null;
  decidedOn: string | null;
  decisionNote: string | null;
  debtor: string | null;
  mine: boolean;
}

/** What a waiting request is worth now at the lots' own prices (the approver's number). */
async function pendingValue(client: Client, o: { id: string; targetKind: string; transferLineId: string | null; batchId: string | null; componentItemId: string | null; assemblyOrderId: string | null; qty: Prisma.Decimal; lots: { batchId: string; qty: Prisma.Decimal }[] }): Promise<Dec | null> {
  if (o.targetKind === 'TRANSFER_SHORTFALL') return shortfallValue(client, o.transferLineId!);
  if (o.targetKind === 'ORDER_COMPONENT') {
    // a pull with no price, or a quantity the order no longer holds: the approval will refuse it, so no figure is shown («—»), never a zero
    try {
      return sum((await planPieces(client, o.assemblyOrderId!, o.componentItemId!, D(o.qty))).map((p) => p.share));
    } catch (e) {
      if (e instanceof StockError) return null;
      throw e;
    }
  }
  if (o.targetKind === 'RETURNED_LOTS') return sum((await client.shipLot.findMany({ where: { damageOrderId: o.id, state: 'DAMAGED' }, select: { valueBase: true } })).map((l) => D(l.valueBase)));
  const batches = await client.batch.findMany({ where: { id: { in: o.lots.map((l) => l.batchId) } } });
  const bm = new Map(batches.map((b) => [b.id, b]));
  if (o.targetKind === 'BATCH_COMPONENT' && o.batchId) {
    // only the component's share is lost or claimed; the pieces themselves go on to be re-made with the rest of their value
    const b = bm.get(o.batchId);
    const comp = b && o.componentItemId ? await client.batchComponent.findFirst({ where: { batchId: b.id, materialItemId: o.componentItemId } }) : null;
    return b && comp ? round6(D(comp.valueBase).times(D(o.qty)).dividedBy(D(b.qtyIn))) : ZERO;
  }
  return sum(o.lots.map((l) => (bm.get(l.batchId)?.costPending ? ZERO : takeValue(bm.get(l.batchId)!.valueBase, bm.get(l.batchId)!.qtyOnHand, l.qty))));
}

export async function listDamage(client: Client, f: { tab: 'pending' | 'done'; canSeeValue: boolean; userId: string; take?: number }): Promise<DamageRow[]> {
  const rows = await client.damageOrder.findMany({
    where: { status: f.tab === 'pending' ? 'PENDING' : { not: 'PENDING' } }, orderBy: f.tab === 'pending' ? { requestedAt: 'asc' } : { decidedAt: 'desc' }, take: f.take ?? 100, include: { lots: true },
  });
  if (rows.length === 0) return [];
  const [items, whs, users, reasons, batches] = await Promise.all([
    client.item.findMany({ where: { id: { in: [...new Set([...rows.map((r) => r.itemId), ...rows.flatMap((r) => (r.componentItemId ? [r.componentItemId] : []))])] } }, select: { id: true, name: true } }),
    client.warehouse.findMany({ select: { id: true, name: true } }),
    client.user.findMany({ select: { id: true, name: true } }),
    client.damageReason.findMany(),
    client.batch.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.lots.map((l) => l.batchId)))] } }, select: { id: true, number: true } }),
  ]);
  const orders = new Map((await client.assemblyOrder.findMany({ where: { id: { in: rows.flatMap((r) => (r.assemblyOrderId ? [r.assemblyOrderId] : [])) } }, select: { id: true, number: true } })).map((o) => [o.id, o.number]));
  const im = new Map(items.map((i) => [i.id, i.name])), wm = new Map(whs.map((w) => [w.id, w.name])), um = new Map(users.map((u) => [u.id, u.name])), rm = new Map(reasons.map((r) => [r.id, r])), bm = new Map(batches.map((b) => [b.id, b.number]));
  const out: DamageRow[] = [];
  for (const r of rows) {
    const reason = rm.get(r.reasonId)!;
    const value = !f.canSeeValue ? null : r.status === 'APPROVED' ? r.valueBase?.toString() ?? null : r.status === 'PENDING' ? ((v) => (v === null ? null : fixed(v, 6)))(await pendingValue(client, r)) : null;
    out.push({
      id: r.id, number: r.number, status: r.status, statusLabel: STATUS_LABEL[r.status] ?? r.status, targetLabel: TARGET_LABEL[r.targetKind] ?? r.targetKind, itemName: im.get(r.itemId) ?? '—', warehouseName: wm.get(r.warehouseId) ?? '—',
      qty: trim(r.qty.toString()), reasonName: reason.name, note: r.note, requestedBy: um.get(r.requestedById) ?? '—', requestedOn: r.requestedAt.toISOString().slice(0, 10),
      batchNumbers: [...new Set(r.lots.map((l) => bm.get(l.batchId) ?? ''))].filter(Boolean), componentName: r.componentItemId ? im.get(r.componentItemId) ?? null : null,
      outcome: r.outcome, outcomeLabel: r.outcome ? OUTCOME_LABEL[r.outcome] ?? r.outcome : null, value, orderNumber: r.assemblyOrderId ? orders.get(r.assemblyOrderId) ?? null : null, defaultOutcome: reason.defaultOutcome, defaultExpenseTypeId: reason.expenseTypeId, needsDebtor: reason.defaultOutcome === 'COMPENSATED',
      decidedBy: r.decidedById ? um.get(r.decidedById) ?? null : null, decidedOn: r.decidedAt ? r.decidedAt.toISOString().slice(0, 10) : null, decisionNote: r.decisionNote,
      debtor: r.debtorKind ? `${DEBTOR_LABEL[r.debtorKind] ?? ''} ${r.debtorRef ?? ''}`.trim() : null, mine: r.requestedById === f.userId,
    });
  }
  return out;
}

export interface ReceivableRow { id: string; number: string; kind: string; debtorKind: string; debtorLabel: string; debtorRef: string; amount: string; currencyCode: string; status: string; openedOn: string; settledOn: string | null; docNumber: string | null }

export async function listReceivables(client: Client, f: { tab: 'OPEN' | 'DONE'; kind?: string }): Promise<{ rows: ReceivableRow[]; total: string }> {
  const rows = await client.receivable.findMany({ where: { status: f.tab === 'OPEN' ? 'OPEN' : { not: 'OPEN' }, ...(f.kind ? { debtorKind: f.kind } : {}) }, orderBy: { openedOn: 'desc' }, take: 200 });
  const docs = await client.damageOrder.findMany({ where: { id: { in: rows.filter((r) => r.docType === 'DAMAGE').map((r) => r.docId) } }, select: { id: true, number: true } });
  const dm = new Map(docs.map((d) => [d.id, d.number]));
  return {
    rows: rows.map((r) => ({
      id: r.id, number: r.number, kind: r.kind, debtorKind: r.debtorKind, debtorLabel: DEBTOR_LABEL[r.debtorKind] ?? r.debtorKind, debtorRef: r.debtorRef, amount: r.amount.toString(), currencyCode: r.currencyCode, status: r.status,
      openedOn: r.openedOn.toISOString().slice(0, 10), settledOn: r.settledOn ? r.settledOn.toISOString().slice(0, 10) : null, docNumber: dm.get(r.docId) ?? null,
    })),
    total: fixed(sum(rows.map((r) => D(r.amount))), 3),
  };
}

