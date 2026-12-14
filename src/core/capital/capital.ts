/**
 * CAPITAL (02 §7) — one figure, read from the one ledger, never stored as a second truth:
 *
 *   رأس المال = المحافظ + بضاعة جاهزة + مواد وإكسسوارات + قيد التجميع + بالطريق بين المخازن + المستحقات
 *
 * Wallets and receivables of another currency are converted at the rate of the day shown (a day with no rate for a currency falls back to the
 * rate frozen on its lines and says so — never a guess); goods are in the base currency at their cost. Two lines sit UNDER it and are not added:
 * goods shipped and not yet paid for (SHIPPED_OUT, at cost) and delivered orders whose statement has not come (from the order system's facts).
 * Filters: الكل · بلد (a wallet counts in its home country, goods in their warehouse's country) · مخزن (goods only).
 * Every function returns the numbers AND the words of «كيف انحسب؟» from the same pass, so the sentence can never disagree with the figure.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AccountCode } from '../ledger/accounts';
import { mergeNotes, needsRateSentence, noteOf, type UnratedNote, unratedOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { baseCurrency, dayToDate, rateFor, todayOf } from '../rates/rates';

type Client = PrismaClient | Prisma.TransactionClient;

export type RowKey = 'wallets' | 'finished' | 'materials' | 'wip' | 'transit' | 'receivables';

export const ROW_DEFS: { key: RowKey; label: string; accounts: AccountCode[] }[] = [
  { key: 'wallets', label: 'المحافظ', accounts: ['WALLET'] },
  { key: 'finished', label: 'بضاعة جاهزة', accounts: ['STOCK_FINISHED'] },
  { key: 'materials', label: 'مواد وإكسسوارات', accounts: ['STOCK_MATERIALS'] },
  { key: 'wip', label: 'قيد التجميع', accounts: ['WIP'] },
  { key: 'transit', label: 'بالطريق بين المخازن', accounts: ['TRANSIT'] },
  { key: 'receivables', label: 'المستحقات', accounts: ['RECEIVABLE_COURIER', 'RECEIVABLE_COMPENSATION'] },
];
const STOCK_KEYS: RowKey[] = ['finished', 'materials', 'wip', 'transit'];
export const STOCK_ACCOUNTS: AccountCode[] = ['STOCK_FINISHED', 'STOCK_MATERIALS', 'WIP', 'TRANSIT'];
export const RECEIVABLE_ACCOUNTS: AccountCode[] = ['RECEIVABLE_COURIER', 'RECEIVABLE_COMPENSATION'];

export interface CapitalFilter {
  countryId?: string;
  warehouseId?: string;
  /** The day shown; today when omitted. */
  day?: string;
}

export interface CapitalRow {
  key: RowKey;
  label: string;
  /** At the day's rates (base currency). */
  amount: string;
  /** At the rates frozen on the lines — what the nightly proof compares. */
  ledger: string;
  /** How many wallets / batches' warehouses / receivables stand behind it. */
  count: number;
}

export interface CapitalResult {
  day: string;
  base: string;
  filter: { countryId: string | null; warehouseId: string | null };
  total: string;
  ledgerTotal: string;
  rows: CapitalRow[];
  /** Under the sum, grey. `null` when the filter cannot be applied to it (it is shown for الكل only). */
  outside: { shippedOut: string | null; deliveredNoStatement: { amount: string; orders: number } | null };
  /** Currencies that had no rate on the day: their rows use the frozen rate. */
  unrated: string[];
  /** Fix 1d: lines with no rate at all, which the figure could not count (stock lines, or a currency with no rate on the day). */
  needsRate: UnratedNote | null;
}

const dateLte = (day: string) => ({ entry: { occurredOn: { lte: dayToDate(day) } } });
const num = (v: Prisma.Decimal | null | undefined): Dec => (v ? D(v) : ZERO);

/** The wallets and warehouses a filter lets through. `null` means «no limit». */
async function scope(client: Client, f: CapitalFilter): Promise<{ wallets: string[] | null; warehouses: string[] | null }> {
  if (f.warehouseId) return { wallets: [], warehouses: [f.warehouseId] };
  if (!f.countryId) return { wallets: null, warehouses: null };
  const [w, h] = await Promise.all([
    client.wallet.findMany({ where: { countryId: f.countryId }, select: { id: true } }),
    client.warehouse.findMany({ where: { countryId: f.countryId }, select: { id: true } }),
  ]);
  return { wallets: w.map((x) => x.id), warehouses: h.map((x) => x.id) };
}

/** The warehouse a transfer left from — goods on the road are still that warehouse's. */
export async function senders(client: Client, ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (want.length === 0) return new Map();
  return new Map((await client.transfer.findMany({ where: { id: { in: want } }, select: { id: true, fromWarehouseId: true } })).map((t) => [t.id, t.fromWarehouseId]));
}

