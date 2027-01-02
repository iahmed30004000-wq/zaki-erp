/**
 * «أرقام نظام الطلبات» (owner, 1/1/2027): what the order system's own screens say, read live and SHOWN here.
 *
 * NOT ONE OF THESE FIGURES IS OURS. Nothing here writes: no row, no ledger line, nothing in capital or profit. The history of the order system stays there
 * (docs/plan/05 §1), and a wallet opens here once, by a count, on its own day. So a figure on this screen can never be counted twice.
 *
 * The last good answer is kept in memory for half a minute (so moving between the tabs is one question), and longer only to show «آخر أرقام وصلت» with
 * its time when the order system does not answer. A refusal (no key, no right, no such door) is never covered by an old answer.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../../money/decimal';
import { baseCurrency, rateFor } from '../../rates/rates';
import { OMS } from '../contract';
import { type Conn, type Fetcher, LinkError, connOf, omsGet, readEnvelope } from '../oms-client';

type Client = PrismaClient | Prisma.TransactionClient;

/** Why there is nothing to show; each has its own sentence and its own fix on the screen. */
export type FiguresProblem =
  | 'NOT_LINKED'
  /** The order system that answers does not have this door yet. */
  | 'OLD_DOOR'
  /** The key works, but it was made before this right existed. */
  | 'KEY_LACKS'
  /** The key is refused altogether (expired, stopped, mistyped). */
  | 'KEY_REFUSED'
  | 'UNKNOWN_ID'
  | 'NO_ANSWER';

export type Answer<T> =
  | { ok: true; data: T; /** When the order system answered this. */ at: Date; /** An older answer, because it does not answer now. */ old: boolean }
  | { ok: false; problem: FiguresProblem };

export interface FigStore { id: string; name: string; currency: string }
export interface FigWallet { id: string; name: string; currency: string; storeId: string | null; active: boolean; opening: string; in: string; out: string; balance: string; movements: number }
export interface Books { stores: FigStore[]; wallets: FigWallet[] }

export interface Money { revenue: string; goodsCost: string; shipping: string; commissions: string; expenses: string; net: string }
export interface StoreBooks {
  store: FigStore;
  /** The day its profit starts counting; null = from the beginning. */
  since: string | null;
  orders: { total: number; confirmed: number; delivered: number };
  profit: Money;
  /** Oldest first. */
  months: (Money & { month: string; delivered: number })[];
  expenseTypes: { code: string; label: string; amount: string; count: number }[];
  partners: { split: boolean; uncounted: number; rows: { id: string; name: string; share: string; active: boolean; draws: string; entitlement: string | null; balance: string | null }[] };
  goods: { inWarehouse: number; onRoad: number; valueInWarehouse: string; valueOnRoad: string; rows: { id: string; name: string; sku: string | null; inWarehouse: number; reserved: number; onRoad: number; cost: string }[] };
}
export interface Movements {
  wallet: { id: string; name: string; currency: string };
  rows: { id: string; out: boolean; amount: string; label: string; at: string; reversed: boolean; isReversal: boolean }[];
  next: string | null;
}

/* ── reading the answer: every field is checked, because a screen of money must not print «undefined» ── */

const bad = (): never => { throw new LinkError('BAD_ANSWER', 'الجواب مش على شكل العقد'); };
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : bad());
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : bad());
const str = (v: unknown): string => (typeof v === 'string' && v.length > 0 ? v : bad());
const strOrNull = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : str(v));
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : bad());
const flag = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());
const dec = (v: unknown): string => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? v : bad());
const decOrNull = (v: unknown): string | null => (v === null ? null : dec(v));
const moneyOf = (o: Obj): Money => ({ revenue: dec(o.revenue), goodsCost: dec(o.goods_cost), shipping: dec(o.shipping), commissions: dec(o.commissions), expenses: dec(o.expenses), net: dec(o.net) });
const storeOf = (o: Obj): FigStore => ({ id: str(o.id), name: str(o.name), currency: str(o.currency) });

export function parseBooks(d: Obj): Books {
  return {
    stores: list(d.stores).map(storeOf),
    wallets: list(d.wallets).map((w) => ({
      id: str(w.id), name: str(w.name), currency: str(w.currency), storeId: strOrNull(w.store_id), active: flag(w.is_active),
      opening: dec(w.opening), in: dec(w.in), out: dec(w.out), balance: dec(w.balance), movements: int(w.movements),
    })),
  };
}

export function parseStoreBooks(d: Obj): StoreBooks {
  const orders = obj(d.orders);
  const partners = obj(d.partners);
  const goods = obj(d.goods);
  return {
    store: storeOf(obj(d.store)),
    since: strOrNull(d.since),
    orders: { total: int(orders.total), confirmed: int(orders.confirmed), delivered: int(orders.delivered) },
    profit: moneyOf(obj(d.profit)),
    months: list(d.months).map((m) => ({ month: str(m.month), delivered: int(m.delivered), ...moneyOf(m) })),
    expenseTypes: list(d.expense_types).map((t) => ({ code: str(t.code), label: str(t.label), amount: dec(t.amount), count: int(t.count) })),
    partners: {
      split: flag(partners.split),
      uncounted: int(partners.uncounted),
      rows: list(partners.rows).map((p) => ({ id: str(p.id), name: str(p.name), share: dec(p.share_percent), active: flag(p.is_active), draws: dec(p.draws), entitlement: decOrNull(p.entitlement), balance: decOrNull(p.balance) })),
    },
    goods: {
      inWarehouse: int(goods.pieces_in_warehouse), onRoad: int(goods.pieces_on_road), valueInWarehouse: dec(goods.value_in_warehouse), valueOnRoad: dec(goods.value_on_road),
      rows: list(goods.rows).map((g) => ({ id: str(g.product_id), name: str(g.name), sku: strOrNull(g.sku), inWarehouse: int(g.in_warehouse), reserved: int(g.reserved), onRoad: int(g.on_road), cost: dec(g.cost) })),
    },
  };
}

