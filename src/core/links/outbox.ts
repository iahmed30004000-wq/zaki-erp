/** What the ERP tells the order system: written in the same transaction as the change, delivered oldest first per ordering key, retried until it lands. */
import { Prisma, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { getSetting } from '../settings/settings';
import { OMS } from './contract';
import { type Conn, type Fetcher, LinkError, connOf, omsSend, scrub } from './oms-client';
import { markFailure, markSuccess } from './state';

type Client = PrismaClient | Prisma.TransactionClient;

export interface OutMessage {
  target: string;
  method: 'POST' | 'PUT';
  path: string;
  body: unknown;
  orderingKey: string;
  /** A stable key for this very message; leave out and one is made. */
  key?: string;
}

/** Call inside the transaction of the change that the message describes. */
export async function enqueue(client: Client, m: OutMessage): Promise<string> {
  const key = m.key ?? randomUUID();
  // Delivery order is (createdAt, id): two messages of one key written in the same millisecond must not swap, so a message is never stamped
  // at or before the newest one of its key.
  const last = await client.outbox.findFirst({ where: { target: m.target, orderingKey: m.orderingKey }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  const now = new Date();
  const createdAt = last && last.createdAt.getTime() >= now.getTime() ? new Date(last.createdAt.getTime() + 1) : now;
  await client.outbox.create({
    data: { target: m.target, key, method: m.method, path: m.path, body: m.body as Prisma.InputJsonValue, orderingKey: m.orderingKey, createdAt },
  });
  return key;
}

export const backoffSeconds = (attempts: number, base: number, max: number) => Math.min(max, base * 2 ** Math.max(0, Math.min(attempts, 30)));

export interface DeliverResult {
  delivered: number;
  failed: number;
  waiting: number;
}

/**
 * One round: for each ordering key the oldest pending message, if it is due. Different keys never wait for each other; one key never skips ahead.
 * A message that fails waits longer each time; there is no cap on tries, and the link turns red after an hour of failures.
 */
export async function deliverOutbox(db: PrismaClient, target: string = OMS, opts: { fetcher?: Fetcher; now?: Date } = {}): Promise<DeliverResult> {
  const link = await db.systemLink.findUnique({ where: { code: target } });
  const res: DeliverResult = { delivered: 0, failed: 0, waiting: 0 };
  if (!link?.enabled) return res;
  const conn: Conn | null = await connOf(db, target);
  if (!conn) return res;
  const now = opts.now ?? new Date();
  const fetcher = opts.fetcher ?? fetch;
  const [base, max] = await Promise.all([getSetting(db, 'links.retryBaseSeconds'), getSetting(db, 'links.retryMaxSeconds')]);

  const pending = await db.outbox.findMany({ where: { target, status: 'PENDING' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 });
  const heads = new Map<string, (typeof pending)[number]>();
  for (const m of pending) if (!heads.has(m.orderingKey)) heads.set(m.orderingKey, m);

  let standIn = link.standIn;
  for (const m of heads.values()) {
    if (m.nextAttemptAt > now) {
      res.waiting++;
      continue;
    }
    try {
      const ans = await omsSend(conn, m.method as 'POST' | 'PUT', m.path, m.body, m.key, fetcher, [200, 201, 202, 204]);
      standIn = ans.standIn;
      await db.outbox.update({ where: { id: m.id }, data: { status: 'DELIVERED', deliveredAt: now, lastError: null, attempts: { increment: 1 } } });
      await markSuccess(db, target, { standIn, now });
      res.delivered++;
    } catch (e) {
      const reason = scrub(e instanceof LinkError || e instanceof Error ? e.message : 'خطأ', conn);
      const wait = backoffSeconds(m.attempts, base, max);
      await db.outbox.update({ where: { id: m.id }, data: { attempts: { increment: 1 }, lastError: reason, nextAttemptAt: new Date(now.getTime() + wait * 1000) } });
      await markFailure(db, target, reason, now);
      res.failed++;
    }
  }
  return res;
}
