/**
 * «وافق» (S19): runs the kind's own service inside ONE transaction that first locks the proposal row. A second approval of the same proposal waits for the first
 * and then finds it no longer pending — so it executes once. A failure rolls the service back whole and the proposal is marked FAILED with the plain reason.
 * The approver needs «قرّر بالمقترحات» AND the key of the thing the kind does; the red switch refuses everything and leaves the proposal waiting.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../audit/log';
import { KINDS, ProposalError, isKind, messageOf } from './kinds';
import { executionStopped } from './kill-switch';

export interface Decider { id: string; permissions: ReadonlySet<string> }

export function mayDecide(user: Decider, kind: string): boolean {
  return user.permissions.has('proposals.decide') && isKind(kind) && user.permissions.has(KINDS[kind].needs);
}

async function lock(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT id FROM proposal WHERE id = ${id} FOR UPDATE`;
  const p = await tx.proposal.findUnique({ where: { id } });
  if (!p) throw new ProposalError('NOT_FOUND', 'الاقتراح مو موجود');
  return p;
}

export async function approveProposal(db: PrismaClient, id: string, user: Decider, note?: string): Promise<{ status: 'EXECUTED'; result: Record<string, unknown> }> {
  const head = await db.proposal.findUnique({ where: { id }, select: { kind: true } });
  if (!head) throw new ProposalError('NOT_FOUND', 'الاقتراح مو موجود');
  if (!mayDecide(user, head.kind)) throw new ProposalError('NOT_ALLOWED', 'ما عندك صلاحية توافق على هالاقتراح');
  if (await executionStopped(db)) throw new ProposalError('STOPPED', 'التنفيذ موقوف — الاقتراح بيضل بانتظارك');
  try {
    return await db.$transaction(async (tx) => {
      const p = await lock(tx, id);
      if (p.status !== 'PENDING') throw new ProposalError('NOT_ALLOWED', 'القرار انتخذ من قبل');
      if (!isKind(p.kind)) throw new ProposalError('BAD_INPUT', 'نوع الاقتراح مو معروف');
      const k = KINDS[p.kind];
      const payload = (k.schema as z.ZodType).parse(p.payload);
      const result = await (k.run as (tx: Prisma.TransactionClient, p: unknown, c: { userId: string; proposalId: string }) => Promise<Record<string, unknown>>)(tx, payload, { userId: user.id, proposalId: p.id });
      await tx.proposal.update({ where: { id }, data: { status: 'EXECUTED', decidedById: user.id, decidedAt: new Date(), decisionNote: note?.trim() || null, result: result as Prisma.InputJsonValue, dedupeKey: null } });
      await audit(tx, { userId: user.id, action: 'proposal.execute', entity: 'Proposal', entityId: id, after: { kind: p.kind, result } });
      return { status: 'EXECUTED' as const, result };
    }, { timeout: 30_000, maxWait: 10_000 });
  } catch (e) {
    if (e instanceof ProposalError && e.code !== 'FAILED' && e.code !== 'BAD_INPUT') throw e;
    const why = messageOf(e);
    await db.$transaction(async (tx) => {
      const p = await lock(tx, id);
      if (p.status !== 'PENDING') return;
      await tx.proposal.update({ where: { id }, data: { status: 'FAILED', decidedById: user.id, decidedAt: new Date(), error: why, dedupeKey: null } });
      await audit(tx, { userId: user.id, action: 'proposal.fail', entity: 'Proposal', entityId: id, after: { kind: p.kind, error: why } });
    });
    throw new ProposalError('FAILED', why);
  }
}

export async function rejectProposal(db: PrismaClient, id: string, user: Decider, note?: string): Promise<void> {
  const head = await db.proposal.findUnique({ where: { id }, select: { kind: true } });
  if (!head) throw new ProposalError('NOT_FOUND', 'الاقتراح مو موجود');
  if (!user.permissions.has('proposals.decide')) throw new ProposalError('NOT_ALLOWED', 'ما عندك صلاحية تقرّر بالمقترحات');
  await db.$transaction(async (tx) => {
    const p = await lock(tx, id);
    if (p.status !== 'PENDING') throw new ProposalError('NOT_ALLOWED', 'القرار انتخذ من قبل');
    await tx.proposal.update({ where: { id }, data: { status: 'REJECTED', decidedById: user.id, decidedAt: new Date(), decisionNote: note?.trim() || null, dedupeKey: null } });
    await audit(tx, { userId: user.id, action: 'proposal.reject', entity: 'Proposal', entityId: id, after: { kind: p.kind } });
  });
}