async function storeCountries(client: Client): Promise<Map<string, string | null>> {
  const rows = await client.storeMirror.findMany({ select: { id: true, countryId: true } });
  return new Map(rows.map((r) => [r.id, r.countryId]));
}

export async function capitalOf(client: Client, f: CapitalFilter = {}): Promise<CapitalResult> {
  const day = f.day ?? (await todayOf(client));
  const base = await baseCurrency(client);
  const sc = await scope(client, f);
  const unrated = new Set<string>();
  const left: { currencyCode: string; lines: number }[] = [];
  const notes: (UnratedNote | null)[] = [];
  const rateCache = new Map<string, Dec | null>();
  const rate = async (code: string) => {
    if (!rateCache.has(code)) rateCache.set(code, (await rateFor(client, day, code))?.rate ?? null);
    return rateCache.get(code)!;
  };
  /** One group of lines in its own currency: at the day's rate, or at its frozen base when the day has none. */
  const convert = async (code: string, own: Dec, frozen: Dec): Promise<Dec> => {
    const r = await rate(code);
    if (r === null) {
      unrated.add(code);
      return frozen;
    }
    return own.times(r).toDecimalPlaces(6);
  };

  const amounts = new Map<RowKey, { at: Dec; ledger: Dec; count: number }>(ROW_DEFS.map((d) => [d.key, { at: ZERO, ledger: ZERO, count: 0 }]));

  // wallets
  if (sc.wallets === null || sc.wallets.length > 0) {
    const g = await client.journalLine.groupBy({
      by: ['walletId', 'currencyCode'],
      where: { account: 'WALLET', ...(sc.wallets ? { walletId: { in: sc.wallets } } : {}), ...dateLte(day) },
      _sum: { amount: true, amountBase: true },
      _count: { _all: true, amountBase: true },
    });
    const a = amounts.get('wallets')!;
    const seen = new Set<string>();
    for (const r of g) {
      a.at = a.at.plus(await convert(r.currencyCode, num(r._sum.amount), num(r._sum.amountBase)));
      if (r._count._all > r._count.amountBase && (await rate(r.currencyCode)) === null) left.push({ currencyCode: r.currencyCode, lines: r._count._all - r._count.amountBase });
      a.ledger = a.ledger.plus(num(r._sum.amountBase));
      if (r.walletId) seen.add(r.walletId);
    }
    a.count = seen.size;
  }

  // goods: base currency, by warehouse; goods on the road carry their transfer, and belong to the warehouse that sent them
  if (sc.warehouses === null || sc.warehouses.length > 0) {
    const stockWhere = { account: { in: STOCK_ACCOUNTS }, ...(sc.warehouses ? { OR: [{ warehouseId: { in: sc.warehouses } }, { account: 'TRANSIT', warehouseId: null }] } : {}), ...dateLte(day) };
    notes.push(await unratedOf(client, stockWhere));
    const g = await client.journalLine.groupBy({
      by: ['account', 'warehouseId', 'transferId'],
      where: stockWhere,
      _sum: { amountBase: true },
    });
    const sender = await senders(client, g.map((r) => r.transferId));
    const seen = new Map<RowKey, Set<string>>();
    for (const r of g) {
      const def = ROW_DEFS.find((d) => (d.accounts as string[]).includes(r.account));
      if (!def) continue;
      const home = r.warehouseId ?? (r.transferId ? sender.get(r.transferId) ?? null : null);
      if (sc.warehouses && (!home || !sc.warehouses.includes(home))) continue;
      const a = amounts.get(def.key)!;
      a.at = a.at.plus(num(r._sum.amountBase));
      a.ledger = a.ledger.plus(num(r._sum.amountBase));
      (seen.get(def.key) ?? seen.set(def.key, new Set()).get(def.key)!).add(home ?? '-');
    }
    for (const k of STOCK_KEYS) amounts.get(k)!.count = seen.get(k)?.size ?? 0;
  }

  // receivables: the country of a line is its own, else its store's
  if (!f.warehouseId) {
    const sCountry = await storeCountries(client);
    const g = await client.journalLine.groupBy({
      by: ['currencyCode', 'countryId', 'storeId', 'receivableId'],
      where: { account: { in: RECEIVABLE_ACCOUNTS }, ...dateLte(day) },
      _sum: { amount: true, amountBase: true },
      _count: { _all: true, amountBase: true },
    });
    const a = amounts.get('receivables')!;
    const seen = new Set<string>();
    for (const r of g) {
      const country = r.countryId ?? (r.storeId ? sCountry.get(r.storeId) ?? null : null);
      if (f.countryId && country !== f.countryId) continue;
      const own = num(r._sum.amount);
      if (own.isZero() && num(r._sum.amountBase).isZero()) continue;
      a.at = a.at.plus(await convert(r.currencyCode, own, num(r._sum.amountBase)));
      if (r._count._all > r._count.amountBase && (await rate(r.currencyCode)) === null) left.push({ currencyCode: r.currencyCode, lines: r._count._all - r._count.amountBase });
      a.ledger = a.ledger.plus(num(r._sum.amountBase));
      if (r.receivableId) seen.add(r.receivableId);
    }
    a.count = seen.size;
  }

  const rows: CapitalRow[] = ROW_DEFS.map((d) => {
    const a = amounts.get(d.key)!;
    return { key: d.key, label: d.label, amount: fixed(a.at, 3), ledger: fixed(a.ledger, 6), count: a.count };
  });
  const total = sum([...amounts.values()].map((a) => a.at));
  const ledgerTotal = sum([...amounts.values()].map((a) => a.ledger));

  // the two grey lines
  const unfiltered = !f.countryId && !f.warehouseId;
  let shippedOut: string | null = null;
  if (unfiltered) {
    notes.push(await unratedOf(client, { account: 'SHIPPED_OUT', ...dateLte(day) }));
    const s = await client.journalLine.aggregate({ where: { account: 'SHIPPED_OUT', ...dateLte(day) }, _sum: { amountBase: true } });
    shippedOut = fixed(num(s._sum.amountBase), 3);
  }
  const delivered = f.warehouseId ? null : await deliveredNoStatement(client, day, f.countryId ?? null, rate);

  return {
    day,
    base,
    filter: { countryId: f.countryId ?? null, warehouseId: f.warehouseId ?? null },
    total: fixed(total, 3),
    ledgerTotal: fixed(ledgerTotal, 6),
    rows,
    outside: { shippedOut, deliveredNoStatement: delivered },
    unrated: [...unrated].sort(),
    needsRate: mergeNotes(noteOf(left), ...notes),
  };
}

