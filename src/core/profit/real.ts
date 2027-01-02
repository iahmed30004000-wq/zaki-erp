/**
 * CASH PROFIT and REAL PROFIT of a period (02 §7), both from the ledger lines of that period at the rate frozen on each line (= each day's rate):
 *
 *   ربح الكاش      = what came into the wallets − what went out, leaving out the entries that touch the owners' equity (opening counts, partner draws and
 *                    injections). A transfer between wallets and a top-up of an ad account net to what they cost (the commission, the exchange gap): nothing else of
 *                    them is profit. The exchange gap itself is added back — it is shown on its own, never inside profit.
 *   فرق المخزون    = the change of goods in the period: finished + materials + قيد التجميع + بالطريق + المشحون (goods shipped and not yet paid for are out of stock
 *                    until the money comes — they come back as cash, or as a receivable)
 *   فرق المستحقات  = the change of what couriers and others owe us
 *   الربح الحقيقي  = ربح الكاش + فرق المخزون + فرق المستحقات
 *
 * The same figure is also read the other way round — minus every income, cost of goods, expense and loss line of the period (and the shipped goods) — and the two
 * must agree to the last digit: `check` carries both, and the nightly job fails loudly when they do not.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { addNotes, needsRateSentence, type UnratedNote, unratedOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { dayToDate } from '../rates/rates';

type Client = PrismaClient | Prisma.TransactionClient;

export interface Period {
  from: string;
  to: string;
}

export interface RealProfit {
  period: Period;
  cash: string;
  stockDelta: string;
  receivablesDelta: string;
  real: string;
  /** Exchange gaps of the period — outside profit, shown on their own. */
  fx: string;
  /** The same real profit read from the income side; equal to `real` unless the books are broken. */
  check: { fromLines: string; agrees: boolean };
  /** Fix 1d: lines of the period with no rate, which no figure above could count. */
  needsRate: UnratedNote | null;
}

export const EQUITY = ['EQUITY_OPENING', 'EQUITY_PARTNER'];
const STOCKISH = ['STOCK_FINISHED', 'STOCK_MATERIALS', 'WIP', 'TRANSIT'];
const RECEIVABLES = ['RECEIVABLE_COURIER', 'RECEIVABLE_COMPENSATION'];
export const RESULT = ['INCOME_SALES', 'INCOME_OTHER', 'COGS', 'EXPENSE', 'LOSS_DAMAGE', 'SHIPPED_OUT'];

const entryIn = (p: Period, noEquity: boolean): Prisma.JournalEntryWhereInput => ({
  occurredOn: { gte: dayToDate(p.from), lte: dayToDate(p.to) },
  ...(noEquity ? { lines: { none: { account: { in: EQUITY } } } } : {}),
});

async function total(client: Client, accounts: string[], p: Period, noEquity: boolean): Promise<Dec> {
  const r = await client.journalLine.aggregate({ where: { account: { in: accounts }, entry: entryIn(p, noEquity) }, _sum: { amountBase: true } });
  return r._sum.amountBase ? D(r._sum.amountBase) : ZERO;
}

export async function cashProfit(client: Client, p: Period): Promise<Dec> {
  return (await total(client, ['WALLET'], p, true)).plus(await total(client, ['FX_DIFF'], p, true));
}

export async function realProfit(client: Client, p: Period): Promise<RealProfit> {
  const cash = await cashProfit(client, p);
  const stock = await total(client, STOCKISH, p, true);
  const recv = await total(client, RECEIVABLES, p, true);
  const real = cash.plus(stock).plus(recv);
  const fromLines = (await total(client, RESULT, p, true)).negated();
  // the same entries the figures read: the profit sums leave out entries touching the owners' equity, the exchange gap reads them all
  const needsRate = addNotes(
    await unratedOf(client, { account: { in: [...STOCKISH, ...RECEIVABLES, ...RESULT, 'WALLET'] }, entry: entryIn(p, true) }),
    await unratedOf(client, { account: 'FX_DIFF', entry: entryIn(p, true) }),
    await unratedOf(client, { account: 'FX_DIFF', entry: { ...entryIn(p, false), lines: { some: { account: { in: EQUITY } } } } }), // the exchange gap also reads the equity entries; only those are new here
  );
  return {
    period: p,
    cash: fixed(cash, 3),
    stockDelta: fixed(stock, 3),
    receivablesDelta: fixed(recv, 3),
    real: fixed(real, 3),
    fx: fixed((await total(client, ['FX_DIFF'], p, false)).negated(), 3),
    check: { fromLines: fixed(fromLines, 3), agrees: fromLines.minus(real).abs().lessThan(D('0.0005')) },
    needsRate,
  };
}

/** The real profit since the very first entry — what the partners' entitlements read (02 §5.9). */
export async function profitSinceLaunch(client: Client, today: string): Promise<RealProfit> {
  return realProfit(client, { from: '1970-01-01', to: today });
}

export function explainProfit(r: RealProfit): string[] {
  const steps = [
    'ربح الكاش = اللي دخل المحافظ − اللي طلع منها بالمدة. تحويلات المحافظ وشحن الإعلانات وسحوبات الشركاء ما بتنحسب ربح، بس عمولتها بتنقص.',
    `فرق المخزون = بضاعة آخر المدة − بضاعة أول المدة. البضاعة المشحونة وما رجعت مصاريها بتنقص لحد ما تنقبض.`,
    'فرق المستحقات = اللي علينا لنا آخر المدة − أوله.',
    `الربح الحقيقي = ${r.cash} + (${r.stockDelta}) + (${r.receivablesDelta}) = ${r.real}.`,
  ];
  if (!D(r.fx).isZero()) steps.push(`فرق الصرف بالمدة ${r.fx} — لحاله، ما دخل بالربح.`);
  if (r.needsRate) steps.push(`${needsRateSentence(r.needsRate)}. اكتب سعر الصرف من «أسعار الصرف» وبتنحسب.`);
  if (!r.check.agrees) steps.push(`تنبيه: لما انقرى من جهة الإيراد والمصاريف طلع ${r.check.fromLines} — الدفاتر ما بتسكّر.`);
  return steps;
}
