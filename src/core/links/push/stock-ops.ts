/**
 * What the ERP tells the counter of the order system about stock (02 §3.3 and §3.6).
 *
 *  - Receipts and corrections that ADD units (a purchase, an assembly output, a transfer arrival, an opening, a count surplus) are posted in the ERP
 *    first and queued here for the outbox, in the same transaction: the order system sees less than reality for a second, never more.
 *  - Documents that TAKE sellable units away (a transfer out, a damage, a count shortage, a sellable item pulled into assembly) are two-step: the ISSUE goes
 *    first, with the document's own idempotency key, and the document is written only on `200`. A `409` shows «المتاح بالمتجر … فقط». With no answer the
 *    document waits («بانتظار العدّاد») and is tried again, with the same key, so a crash between the two steps heals itself.
 *
 * A unit is «sellable» when its item is tied to a product of the order system. Nothing here runs unless `links.oms.pushCounters` is on for the link.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { type Dec, fixed } from '../../money/decimal';
import { getSetting } from '../../settings/settings';
import { StockError } from '../../stock/errors';
import { OMS } from '../contract';
import { LinkError, connOf, omsSend } from '../oms-client';
import { enqueue } from '../outbox';

type Client = PrismaClient | Prisma.TransactionClient;

/**
 * Whether the link to the order system is on at all. The LINKS (which item a product is, which warehouses serve a store) are a
 * mapping the order system keeps as a mirror: they change no stock, order or amount, and «جهّز العدّاد» there needs them before a
 * country can watch. So they go whenever the link is on, not only while the stock pushers are (they once waited for those, and
 * against the real order system that meant never).
 */
export async function linkOn(client: Client): Promise<boolean> {
  const link = await client.systemLink.findUnique({ where: { code: OMS }, select: { enabled: true } });
  return !!link?.enabled;
}

/** Whether the pushers of stock are on for the link (`auto` = on for the stand-in only). */
export async function counterOn(client: Client): Promise<boolean> {
  const link = await client.systemLink.findUnique({ where: { code: OMS }, select: { enabled: true, standIn: true } });
  if (!link?.enabled) return false;
  const mode: string = await getSetting(client, 'links.oms.pushCounters');
  return mode === 'on' || (mode === 'auto' && link.standIn);
}

export interface StockOp {
  warehouseId: string;
  itemId: string;
  /** Null for an item without colours or sizes. */
  variantId: string | null;
  /** Whole pieces (positive); a count's CORRECT is signed. */
  qty: Dec;
}

const whole = (q: Dec): number => Number.parseInt(fixed(q, 0), 10);
const keyOf = (o: Pick<StockOp, 'warehouseId' | 'itemId' | 'variantId'>) => `${o.warehouseId}:${o.itemId}:${o.variantId ?? ''}`;

/** The ops whose item is tied to a product of the order system; the rest never reach the counter. Same row twice adds up. */
export async function sellableOps(client: Client, ops: StockOp[]): Promise<StockOp[]> {
  if (ops.length === 0) return [];
  const linked = new Set((await client.productLink.findMany({ where: { itemId: { in: [...new Set(ops.map((o) => o.itemId))] } }, select: { itemId: true } })).map((l) => l.itemId));
  const sum = new Map<string, StockOp>();
  for (const o of ops) {
    if (!linked.has(o.itemId) || whole(o.qty) === 0) continue;
    const k = keyOf(o);
    const prev = sum.get(k);
    sum.set(k, prev ? { ...prev, qty: prev.qty.plus(o.qty) } : { ...o });
  }
  return [...sum.values()].filter((o) => whole(o.qty) !== 0);
}

export interface DocRef { type: string; id: string; number: string }

const opBody = (op: 'RECEIPT' | 'ISSUE' | 'CORRECT', o: StockOp, doc: DocRef) => ({
  op, warehouse_id: o.warehouseId, item_key: o.itemId, variant_key: o.variantId ?? '', qty: whole(o.qty), doc: { type: doc.type, id: doc.id, number: doc.number },
});