/** Orders the counter says were delivered, on no statement yet: what we expect to collect (before the courier's fee), from the order system's facts. */
async function deliveredNoStatement(client: Client, day: string, countryId: string | null, rate: (code: string) => Promise<Dec | null>): Promise<{ amount: string; orders: number }> {
  const orders = await client.orderRef.findMany({
    where: {
      total: { not: null },
      lots: { some: { state: 'DELIVERED' } },
      ...(countryId ? { countryId } : {}),
      createdAt: { lte: new Date(`${day}T23:59:59.999Z`) },
    },
    select: { id: true, total: true, currencyCode: true },
  });
  if (orders.length === 0) return { amount: '0.000', orders: 0 };
  const onStatement = new Set((await client.statementOrder.findMany({ where: { omsOrderId: { in: orders.map((o) => o.id) } }, select: { omsOrderId: true } })).map((s) => s.omsOrderId));
  let amount: Dec = ZERO;
  let n = 0;
  for (const o of orders) {
    if (onStatement.has(o.id)) continue;
    const r = o.currencyCode ? await rate(o.currencyCode) : null;
    if (r === null) continue; // no rate for its currency: left out rather than guessed
    amount = amount.plus(D(o.total!).times(r));
    n++;
  }
  return { amount: fixed(amount, 3), orders: n };
}

/** «كيف انحسب؟» for the capital figure: the formula in words, then the numbers put in. */
export function explainCapital(c: CapitalResult): string[] {
  const by = Object.fromEntries(c.rows.map((r) => [r.key, r]));
  const steps = [
    'رأس المال = المحافظ + البضاعة الجاهزة + المواد والإكسسوارات + قيد التجميع + اللي بالطريق بين المخازن + المستحقات.',
    `المحافظ: رصيد ${by.wallets!.count} محفظة، اللي بعملة غير الأساس محوّل بسعر صرف يوم ${c.day} = ${by.wallets!.amount}.`,
    `البضاعة والمواد: كل دفعة بسعر تكلفتها هي (مش متوسط): جاهزة ${by.finished!.amount}، مواد ${by.materials!.amount}، قيد التجميع ${by.wip!.amount}، بالطريق ${by.transit!.amount}.`,
    `المستحقات: اللي على شركات الشحن واللي ننتظر تعويضه = ${by.receivables!.amount}.`,
    `المجموع: ${c.rows.map((r) => r.amount).join(' + ')} = ${c.total}.`,
  ];
  if (c.needsRate) steps.push(`${needsRateSentence(c.needsRate)}. اكتب سعر الصرف من «أسعار الصرف» وبتنحسب.`);
  if (c.unrated.length > 0) steps.push(`ما في سعر صرف يوم ${c.day} لـ ${c.unrated.join('، ')}: انحسبت بالسعر اللي انكتبت فيه قيودها.`);
  if (c.outside.shippedOut !== null || c.outside.deliveredNoStatement !== null) steps.push('السطرين الرماديين تحت الرقم ما بينضافوا عليه.');
  return steps;
}
