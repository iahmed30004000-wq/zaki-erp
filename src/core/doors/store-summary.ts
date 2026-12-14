/**
 * `GET /api/v1/store-summary` (02 §10.3): the store's net for a month with its formula in words — the order system's dashboard tile that replaces its own
 * «صافي الربح الحقيقي». The sales are the statements' net income, the cost is what the delivered pieces cost, the expenses are what the store carries after the split of
 * the levels above it. Marked an estimate until the owner's profit rule of S16 is the one answering.
 */
import type { PrismaClient } from '@prisma/client';
import { nodeCosts } from '../expenses/expenses';
import { D, ZERO, fixed } from '../money/decimal';
import { baseCurrency } from '../rates/rates';
import { isRated, needsRateSentence, noteOf } from '../ledger/unrated';

export interface StoreSummary { store_id: string; month: string; currency: string; income: string; cogs: string; expenses: string; net: string; formula: string; tag: 'real' | 'estimate' }

export async function storeSummary(client: PrismaClient, storeId: string, month: string): Promise<StoreSummary> {
  const from = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  // Expenses come from `nodeCosts` (allocations, written only with a rate), so they need no note here until Fix 1c lets an unrated expense be written.
  // Fix 1d: a line with no rate yet is left out of the sum and SAID in the formula (the published contract has no field for it) — never zero without a word, never a thrown error for the whole tile.
  const left: { currencyCode: string; lines: number }[] = [];
  const sum = async (account: string) => {
    const lines = await client.journalLine.findMany({ where: { account, storeId, entry: { occurredOn: { gte: from, lt: next } } }, select: { amountBase: true, currencyCode: true } });
    for (const l of lines) if (!isRated(l)) left.push({ currencyCode: l.currencyCode, lines: 1 });
    return lines.reduce((a, l) => (l.amountBase === null ? a : a.plus(l.amountBase)), ZERO);
  };
  const income = (await sum('INCOME_SALES')).negated();
  const cogs = await sum('COGS');
  const expenses = D((await nodeCosts(client, month)).get(`STORE:${storeId}`)?.total ?? '0');
  const net = income.minus(cogs).minus(expenses);
  const note = noteOf(left);
  const f = (d: ReturnType<typeof D>) => fixed(d, 2);
  return {
    store_id: storeId, month, currency: await baseCurrency(client), income: f(income), cogs: f(cogs), expenses: f(expenses), net: f(net), tag: 'estimate',
    formula: `صافي المتجر = المبيعات الصافية ${f(income)} − كلفة البضاعة المسلّمة ${f(cogs)} − المصاريف ${f(expenses)} = ${f(net)}${note ? `. ${needsRateSentence(note)}` : ''}`,
  };
}
