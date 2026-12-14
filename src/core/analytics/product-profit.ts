/**
 * PROFIT OF A PRODUCT (02 §7 / S17):  ربح المنتج = حصته من الكشوف − كلفة المسلَّم − إعلاناته − حصته من المصاريف.
 * «حصته من الكشوف» = the income lines of the product (INCOME_SALES) · «كلفة المسلَّم» = COGS · «إعلاناته» = the approved ad spend that landed on it ·
 * «حصته من المصاريف» = every other expense that reached it (`ExpenseAllocation`, level ITEM) — the ads are taken out of that share so nothing is counted twice.
 * A figure on fewer confirmed orders than `analytics.minSample` carries «عيّنة صغيرة». The level only chooses the stores read; the formula never changes.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { addNotes, type UnratedNote, unratedOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import type { Period } from '../profit/real';
import { getSetting } from '../settings/settings';
import { entryPeriod, instantRange, liveExpenses, percent, unratedExpenses } from './common';
import type { Scope } from './scope';

type Client = PrismaClient | Prisma.TransactionClient;
const num = (v: Prisma.Decimal | null | undefined): Dec => (v ? D(v) : ZERO);

export interface ProductRow {
  itemId: string;
  name: string;
  income: string;
  cost: string;
  ads: string;
  expenses: string;
  profit: string;
  /** Percent of the income, one decimal; null with no income. */
  margin: string | null;
  confirmedOrders: number;
  smallSample: boolean;
}

/** Confirmed and delivered orders per product in the period (the order system's facts, counted once per order). */
export async function orderCounts(client: Client, p: Period, scope: Scope): Promise<Map<string, { confirmed: number; delivered: number }>> {
  const orders = await client.orderRef.findMany({
    where: { createdAt: instantRange(p), ...(scope.stores ? { storeId: { in: scope.stores } } : {}) },
    select: { id: true, lines: { select: { itemId: true } }, lots: { where: { state: 'DELIVERED' }, select: { itemId: true } } },
  });
  const out = new Map<string, { confirmed: number; delivered: number }>();
  const bump = (item: string, k: 'confirmed' | 'delivered') => out.set(item, { ...(out.get(item) ?? { confirmed: 0, delivered: 0 }), [k]: (out.get(item)?.[k] ?? 0) + 1 });
  for (const o of orders) {
    for (const i of new Set(o.lines.map((l) => l.itemId))) bump(i, 'confirmed');
    for (const i of new Set(o.lots.map((l) => l.itemId))) bump(i, 'delivered');
  }
  return out;
}

/** What reached each product from expenses in the period: `[all, ads]` per item. */
export async function itemExpenseShares(client: Client, p: Period, scope: Scope, liveOf?: Awaited<ReturnType<typeof liveExpenses>>): Promise<Map<string, { all: Dec; ads: Dec }>> {
  const live = liveOf ?? (await liveExpenses(client, p));
  const out = new Map<string, { all: Dec; ads: Dec }>();
  if (live.length === 0) return out;
  const ads = new Set(live.filter((e) => e.source === 'ADS').map((e) => e.id));
  const rows = await client.expenseAllocation.findMany({
    where: { expenseId: { in: live.map((e) => e.id) }, level: 'ITEM', ...(scope.stores ? { parentId: { in: scope.stores } } : {}) },
    select: { expenseId: true, nodeId: true, amountBase: true },
  });
  for (const r of rows) {
    const cur = out.get(r.nodeId) ?? { all: ZERO, ads: ZERO };
    cur.all = cur.all.plus(D(r.amountBase));
    if (ads.has(r.expenseId)) cur.ads = cur.ads.plus(D(r.amountBase));
    out.set(r.nodeId, cur);
  }
  return out;
}

export async function productProfit(client: Client, p: Period, scope: Scope): Promise<{ rows: ProductRow[]; minSample: number; needsRate: UnratedNote | null }> {
  const minSample = await getSetting(client, 'analytics.minSample');
  const g = await client.journalLine.groupBy({
    by: ['account', 'itemId'],
    where: { account: { in: ['INCOME_SALES', 'COGS'] }, itemId: { not: null }, entry: entryPeriod(p), ...(scope.stores ? { storeId: { in: scope.stores } } : {}) },
    _sum: { amountBase: true },
  });
  const live = await liveExpenses(client, p); // once for the shares and for the note
  const needsRate = addNotes(
    await unratedOf(client, { account: { in: ['INCOME_SALES', 'COGS'] }, itemId: { not: null }, entry: entryPeriod(p), ...(scope.stores ? { storeId: { in: scope.stores } } : {}) }),
    await unratedExpenses(client, live),
  );
  const shares = await itemExpenseShares(client, p, scope, live);
  const counts = await orderCounts(client, p, scope);
  const by = new Map<string, { income: Dec; cost: Dec }>();
  for (const r of g) {
    const cur = by.get(r.itemId!) ?? { income: ZERO, cost: ZERO };
    if (r.account === 'COGS') cur.cost = cur.cost.plus(num(r._sum.amountBase));
    else cur.income = cur.income.plus(num(r._sum.amountBase).negated());
    by.set(r.itemId!, cur);
  }
  for (const id of shares.keys()) if (!by.has(id)) by.set(id, { income: ZERO, cost: ZERO });
  const names = new Map((await client.item.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  const rows: ProductRow[] = [...by.entries()].map(([itemId, v]) => {
    const sh = shares.get(itemId) ?? { all: ZERO, ads: ZERO };
    const other = sh.all.minus(sh.ads);
    const profit = v.income.minus(v.cost).minus(sh.ads).minus(other);
    const confirmed = counts.get(itemId)?.confirmed ?? 0;
    return {
      itemId,
      name: names.get(itemId) ?? '—',
      income: fixed(v.income, 3),
      cost: fixed(v.cost, 3),
      ads: fixed(sh.ads, 3),
      expenses: fixed(other, 3),
      profit: fixed(profit, 3),
      margin: percent(fixed(profit, 3), fixed(v.income, 3)),
      confirmedOrders: confirmed,
      smallSample: confirmed < minSample,
    };
  });
  rows.sort((a, b) => D(b.profit).comparedTo(D(a.profit)));
  return { rows, minSample, needsRate };
}

export const PRODUCT_FORMULA = [
  'ربح المنتج = حصته من الكشوف − كلفة المسلَّم − إعلاناته − حصته من المصاريف.',
  'حصته من الكشوف: إيراد المنتج من الكشوف اللي انطابقت. كلفة المسلَّم: كلفة القطع اللي وصلت للزبون بسعر دفعتها. إعلاناته: صرف الإعلانات المعتمد على المنتج. حصته من المصاريف: كل مصروف ثاني نزل عليه.',
  'الهامش = الربح ÷ الإيراد. الرقم على طلبات أقل من حدّ العيّنة بيحمل «عيّنة صغيرة».',
];
