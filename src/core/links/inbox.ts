/**
 * The inbox (02 §10.5): what arrived from another system is stored once under (source, key), and processed in `seq` order.
 *  - a replay changes nothing (the unique key absorbs it);
 *  - a hole in `seq` stops processing: nothing is skipped on its own, the screen shows the hole and the owner decides;
 *  - an event whose handler fails stops processing too, and shows as «عالق» until it works or the owner skips it (audited);
 *  - a type of the contract with no handler yet is HELD: the cursor passes over it and the step that adds its handler replays it, in order.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { GAP_ACCEPTED, OMS_EVENT_TYPES } from './contract';

type Client = PrismaClient | Prisma.TransactionClient;

export interface InboxEvent {
  seq: number;
  type: string;
  key: string;
  at?: string;
  data: unknown;
}

export interface HandlerInput {
  source: string;
  key: string;
  seq: bigint | null;
  type: string;
  data: unknown;
  /** When it reached us (a stuck line may work on it much later). */
  receivedAt?: Date;
}
export type Handler = (tx: Prisma.TransactionClient, ev: HandlerInput) => Promise<void>;

const handlers = new Map<string, Handler>();
const KNOWN = new Set<string>(OMS_EVENT_TYPES);

/** Called once per type, at load, by the module that owns the type. */
export function registerHandler(type: string, fn: Handler): void {
  handlers.set(type, fn);
}
/** For tests only: take a handler away again, so a type is «known but not built yet». */
export function forgetHandler(type: string): void {
  handlers.delete(type);
}
export const hasHandler = (type: string) => handlers.has(type);
export const handledTypes = () => [...handlers.keys()];

function statusFor(type: string): 'PENDING' | 'HELD' | 'SKIPPED' {
  if (handlers.has(type)) return 'PENDING';
  return KNOWN.has(type) ? 'HELD' : 'SKIPPED';
}

/** Stores a page. Returns how many were new. Ordered, idempotent, and never touches a stored row. */
export async function receive(client: Client, source: string, items: InboxEvent[]): Promise<{ stored: number; duplicates: number }> {
  if (items.length === 0) return { stored: 0, duplicates: 0 };
  const res = await client.inbox.createMany({
    data: items.map((e) => ({
      source,
      key: e.key,
      seq: BigInt(e.seq),
      type: e.type,
      data: (e.data ?? {}) as Prisma.InputJsonValue,
      status: statusFor(e.type),
      processedAt: statusFor(e.type) === 'PENDING' ? null : new Date(),
    })),
    skipDuplicates: true,
  });
  const top = items.reduce((m, e) => (e.seq > m ? e.seq : m), 0);
  await raiseLatest(client, source, top);
  return { stored: res.count, duplicates: items.length - res.count };
}

/** `latestSeq` only ever grows. */
export async function raiseLatest(client: Client, source: string, seq: number): Promise<void> {
  await client.cursor.upsert({ where: { source }, create: { source, latestSeq: BigInt(seq) }, update: {} });
  await client.$executeRaw`UPDATE "cursor" SET "latestSeq" = GREATEST("latestSeq", ${BigInt(seq)}), "updatedAt" = now() WHERE "source" = ${source}`;
}

export type StepResult = 'ROW' | 'NOTHING' | 'GAP' | 'STUCK' | 'BUSY';

class Stuck extends Error {
  constructor(public rowId: string, public reason: string) {
    super(reason);
  }
}

const reasonOf = (e: unknown) => {
  const t = e instanceof Error ? e.message : String(e);
  return t.length > 300 ? t.slice(0, 300) + '…' : t;
};