/**
 * Units that entered: one message per warehouse, item and colour, in the transaction of the document. Messages of one row keep their order.
 * `idKey` makes the message's key stable, so a document that is written twice (a replay) queues once.
 */
export async function queueStockIn(client: Client, p: { op: 'RECEIPT' | 'CORRECT'; ops: StockOp[]; doc: DocRef; idKey: string }): Promise<number> {
  if (!(await counterOn(client))) return 0;
  const ops = await sellableOps(client, p.ops);
  for (const o of ops) {
    await enqueue(client, {
      target: OMS, method: 'POST', path: 'api/v1/erp/stock/apply', orderingKey: `stock:${keyOf(o)}`, key: `${p.op.toLowerCase()}:${p.idKey}:${keyOf(o)}`,
      body: { ops: [opBody(p.op, o, p.doc)] },
    });
  }
  return ops.length;
}

/* ── the two-step ISSUE ── */

/** The document is not written: the order system said there is not enough. */
export class CounterRefused extends StockError {
  constructor(message: string) {
    super('NOT_ENOUGH', message);
    this.name = 'CounterRefused';
  }
}

/** The order system did not answer: the document waits for the counter and is tried again by itself. */
export class CounterWaiting extends StockError {
  constructor() {
    super('NOT_ALLOWED', 'بانتظار العدّاد — مدير الطلبات ما ردّ. الطلب انحفظ وبينتنفّذ لحاله أول ما يرجع الاتصال');
    this.name = 'CounterWaiting';
  }
}

interface Scope {
  key: string;
  /** Inner documents of a bigger one (a count's damage) do not ask the counter again: the outer document asked for all of them at once. */
  skip: boolean;
}
const scope = new AsyncLocalStorage<Scope>();

/** Runs `fn` as part of a document whose ISSUE has been asked for already. */
export const withoutGate = <T>(fn: () => Promise<T>): Promise<T> => scope.run({ key: scope.getStore()?.key ?? randomUUID(), skip: true }, fn);

