/**
 * What the transfer screens read. The cost key is cut on the server (a person without `costs.view` gets no value, no price, no cost row). While a transfer is
 * on the road the sent figure is shown only to someone who may send; the receiving sheet never carries it (the receiver counts blind).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { allocate } from '../stock/fifo';
import { previewReceipt } from '../stock/receive';
import { type CostLineInput } from '../stock/cost-lines';
import { baseCurrency } from '../rates/rates';
import { STATUS_LABEL } from './common';
import { onHandOf } from './figures';

type Client = PrismaClient | Prisma.TransactionClient;

export interface TransferRow {
  id: string;
  number: string;
  status: string;
  statusLabel: string;
  fromName: string;
  toName: string;
  pieces: string | null;
  items: string[];
  day: string;
}

export async function listTransfers(client: Client, f: { tab: 'road' | 'old'; fromId?: string; toId?: string; status?: string; canSeeSent: boolean; take?: number }): Promise<TransferRow[]> {
  const road = ['DRAFT', 'AWAITING_COUNTER', 'SENT'];
  const rows = await client.transfer.findMany({
    where: { status: f.status ? f.status : f.tab === 'road' ? { in: road } : { notIn: road }, ...(f.fromId ? { fromWarehouseId: f.fromId } : {}), ...(f.toId ? { toWarehouseId: f.toId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: f.take ?? 100,
    include: { lines: true },
  });
  const [whs, items] = await Promise.all([
    client.warehouse.findMany({ select: { id: true, name: true } }),
    client.item.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.lines.map((l) => l.itemId)))] } }, select: { id: true, name: true } }),
  ]);
  const wn = new Map(whs.map((w) => [w.id, w.name])), inn = new Map(items.map((i) => [i.id, i.name]));
  return rows.map((r) => {
    const done = r.status === 'RECEIVED' || r.status === 'RECEIVED_WITH_DIFFERENCE';
    const showSent = r.status !== 'SENT' || f.canSeeSent;
    return {
      id: r.id, number: r.number, status: r.status, statusLabel: STATUS_LABEL[r.status] ?? r.status, fromName: wn.get(r.fromWarehouseId) ?? '—', toName: wn.get(r.toWarehouseId) ?? '—',
      pieces: done ? fixed(sum(r.lines.map((l) => D(l.qtyReceived ?? '0'))), 3) : showSent ? fixed(sum(r.lines.map((l) => D(l.qtySent))), 3) : null,
      items: [...new Set(r.lines.map((l) => inn.get(l.itemId) ?? '—'))], day: (r.receivedAt ?? r.sentAt ?? r.createdAt).toISOString().slice(0, 10),
    };
  });
}

export interface TransferView {
  id: string;
  number: string;
  status: string;
  statusLabel: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  note: string | null;
  day: string;
  lines: {
    id: string; itemId: string; name: string; variantLabel: string | null; unitName: string;
    /** Null on the road for someone who may not send (a blind count). */
    qtySent: string | null; qtyReceived: string | null;
    unitCostOut: string | null; unitCostIn: string | null; fromBefore: string | null; toBefore: string | null;
  }[];
  costs: { id: string; typeName: string; amountBase: string; commissionBase: string; phase: string }[] | null;
  draftCosts: number;
  totalCost: string | null;
  hasDifference: boolean;
}