export function parseMovements(d: Obj): Movements {
  const w = obj(d.wallet);
  return {
    wallet: { id: str(w.id), name: str(w.name), currency: str(w.currency) },
    rows: list(d.movements).map((m) => ({ id: str(m.id), out: m.direction === 'OUT' ? true : m.direction === 'IN' ? false : bad(), amount: dec(m.amount), label: str(m.label), at: str(m.at), reversed: flag(m.reversed), isReversal: flag(m.is_reversal) })),
    next: strOrNull(d.next_after),
  };
}

/* ── asking ── */

const FRESH_MS = 30_000;
const KEPT_MS = 12 * 3_600_000;
const KEPT_MAX = 200;
const kept = new Map<string, { at: Date; readAt: number; data: unknown }>();
/** Forget every kept answer (the tests; nothing else needs it). */
export const forgetFigures = () => kept.clear();

/** The code of a refusal, whichever way the other side wraps it: `{error:{code}}` or `{code}`. */
function codeOf(body: unknown): string | null {
  const b = body as { code?: unknown; error?: { code?: unknown } } | null;
  const c = b?.error?.code ?? b?.code;
  return typeof c === 'string' ? c : null;
}

export function problemOf(e: unknown): FiguresProblem {
  if (!(e instanceof LinkError)) return 'NO_ANSWER';
  if (e.code === 'NOT_LINKED') return 'NOT_LINKED';
  if (e.code === 'DOOR_MISSING') return 'OLD_DOOR';
  const code = codeOf(e.body);
  // a door that is not there answers a page, not a refusal: no code in it
  if (e.status === 404) return code === 'NOT_FOUND' ? 'UNKNOWN_ID' : 'OLD_DOOR';
  if (e.status === 403) return 'KEY_LACKS';
  if (e.status === 401) return 'KEY_REFUSED';
  if (e.status === 400) return 'UNKNOWN_ID';
  return 'NO_ANSWER';
}

async function ask<T>(conn: Conn | null, path: string, params: Record<string, string>, parse: (d: Obj) => T, now: Date, fetcher: Fetcher): Promise<Answer<T>> {
  if (!conn) return { ok: false, problem: 'NOT_LINKED' };
  const key = [conn.baseUrl, path, ...Object.entries(params).flat()].join('|');
  const had = kept.get(key);
  const age = had ? now.getTime() - had.readAt : Infinity;
  if (had && age >= 0 && age < FRESH_MS) return { ok: true, data: had.data as T, at: had.at, old: false };
  try {
    const { json } = await omsGet(conn, path, params, fetcher);
    const data = parse(readEnvelope(json));
    const said = new Date(String((json as { generated_at?: unknown }).generated_at));
    const at = Number.isNaN(said.getTime()) ? now : said;
    kept.delete(key);
    kept.set(key, { at, readAt: now.getTime(), data });
    if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
    return { ok: true, data, at, old: false };
  } catch (e) {
    const problem = problemOf(e);
    if (problem === 'NO_ANSWER' && had && age < KEPT_MS) return { ok: true, data: had.data as T, at: had.at, old: true };
    return { ok: false, problem };
  }
}

const PATH = '/api/v1/erp/books';

export async function omsBooks(client: Client, now = new Date(), fetcher: Fetcher = fetch): Promise<Answer<Books>> {
  return ask(await connOf(client, OMS), PATH, {}, parseBooks, now, fetcher);
}
export async function omsStoreBooks(client: Client, storeId: string, now = new Date(), fetcher: Fetcher = fetch): Promise<Answer<StoreBooks>> {
  return ask(await connOf(client, OMS), PATH, { store_id: storeId }, parseStoreBooks, now, fetcher);
}
export async function omsMovements(client: Client, walletId: string, after: string, now = new Date(), fetcher: Fetcher = fetch): Promise<Answer<Movements>> {
  return ask(await connOf(client, OMS), `${PATH}/movements`, { wallet_id: walletId, after }, parseMovements, now, fetcher);
}

/* ── the wallets added up, in today's rates ── */

export interface WalletsTotal {
  base: string;
  /** The wallets whose currency has a rate today, in the base currency. */
  total: string;
  /** Each currency's own sum, biggest in the base currency first; `inBase` is null when it has no rate (and it is not in the total). */
  currencies: { code: string; amount: string; inBase: string | null }[];
}

export async function walletsTotal(client: Client, wallets: readonly FigWallet[], day: string): Promise<WalletsTotal> {
  const base = await baseCurrency(client);
  const sums = new Map<string, Dec>();
  for (const w of wallets) sums.set(w.currency, (sums.get(w.currency) ?? ZERO).plus(D(w.balance)));
  const rows = await Promise.all(
    [...sums].map(async ([code, amount]) => {
      const r = await rateFor(client, day, code);
      return { code, amount, inBase: r ? amount.times(r.rate) : null };
    })
  );
  rows.sort((a, b) => (a.inBase && b.inBase ? b.inBase.abs().comparedTo(a.inBase.abs()) : a.inBase ? -1 : b.inBase ? 1 : a.code < b.code ? -1 : 1));
  return {
    base,
    total: fixed(rows.reduce((t, r) => (r.inBase ? t.plus(r.inBase) : t), ZERO), 2),
    currencies: rows.map((r) => ({ code: r.code, amount: fixed(r.amount, 3), inBase: r.inBase ? fixed(r.inBase, 2) : null })),
  };
}