/** Sends what is queued for one row of the counter, oldest first, so a later message never lands before an earlier one. */
async function flushRow(client: Client, conn: NonNullable<Awaited<ReturnType<typeof connOf>>>, orderingKey: string, fetcher: typeof fetch): Promise<void> {
  const queued = await client.outbox.findMany({ where: { target: OMS, status: 'PENDING', orderingKey }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  for (const m of queued) {
    await omsSend(conn, m.method as 'POST' | 'PUT', m.path, m.body, m.key, fetcher);
    await client.outbox.update({ where: { id: m.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), lastError: null, attempts: { increment: 1 } } });
  }
}

const sentenceOf = (rows: unknown): string => {
  const r = Array.isArray(rows) ? (rows[0] as { available?: number; reserved?: number } | undefined) : undefined;
  return `المتاح بالمتجر ${r?.available ?? 0} فقط — في ${r?.reserved ?? 0} محجوزة لطلبات مأكدة`;
};

/**
 * Asks the counter to take `ops` away, once, for the document being written. Call it at the END of the document's transaction, after every rule of the
 * ERP has passed: a `409` or a silence throws, and the transaction rolls back with nothing posted.
 */
export async function gateIssue(client: Client, p: { ops: StockOp[]; doc: DocRef; fetcher?: typeof fetch }): Promise<void> {
  const sc = scope.getStore();
  if (sc?.skip) return;
  if (!(await counterOn(client))) return;
  const ops = await sellableOps(client, p.ops);
  if (ops.length === 0) return;
  const conn = await connOf(client, OMS);
  if (!conn) throw new CounterWaiting();
  try {
    // an ISSUE never overtakes a receipt of the same row that is still waiting in the outbox: those go first, oldest first
    for (const o of ops) await flushRow(client, conn, `stock:${keyOf(o)}`, p.fetcher ?? fetch);
    const ans = await omsSend(conn, 'POST', 'api/v1/erp/stock/apply', { ops: ops.map((o) => opBody('ISSUE', o, p.doc)) }, sc?.key ?? `issue:${p.doc.type}:${p.doc.id}`, p.fetcher ?? fetch, [200, 409]);
    if (ans.status === 409) throw new CounterRefused(sentenceOf((ans.json as { rows?: unknown } | null)?.rows));
  } catch (e) {
    if (e instanceof CounterRefused) throw e;
    if (e instanceof LinkError) throw new CounterWaiting();
    throw e;
  }
}

/** The registry of what a waiting document does again (filled by `calls.ts`, so this file imports no document). */
const calls = new Map<string, (db: PrismaClient, args: never) => Promise<unknown>>();
export function registerCall<A>(name: string, fn: (db: PrismaClient, args: A) => Promise<unknown>): void {
  calls.set(name, fn as (db: PrismaClient, args: never) => Promise<unknown>);
}

export interface GateSpec<A> {
  call: string;
  args: A;
  docType: string;
  docId: string;
  number?: string | null;
}

const isRoot = (c: Client): c is PrismaClient => '$transaction' in c;

/**
 * The entry of a document that asks the counter. At the top (a connection, not a transaction) it remembers what to do again when the counter is silent or says
 * no; nested inside a bigger document it only runs.
 */
export async function withCounter<T, A>(client: Client, spec: GateSpec<A>, fn: () => Promise<T>): Promise<T> {
  const outer = scope.getStore();
  if (!isRoot(client)) return fn();
  const key = outer?.key ?? randomUUID();
  try {
    const out = await scope.run({ key, skip: outer?.skip ?? false }, fn);
    if (!outer?.skip) await client.counterWait.updateMany({ where: { status: { in: ['WAITING', 'REFUSED'] }, OR: [{ key }, { docType: spec.docType, docId: spec.docId }] }, data: { status: 'DONE', message: null } });
    return out;
  } catch (e) {
    if (e instanceof CounterWaiting || e instanceof CounterRefused) {
      const refused = e instanceof CounterRefused;
      const data = { status: refused ? 'REFUSED' : 'WAITING', message: e.message, call: spec.call, args: spec.args as unknown as Prisma.InputJsonValue, docType: spec.docType, docId: spec.docId, number: spec.number ?? null };
      await client.counterWait.upsert({ where: { key }, create: { key, ...data }, update: { ...data, attempts: { increment: 1 } } });
    }
    throw e;
  }
}

export interface RetryResult { tried: number; done: number; refused: number; waiting: number }

/** One round over the documents that wait for the counter: each is done again with its own key. */
export async function retryWaits(db: PrismaClient): Promise<RetryResult> {
  const out: RetryResult = { tried: 0, done: 0, refused: 0, waiting: 0 };
  if (!(await counterOn(db))) return out;
  const rows = await db.counterWait.findMany({ where: { status: 'WAITING' }, orderBy: { createdAt: 'asc' }, take: 50 });
  for (const w of rows) {
    const fn = calls.get(w.call);
    if (!fn) continue;
    out.tried++;
    try {
      await scope.run({ key: w.key, skip: false }, () => fn(db, w.args as never));
      await db.counterWait.updateMany({ where: { key: w.key }, data: { status: 'DONE', message: null } });
      out.done++;
    } catch (e) {
      if (e instanceof CounterRefused) out.refused++;
      else if (e instanceof CounterWaiting) out.waiting++;
      else {
        // a rule of the ERP says no now (the stock moved meanwhile): the document is not done, and the reason is kept for the screen
        await db.counterWait.updateMany({ where: { key: w.key }, data: { status: 'REFUSED', message: e instanceof Error ? e.message.slice(0, 300) : 'خطأ' } });
        out.refused++;
      }
    }
  }
  return out;
}