export async function transferView(client: Client, id: string, o: { withCost: boolean; canSeeSent: boolean }): Promise<TransferView | null> {
  const t = await client.transfer.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } }, costs: { orderBy: { createdAt: 'asc' } } } });
  if (!t) return null;
  const [whs, items, variants, types] = await Promise.all([
    client.warehouse.findMany({ where: { id: { in: [t.fromWarehouseId, t.toWarehouseId] } }, select: { id: true, name: true } }),
    client.item.findMany({ where: { id: { in: t.lines.map((l) => l.itemId) } }, include: { unit: true } }),
    client.itemVariant.findMany({ where: { id: { in: t.lines.flatMap((l) => (l.itemVariantId ? [l.itemVariantId] : [])) } }, select: { id: true, label: true } }),
    client.costType.findMany({ select: { id: true, name: true } }),
  ]);
  const wn = new Map(whs.map((w) => [w.id, w.name])), inn = new Map(items.map((i) => [i.id, i])), vn = new Map(variants.map((v) => [v.id, v.label])), tn = new Map(types.map((x) => [x.id, x.name]));
  const blind = t.status === 'SENT' && !o.canSeeSent;
  const draft = Array.isArray(t.draftCosts) ? t.draftCosts.length : 0;
  const total = sum(t.costs.map((c) => D(c.amountBase).plus(D(c.commissionBase ?? '0'))));
  return {
    id: t.id, number: t.number, status: t.status, statusLabel: STATUS_LABEL[t.status] ?? t.status, fromId: t.fromWarehouseId, toId: t.toWarehouseId, fromName: wn.get(t.fromWarehouseId) ?? '—', toName: wn.get(t.toWarehouseId) ?? '—',
    note: t.note, day: (t.receivedAt ?? t.sentAt ?? t.createdAt).toISOString().slice(0, 10),
    lines: t.lines.map((l) => {
      const it = inn.get(l.itemId);
      return {
        id: l.id, itemId: l.itemId, name: it?.name ?? '—', variantLabel: l.itemVariantId ? vn.get(l.itemVariantId) ?? null : null, unitName: it?.unit?.name ?? '',
        qtySent: blind ? null : fixed(D(l.qtySent), 3), qtyReceived: l.qtyReceived ? fixed(D(l.qtyReceived), 3) : null,
        unitCostOut: o.withCost && l.valueOutBase && !blind ? fixed(round6(D(l.valueOutBase).dividedBy(D(l.qtySent))), 6) : null,
        unitCostIn: o.withCost && l.unitCostInBase ? fixed(D(l.unitCostInBase), 6) : null,
        fromBefore: blind ? null : l.fromBefore ? fixed(D(l.fromBefore), 3) : null, toBefore: l.toBefore ? fixed(D(l.toBefore), 3) : null,
      };
    }),
    costs: o.withCost ? t.costs.map((c) => ({ id: c.id, typeName: tn.get(c.costTypeId) ?? 'كلفة', amountBase: fixed(D(c.amountBase), 6), commissionBase: fixed(D(c.commissionBase ?? '0'), 6), phase: c.phase })) : null,
    draftCosts: draft, totalCost: o.withCost ? fixed(total, 6) : null,
    hasDifference: t.status === 'RECEIVED_WITH_DIFFERENCE',
  };
}

export interface Transferable {
  itemId: string;
  name: string;
  unitName: string;
  available: string;
  variants: { id: string; label: string; available: string }[];
}

/** What can be sent from a warehouse: the items it holds, with each colour or size and how many. */
export async function transferable(client: Client, warehouseId: string): Promise<Transferable[]> {
  const batches = await client.batch.findMany({ where: { warehouseId, qtyOnHand: { gt: 0 } }, include: { variants: true } });
  const items = await client.item.findMany({ where: { id: { in: [...new Set(batches.map((b) => b.itemId))] }, isActive: true }, include: { unit: true, variants: true }, orderBy: { name: 'asc' } });
  return items.map((it) => {
    const mine = batches.filter((b) => b.itemId === it.id);
    const vq = new Map<string, ReturnType<typeof D>>();
    for (const b of mine) for (const v of b.variants) vq.set(v.itemVariantId, (vq.get(v.itemVariantId) ?? ZERO).plus(D(v.qtyOnHand)));
    return {
      itemId: it.id, name: it.name, unitName: it.unit?.name ?? '', available: fixed(sum(mine.map((b) => D(b.qtyOnHand))), 3),
      variants: it.variants.filter((v) => vq.has(v.id) && vq.get(v.id)!.greaterThan(ZERO)).map((v) => ({ id: v.id, label: v.label, available: fixed(vq.get(v.id)!, 3) })),
    };
  });
}

