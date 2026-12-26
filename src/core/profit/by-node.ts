/**
 * PROFIT OF ONE NODE (02 §7) — الكل / بلد / متجر / منتج for a period:
 *
 *   ربح = حصة الإيراد − كلفة المبيع − خسارة وتلف − مصاريفه (اللي وصلته من فوق ومصاريفه هو)
 *
 * Income, cost of goods and losses are read from the ledger lines that carry the node (a line with no country takes its store's). What reached a node from
 * an expense is read from `ExpenseAllocation` (02 §5.6) for the expenses of the period that are not cancelled. What no node carries is shown as one more row,
 * «غير موزّع», so the rows always add up to the all-up figure — nothing disappears. This is the day-to-day profit (income at the statement, cost at delivery); it
 * differs from the real profit of the period by the goods shipped and not yet paid for.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type UnratedNote, unratedOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { dayToDate } from '../rates/rates';
import type { Period } from './real';

type Client = PrismaClient | Prisma.TransactionClient;

export type NodeKind = 'COUNTRY' | 'STORE' | 'ITEM';
export const NODE_LABELS: Record<NodeKind, string> = { COUNTRY: 'البلد', STORE: 'المتجر', ITEM: 'المنتج' };

export interface NodeProfit {
  nodeId: string;
  name: string;
  income: string;
  cost: string;
  loss: string;
  expenses: string;
  profit: string;
}

export interface ByNode {
  period: Period;
  kind: NodeKind;
  all: { income: string; cost: string; loss: string; expenses: string; profit: string };
  rows: NodeProfit[];
  /** What no node carries (a general expense with nowhere to land, a line with no store…), so the rows add to `all`. */
  rest: { income: string; cost: string; loss: string; expenses: string; profit: string } | null;
  /** Fix 1d: income / cost / loss / expense lines of the period with no rate, which no figure here could count. */
  needsRate: UnratedNote | null;
}

const UNASSIGNED = '-';
/** The document type of a damage entry: its goods leave at cost, whatever the outcome's account. (A reversal of a damage entry is not recognised here: none exists yet; it needs handling the day one does.) */
const WASTE_DOC = 'DAMAGE';
const num = (v: Prisma.Decimal | null | undefined): Dec => (v ? D(v) : ZERO);
type Parts = { income: Dec; cost: Dec; loss: Dec; expenses: Dec };
const blank = (): Parts => ({ income: ZERO, cost: ZERO, loss: ZERO, expenses: ZERO });
const profitOf = (p: Parts) => p.income.minus(p.cost).minus(p.loss).minus(p.expenses);
const show = (p: Parts) => ({ income: fixed(p.income, 3), cost: fixed(p.cost, 3), loss: fixed(p.loss, 3), expenses: fixed(p.expenses, 3), profit: fixed(profitOf(p), 3) });

