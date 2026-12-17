/**
 * What the count screens read. TWO shapes, on purpose: the counter's sheet has names and the figure she typed — no `expected`, no cost, nothing from which they could be
 * worked out — and the approver's review has the frozen expected figure, the difference and (with the cost key) its value.
 */
import { isHandAdded } from './write';
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { allocate } from '../stock/fifo';
import { MODE_LABEL, STATUS_LABEL, lastUnitCost } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export interface SheetRow {
  id: string;
  number: string;
  warehouseName: string;
  mode: string;
  modeLabel: string;
  status: string;
  statusLabel: string;
  lines: number;
  counted: number;
  openedBy: string;
  openedOn: string;
  /** whether the person asking wrote on it (so cannot approve it) */
  mine: boolean;
}

export async function listSheets(client: Client, f: { status?: string; warehouseId?: string; userId: string; take?: number }): Promise<SheetRow[]> {
  const rows = await client.countSheet.findMany({
    where: { ...(f.status ? { status: f.status } : {}), ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}) },
    orderBy: { openedAt: 'desc' }, take: f.take ?? 100, include: { lines: { select: { counted: true } } },
  });
  const [whs, users] = await Promise.all([client.warehouse.findMany({ select: { id: true, name: true } }), client.user.findMany({ select: { id: true, name: true } })]);
  const wn = new Map(whs.map((w) => [w.id, w.name])), un = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id, number: r.number, warehouseName: wn.get(r.warehouseId) ?? '—', mode: r.mode, modeLabel: MODE_LABEL[r.mode] ?? r.mode, status: r.status, statusLabel: STATUS_LABEL[r.status] ?? r.status,
    lines: r.lines.length, counted: r.lines.filter((l) => l.counted !== null).length, openedBy: un.get(r.openedById) ?? '—', openedOn: r.openedAt.toISOString().slice(0, 10),
    mine: r.openedById === f.userId || r.writerIds.includes(f.userId) || r.submittedById === f.userId,
  }));
}

export interface CounterLine { id: string; name: string; variantLabel: string | null; unitName: string; counted: string | null; /** Added by hand: it may come off the sheet. */ removable: boolean }
export interface CounterSheet { id: string; number: string; warehouseName: string; mode: string; modeLabel: string; status: string; statusLabel: string; lines: CounterLine[] }