export interface TransferPreview {
  baseCurrency: string;
  lines: { itemId: string; itemVariantId: string | null; name: string; qty: string; unitCostOut: string | null; unitCostIn: string | null; fromBefore: string; fromAfter: string; toBefore: string; toAfter: string; problem: string | null }[];
  costTotal: string | null;
  missing: string | null;
}

/** The «قبل / بعد» card before anything is sent: the units that would go (oldest lots first), their cost, and the cost on arrival with the costs typed. Writes nothing. */
export async function previewTransfer(
  client: Client,
  input: { fromWarehouseId: string; toWarehouseId: string; lines: { itemId: string; itemVariantId?: string | null; qty: string }[]; costs?: CostLineInput[]; day: string; withCost: boolean }
): Promise<TransferPreview> {
  const base = await baseCurrency(client);
  const out: TransferPreview = { baseCurrency: base, lines: [], costTotal: null, missing: null };
  const rows: { value: ReturnType<typeof D>; qty: ReturnType<typeof D> }[] = [];
  const ids = [...new Set(input.lines.map((l) => l.itemId))];
  const items = new Map((await client.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  for (const l of input.lines) {
    const q = l.qty.trim();
    if (!q || !/^\d+(\.\d{1,3})?$/.test(q) || D(q).isZero()) continue;
    const variantId = l.itemVariantId?.trim() || null;
    const batches = await client.batch.findMany({ where: { warehouseId: input.fromWarehouseId, itemId: l.itemId, qtyOnHand: { gt: 0 } }, include: { variants: true } });
    const facts = batches.map((b) => ({
      id: b.id, fifoAt: b.fifoAt, receivedAt: b.receivedAt, qtyOnHand: b.qtyOnHand.toString(), valueBase: b.valueBase.toString(), costPending: b.costPending,
      avail: variantId ? (b.variants.find((v) => v.itemVariantId === variantId)?.qtyOnHand.toString() ?? '0') : b.qtyOnHand.toString(),
    }));
    const { pieces, shortfall } = allocate(facts, q);
    const have = sum(facts.map((f) => D(f.avail)));
    const value = sum(pieces.map((p) => p.valueBase));
    const fromBefore = await onHandOf(client, input.fromWarehouseId, l.itemId, variantId);
    const toBefore = await onHandOf(client, input.toWarehouseId, l.itemId, variantId);
    const unpriced = pieces.some((p) => p.unpriced);
    rows.push({ value, qty: D(q) });
    out.lines.push({
      itemId: l.itemId, itemVariantId: variantId, name: items.get(l.itemId) ?? '—', qty: q, unitCostOut: input.withCost && !unpriced ? fixed(round6(value.dividedBy(D(q))), 6) : null, unitCostIn: null,
      fromBefore: fixed(fromBefore, 3), fromAfter: fixed(fromBefore.minus(D(q)), 3), toBefore: fixed(toBefore, 3), toAfter: fixed(toBefore.plus(D(q)), 3),
      problem: shortfall.greaterThan(ZERO) ? `المتاح ${fixed(have, 3).replace(/\.?0+$/, '')} بس` : unpriced ? 'في دفعة بدون سعر — سعّرها أول' : null,
    });
  }
  if (input.withCost) {
    const pr = await previewReceipt(client, { qty: '1', day: input.day, costLines: input.costs ?? [] }, base);
    out.missing = pr.missing;
    const total = D(pr.total);
    out.costTotal = fixed(total, 6);
    const all = sum(rows.map((r) => r.qty));
    out.lines.forEach((l, i) => {
      if (l.unitCostOut === null || all.isZero()) return;
      const share = total.times(rows[i]!.qty).dividedBy(all);
      l.unitCostIn = fixed(round6(rows[i]!.value.plus(share).dividedBy(rows[i]!.qty)), 6);
    });
  }
  return out;
}