export async function profitByNode(client: Client, p: Period, kind: NodeKind, o: { note?: boolean } = {}): Promise<ByNode> {
  const entry = { occurredOn: { gte: dayToDate(p.from), lte: dayToDate(p.to) } };
  const storeCountry = new Map((await client.storeMirror.findMany({ select: { id: true, countryId: true } })).map((s) => [s.id, s.countryId]));

  // the whole period, node or no node
  const sumOf = async (account: string[], waste?: boolean) =>
    num((await client.journalLine.aggregate({ where: { account: { in: account }, entry: waste === undefined ? entry : { ...entry, docType: waste ? WASTE_DOC : { not: WASTE_DOC } } }, _sum: { amountBase: true } }))._sum.amountBase);
  // goods taken out as «مصروف» (samples, gifts) are waste at cost: they count as a loss on their product, not as an expense to split (owner, 26/12)
  const all: Parts = {
    income: (await sumOf(['INCOME_SALES', 'INCOME_OTHER'])).negated(),
    cost: await sumOf(['COGS']),
    loss: (await sumOf(['LOSS_DAMAGE'])).plus(await sumOf(['EXPENSE'], true)),
    expenses: await sumOf(['EXPENSE'], false),
  };

  const by = new Map<string, Parts>();
  const slot = (id: string | null) => {
    const k = id ?? UNASSIGNED;
    if (!by.has(k)) by.set(k, blank());
    return by.get(k)!;
  };

  const g = await client.journalLine.groupBy({
    by: ['account', 'storeId', 'itemId', 'countryId'],
    where: { account: { in: ['INCOME_SALES', 'INCOME_OTHER', 'COGS', 'LOSS_DAMAGE'] }, entry },
    _sum: { amountBase: true },
  });
  for (const r of g) {
    const id = kind === 'ITEM' ? r.itemId : kind === 'STORE' ? r.storeId : r.countryId ?? (r.storeId ? storeCountry.get(r.storeId) ?? null : null);
    if (id === null) continue; // nothing to carry: it stays in the all-up figure and shows as «غير موزّع»
    const v = num(r._sum.amountBase);
    const s = slot(id);
    if (r.account === 'COGS') s.cost = s.cost.plus(v);
    else if (r.account === 'LOSS_DAMAGE') s.loss = s.loss.plus(v);
    else s.income = s.income.plus(v.negated());
  }
  const wasted = await client.journalLine.groupBy({ by: ['storeId', 'itemId', 'countryId'], where: { account: 'EXPENSE', entry: { ...entry, docType: WASTE_DOC } }, _sum: { amountBase: true } });
  for (const r of wasted) {
    const id = kind === 'ITEM' ? r.itemId : kind === 'STORE' ? r.storeId : r.countryId ?? (r.storeId ? storeCountry.get(r.storeId) ?? null : null);
    if (id === null) continue;
    const s = slot(id);
    s.loss = s.loss.plus(num(r._sum.amountBase));
  }

  // expenses of the period, not cancelled, as they reach this level
  const typed = await client.expense.findMany({ where: { occurredOn: { gte: dayToDate(p.from), lte: dayToDate(p.to) } }, select: { id: true, entryId: true } });
  const cancelled = new Set((await client.journalEntry.findMany({ where: { reversalOfId: { in: typed.map((e) => e.entryId) } }, select: { reversalOfId: true } })).map((r) => r.reversalOfId));
  const expenses = typed.filter((e) => !cancelled.has(e.entryId));
  if (expenses.length > 0) {
    const a = await client.expenseAllocation.groupBy({ by: ['nodeId'], where: { expenseId: { in: expenses.map((e) => e.id) }, level: kind }, _sum: { amountBase: true } });
    for (const r of a) {
      const s = slot(r.nodeId);
      s.expenses = s.expenses.plus(num(r._sum.amountBase));
    }
  }

  const ids = [...by.keys()].filter((k) => k !== UNASSIGNED);
  const names = new Map<string, string>();
  if (kind === 'ITEM') (await client.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).forEach((x) => names.set(x.id, x.name));
  else if (kind === 'STORE') (await client.storeMirror.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).forEach((x) => names.set(x.id, x.name));
  else (await client.country.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).forEach((x) => names.set(x.id, x.name));

  const rows: NodeProfit[] = ids
    .map((id) => ({ nodeId: id, name: names.get(id) ?? '—', ...show(by.get(id)!) }))
    .sort((x, y) => D(y.profit).comparedTo(D(x.profit)));

  const carried: Parts = {
    income: sum(ids.map((i) => by.get(i)!.income)),
    cost: sum(ids.map((i) => by.get(i)!.cost)),
    loss: sum(ids.map((i) => by.get(i)!.loss)),
    expenses: sum(ids.map((i) => by.get(i)!.expenses)),
  };
  const rest: Parts = { income: all.income.minus(carried.income), cost: all.cost.minus(carried.cost), loss: all.loss.minus(carried.loss), expenses: all.expenses.minus(carried.expenses) };
  const restZero = [rest.income, rest.cost, rest.loss, rest.expenses].every((x) => x.abs().lessThan(D('0.0005')));
  // `note: false` for a second call over the same period (the snapshot reads two kinds): the first one already said it
  const needsRate = o.note === false ? null : await unratedOf(client, { account: { in: ['INCOME_SALES', 'INCOME_OTHER', 'COGS', 'LOSS_DAMAGE', 'EXPENSE'] }, entry });
  return { period: p, kind, all: show(all), rows, rest: restZero ? null : show(rest), needsRate };
}

export function explainNode(r: NodeProfit): string[] {
  return [
    'ربح المتجر أو المنتج أو البلد = حصته من الإيراد − كلفة بضاعته اللي انباعت − خسارة وتلف − المصاريف اللي وصلته.',
    `${r.name}: ${r.income} − ${r.cost} − ${r.loss} − ${r.expenses} = ${r.profit}.`,
    'المصاريف العامة بتنزل عليه من فوق حسب الطريقة اللي انكتب فيها كل مصروف («وين بينزل هالمصروف» بشاشة المصاريف).',
  ];
}