/** The counter's sheet. Built field by field: `expected`, costs and values are not read from the database at all. */
export async function sheetForCounter(client: Client, id: string): Promise<CounterSheet | null> {
  const s = await client.countSheet.findUnique({ where: { id }, include: { lines: { select: { id: true, itemId: true, itemVariantId: true, counted: true, createdAt: true }, orderBy: { createdAt: 'asc' } } } });
  if (!s) return null;
  const [wh, items, variants] = await Promise.all([
    client.warehouse.findUnique({ where: { id: s.warehouseId } }),
    client.item.findMany({ where: { id: { in: s.lines.map((l) => l.itemId) } }, include: { unit: true } }),
    client.itemVariant.findMany({ where: { id: { in: s.lines.flatMap((l) => (l.itemVariantId ? [l.itemVariantId] : [])) } }, select: { id: true, label: true } }),
  ]);
  const im = new Map(items.map((i) => [i.id, i])), vm = new Map(variants.map((v) => [v.id, v.label]));
  return {
    id: s.id, number: s.number, warehouseName: wh?.name ?? '—', mode: s.mode, modeLabel: MODE_LABEL[s.mode] ?? s.mode, status: s.status, statusLabel: STATUS_LABEL[s.status] ?? s.status,
    lines: s.lines
      .map((l) => ({ id: l.id, name: im.get(l.itemId)?.name ?? '—', variantLabel: l.itemVariantId ? vm.get(l.itemVariantId) ?? null : null, unitName: im.get(l.itemId)?.unit?.name ?? '', counted: l.counted === null ? null : l.counted.toString(), removable: isHandAdded(s, l) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar') || (a.variantLabel ?? '').localeCompare(b.variantLabel ?? '', 'ar')),
  };
}

export interface ReviewLine {
  id: string;
  name: string;
  variantLabel: string | null;
  unitName: string;
  counted: string;
  expected: string;
  diff: string;
  unitCost: string | null;
  costNote: string | null;
  /** with the cost key: the value of the difference (a shortage at FIFO cost, a surplus at the last unit cost; an opening line at its typed cost) */
  value: string | null;
  applied: string | null;
}
export interface Review {
  id: string;
  number: string;
  warehouseName: string;
  mode: string;
  modeLabel: string;
  status: string;
  statusLabel: string;
  ageDay: string | null;
  openedBy: string;
  submittedBy: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  lines: ReviewLine[];
  /** the person looking wrote on it, submitted it or opened it: no approve button, and the sentence says why */
  blocked: boolean;
  net: string | null;
}

export async function sheetForApprover(client: Client, id: string, o: { withCost: boolean; userId: string }): Promise<Review | null> {
  const s = await client.countSheet.findUnique({ where: { id }, include: { lines: { orderBy: { createdAt: 'asc' } } } });
  if (!s) return null;
  const [wh, items, variants, users, batches] = await Promise.all([
    client.warehouse.findUnique({ where: { id: s.warehouseId } }),
    client.item.findMany({ where: { id: { in: s.lines.map((l) => l.itemId) } }, include: { unit: true } }),
    client.itemVariant.findMany({ where: { id: { in: s.lines.flatMap((l) => (l.itemVariantId ? [l.itemVariantId] : [])) } }, select: { id: true, label: true } }),
    client.user.findMany({ select: { id: true, name: true } }),
    client.batch.findMany({ where: { warehouseId: s.warehouseId, itemId: { in: s.lines.map((l) => l.itemId) }, qtyOnHand: { gt: 0 } }, include: { variants: true } }),
  ]);
  const im = new Map(items.map((i) => [i.id, i])), vm = new Map(variants.map((v) => [v.id, v.label])), un = new Map(users.map((u) => [u.id, u.name]));
  const lines: ReviewLine[] = [];
  for (const l of s.lines) {
    const counted = D(l.counted ?? ZERO), expected = D(l.expected ?? ZERO), diff = counted.minus(expected);
    let value: Dec | null = null;
    if (o.withCost) {
      if (l.valueBase !== null) value = D(l.valueBase);
      else if (s.mode === 'OPENING') value = l.unitCost === null ? null : round6(counted.times(D(l.unitCost)));
      else if (diff.lessThan(ZERO)) {
        const facts = batches.filter((b) => b.itemId === l.itemId).map((b) => ({
          id: b.id, fifoAt: b.fifoAt, receivedAt: b.receivedAt, qtyOnHand: b.qtyOnHand.toString(), valueBase: b.valueBase.toString(), costPending: b.costPending,
          avail: (l.itemVariantId ? b.variants.find((v) => v.itemVariantId === l.itemVariantId)?.qtyOnHand ?? ZERO : b.qtyOnHand).toString(),
        }));
        value = sum(allocate(facts, diff.negated()).pieces.map((p) => p.valueBase)).negated();
      } else if (diff.greaterThan(ZERO)) {
        const unit = await lastUnitCost(client as Prisma.TransactionClient, l.itemId);
        value = unit ? round6(diff.times(unit)) : null;
      } else value = ZERO;
    }
    lines.push({
      id: l.id, name: im.get(l.itemId)?.name ?? '—', variantLabel: l.itemVariantId ? vm.get(l.itemVariantId) ?? null : null, unitName: im.get(l.itemId)?.unit?.name ?? '',
      counted: fixed(counted, 3), expected: fixed(expected, 3), diff: fixed(diff, 3), unitCost: l.unitCost === null ? null : l.unitCost.toString(), costNote: l.costNote,
      value: value === null ? null : fixed(value, 6), applied: l.applied === null ? null : l.applied.toString(),
    });
  }
  const net = o.withCost && lines.every((l) => l.value !== null) ? fixed(sum(lines.map((l) => D(l.value!))), 6) : null;
  return {
    id: s.id, number: s.number, warehouseName: wh?.name ?? '—', mode: s.mode, modeLabel: MODE_LABEL[s.mode] ?? s.mode, status: s.status, statusLabel: STATUS_LABEL[s.status] ?? s.status, ageDay: s.ageDay,
    openedBy: un.get(s.openedById) ?? '—', submittedBy: s.submittedById ? un.get(s.submittedById) ?? null : null, decidedBy: s.decidedById ? un.get(s.decidedById) ?? null : null, decisionNote: s.decisionNote,
    lines, blocked: s.openedById === o.userId || s.writerIds.includes(o.userId) || s.submittedById === o.userId, net,
  };
}