/** One row, in one transaction, under the source's lock. */
async function step(db: PrismaClient, source: string): Promise<StepResult> {
  try {
    return await db.$transaction(async (tx) => {
      const got = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${'inbox:' + source})) AS ok`;
      if (!got[0]?.ok) return 'BUSY';
      const cur = await tx.cursor.upsert({ where: { source }, create: { source }, update: {} });

      // 1. rows below the cursor that are PENDING: held types whose handler has since been added
      let row = await tx.inbox.findFirst({ where: { source, status: 'PENDING', seq: { lte: cur.lastSeq } }, orderBy: { seq: 'asc' } });
      let forward = false;
      if (!row) {
        row = await tx.inbox.findUnique({ where: { source_seq: { source, seq: cur.lastSeq + BigInt(1) } } });
        forward = true;
      }
      if (!row) {
        const above = await tx.inbox.findFirst({ where: { source, seq: { gt: cur.lastSeq + BigInt(1) } }, select: { id: true } });
        return above ? 'GAP' : 'NOTHING';
      }
      if (row.status === 'PENDING') {
        const fn = handlers.get(row.type);
        if (!fn) throw new Stuck(row.id, 'ما في معالج لهالنوع');
        try {
          await fn(tx, { source, key: row.key, seq: row.seq, type: row.type, data: row.data, receivedAt: row.receivedAt });
        } catch (e) {
          throw new Stuck(row.id, reasonOf(e));
        }
        await tx.inbox.update({ where: { id: row.id }, data: { status: 'DONE', processedAt: new Date(), error: null } });
      }
      if (forward && row.seq !== null) await tx.cursor.update({ where: { source }, data: { lastSeq: row.seq } });
      return 'ROW';
    });
  } catch (e) {
    if (e instanceof Stuck) {
      await db.inbox.update({ where: { id: e.rowId }, data: { attempts: { increment: 1 }, error: e.reason } });
      return 'STUCK';
    }
    throw e;
  }
}

export interface ProcessResult {
  processed: number;
  stopped: StepResult;
}

/** Processes what can be processed, in order, until a hole, a stuck row, or nothing is left. */
export async function processInbox(db: PrismaClient, source: string, max = 5000): Promise<ProcessResult> {
  let processed = 0;
  for (let i = 0; i < max; i++) {
    const r = await step(db, source);
    if (r !== 'ROW') return { processed, stopped: r };
    processed++;
  }
  return { processed, stopped: 'ROW' };
}

/** Held rows of a type whose handler now exists become PENDING; `processInbox` then replays them in seq order. */
export async function releaseHeld(client: Client, source: string): Promise<number> {
  const types = handledTypes();
  if (types.length === 0) return 0;
  const res = await client.inbox.updateMany({ where: { source, status: 'HELD', type: { in: types } }, data: { status: 'PENDING', processedAt: null } });
  return res.count;
}

export interface InboxStatus {
  lastSeq: bigint;
  latestSeq: bigint;
  /** The first seq that is missing while later ones are here. */
  gapAt: bigint | null;
  /** The row whose handler keeps failing, with the reason. */
  stuck: { seq: bigint | null; type: string; error: string; attempts: number } | null;
  pending: number;
}

export async function inboxStatus(client: Client, source: string): Promise<InboxStatus> {
  const cur = await client.cursor.findUnique({ where: { source } });
  const lastSeq = cur?.lastSeq ?? BigInt(0);
  const next = await client.inbox.findUnique({ where: { source_seq: { source, seq: lastSeq + BigInt(1) } }, select: { id: true } });
  const above = next ? null : await client.inbox.findFirst({ where: { source, seq: { gt: lastSeq + BigInt(1) } }, select: { id: true } });
  const stuckRow = await client.inbox.findFirst({ where: { source, status: 'PENDING', attempts: { gt: 0 } }, orderBy: { seq: 'asc' } });
  const pending = await client.inbox.count({ where: { source, status: 'PENDING' } });
  return {
    lastSeq,
    latestSeq: cur?.latestSeq ?? BigInt(0),
    gapAt: above ? lastSeq + BigInt(1) : null,
    stuck: stuckRow ? { seq: stuckRow.seq, type: stuckRow.type, error: stuckRow.error ?? '', attempts: stuckRow.attempts } : null,
    pending,
  };
}

/** The owner's decision: this seq will never come, go on. Audited; only while the hole is real. */
export async function acceptGap(db: PrismaClient, source: string, userId: string | null): Promise<bigint | null> {
  return db.$transaction(async (tx) => {
    const st = await inboxStatus(tx, source);
    if (st.gapAt === null) return null;
    await tx.inbox.create({
      data: { source, key: `${GAP_ACCEPTED}:${st.gapAt}`, seq: st.gapAt, type: GAP_ACCEPTED, data: {}, status: 'SKIPPED', processedAt: new Date() },
    });
    await audit(tx, { userId, action: 'inbox.accept_gap', entity: 'Inbox', entityId: `${source}:${st.gapAt}`, after: { seq: st.gapAt.toString() } });
    return st.gapAt;
  });
}

/** The owner's decision: this event cannot be applied, go on without it. Audited with what it was. */
export async function skipStuck(db: PrismaClient, source: string, userId: string | null): Promise<bigint | null> {
  return db.$transaction(async (tx) => {
    const row = await tx.inbox.findFirst({ where: { source, status: 'PENDING', attempts: { gt: 0 } }, orderBy: { seq: 'asc' } });
    if (!row) return null;
    await tx.inbox.update({ where: { id: row.id }, data: { status: 'SKIPPED', processedAt: new Date() } });
    await audit(tx, { userId, action: 'inbox.skip_stuck', entity: 'Inbox', entityId: row.id, before: { type: row.type, seq: row.seq?.toString(), error: row.error } });
    return row.seq;
  });
}
