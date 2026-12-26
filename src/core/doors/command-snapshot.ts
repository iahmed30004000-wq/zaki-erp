/**
 * `erp-command.v1` (02 §10.4): the one snapshot the command centre reads. AGGREGATES ONLY — a wallet, a store, an item, a day; never an order, never a person.
 * Every money figure is a decimal string. The profit carries its formula in words and a tag: `real` when the books agree with themselves, `estimate` otherwise.
 */
import type { PrismaClient } from '@prisma/client';
import { capitalOf, explainCapital } from '../capital/capital';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { explainProfit, realProfit, type Period } from '../profit/real';
import { profitByNode } from '../profit/by-node';
import { dateToDay, daysBetween, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { stockFigures } from '../stock/figures';
import { listWallets } from '../wallets/wallets';
import { entryPeriod } from '../analytics/common';
import { baseCurrency } from '../rates/rates';
import { isRated, mergeNotes, needsRateSentence, noteOf } from '../ledger/unrated';

export interface CommandSnapshot {
  system: 'erp';
  version: '1';
  generated_at: string;
  range: Period;
  data: {
    currency: string;
    capital: { day: string; total: string; formula: string; tag: 'real' | 'estimate'; rows: { key: string; label: string; amount: string; count: number }[]; shipped_out: string | null; delivered_not_statemented: string | null; unrated_currencies: string[] };
    wallets: { id: string; name: string; kind: string; currency: string; balance: string }[];
    receivables: { kind: string; age_bucket: string; count: number; amount_base: string }[];
    expenses_daily: { day: string; amount_base: string }[];
    stock: { item_id: string; code: string; name: string; on_hand: string; value_base: string | null }[];
    profit: { cash: string; real: string; formula: string; tag: 'real' | 'estimate'; by_store: Node[]; by_item: Node[] };
  };
}
interface Node { id: string; name: string; income: string; cost: string; expenses: string; profit: string }

/** The age buckets of what is owed to us, from the edges in the setting: «7,14» → `0-7`, `8-14`, `15+`. */
export function receivableBuckets(edges: string): { key: string; from: number; to: number | null }[] {
  const e = [...new Set(edges.split(',').map((s) => Number.parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => a - b);
  const out: { key: string; from: number; to: number | null }[] = [];
  let from = 0;
  for (const n of e) { out.push({ key: `${from}-${n}`, from, to: n }); from = n + 1; }
  out.push({ key: `${from}+`, from, to: null });
  return out;
}

export async function commandSnapshot(client: PrismaClient, range: Period, now: Date = new Date()): Promise<CommandSnapshot> {
  const today = await todayOf(client, now);
  const [cap, prof, stores, items, wallets, base, edges] = await Promise.all([
    capitalOf(client, { day: today }),
    realProfit(client, range),
    profitByNode(client, range, 'STORE'),
    profitByNode(client, range, 'ITEM', { note: false }),
    listWallets(client, {}),
    baseCurrency(client),
    getSetting(client, 'doors.receivableBuckets'),
  ]);
  const buckets = receivableBuckets(edges);
  const open = await client.receivable.findMany({ where: { status: 'OPEN' }, select: { kind: true, openedOn: true, amountBase: true } });
  const recv = new Map<string, { count: number; amount: Dec }>();
  for (const r of open) {
    const age = Math.max(0, daysBetween(dateToDay(r.openedOn), today));
    const b = buckets.find((x) => age >= x.from && (x.to === null || age <= x.to))!;
    const k = `${r.kind}|${b.key}`;
    const cur = recv.get(k) ?? { count: 0, amount: ZERO };
    recv.set(k, { count: cur.count + 1, amount: cur.amount.plus(D(r.amountBase)) });
  }
  const lines = await client.journalLine.findMany({ where: { account: 'EXPENSE', entry: { ...entryPeriod(range), docType: { not: 'DAMAGE' } } }, select: { amountBase: true, currencyCode: true, entry: { select: { occurredOn: true } } } });
  const leftExpenses: { currencyCode: string; lines: number }[] = [];
  const daily = new Map<string, Dec>();
  for (const l of lines) {
    if (!isRated(l)) { leftExpenses.push({ currencyCode: l.currencyCode, lines: 1 }); continue; }
    const d = dateToDay(l.entry.occurredOn);
    daily.set(d, (daily.get(d) ?? ZERO).plus(l.amountBase!));
  }

  const figs = await stockFigures(client, { withCost: true, now });
  const meta = new Map((await client.item.findMany({ select: { id: true, sku: true, name: true } })).map((i) => [i.id, i]));
  const byItem = new Map<string, { qty: Dec; value: Dec }>();
  for (const f of figs) {
    const cur = byItem.get(f.itemId) ?? { qty: ZERO, value: ZERO };
    byItem.set(f.itemId, { qty: cur.qty.plus(D(f.onHand)), value: cur.value.plus(f.valueBase ? D(f.valueBase) : ZERO) });
  }
  // the profit's own note (the capital carries its own tag and formula): lines of the range only, never an old wallet line from before it
  const needsRate = mergeNotes(prof.needsRate, stores.needsRate, noteOf(leftExpenses));
  const tag = prof.check.agrees && !needsRate ? 'real' : 'estimate';
  const node = (r: { nodeId: string; name: string; income: string; cost: string; expenses: string; profit: string }): Node => ({ id: r.nodeId, name: r.name, income: r.income, cost: r.cost, expenses: r.expenses, profit: r.profit });
  return {
    system: 'erp', version: '1', generated_at: now.toISOString(), range,
    data: {
      currency: base,
      capital: {
        day: cap.day, total: cap.total, formula: explainCapital(cap).join(' '), tag: cap.unrated.length || cap.needsRate ? 'estimate' : 'real',
        rows: cap.rows.map((r) => ({ key: r.key, label: r.label, amount: r.amount, count: r.count })),
        shipped_out: cap.outside.shippedOut, delivered_not_statemented: cap.outside.deliveredNoStatement?.amount ?? null, unrated_currencies: cap.unrated,
      },
      wallets: wallets.map((w) => ({ id: w.id, name: w.name, kind: w.kind, currency: w.currencyCode, balance: w.balance })),
      receivables: [...recv.entries()].map(([k, v]) => { const [kind, age] = k.split('|'); return { kind: kind!, age_bucket: age!, count: v.count, amount_base: fixed(v.amount, 3) }; }).sort((a, b) => (a.kind + a.age_bucket < b.kind + b.age_bucket ? -1 : 1)),
      expenses_daily: [...daily.entries()].map(([day, v]) => ({ day, amount_base: fixed(v, 3) })).sort((a, b) => (a.day < b.day ? -1 : 1)),
      stock: [...byItem.entries()].map(([id, v]) => ({ item_id: id, code: meta.get(id)?.sku ?? '', name: meta.get(id)?.name ?? '', on_hand: fixed(v.qty, 3), value_base: fixed(v.value, 3) })).sort((a, b) => (a.code < b.code ? -1 : 1)),
      profit: { cash: prof.cash, real: prof.real, formula: [...explainProfit(prof), ...(needsRate && !prof.needsRate ? [`${needsRateSentence(needsRate)}.`] : [])].join(' '), tag, by_store: stores.rows.map(node), by_item: items.rows.map(node) },
    },
  };
}
