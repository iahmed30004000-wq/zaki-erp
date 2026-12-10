/** «تراجع» (S19): only a kind whose service has a reverse, only once, only after it ran. The undo is the service's own cancel — nothing is edited or deleted. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../audit/log';
import { type Decider, mayDecide } from './execute';
import { KINDS, ProposalError, isKind, messageOf } from './kinds';

export async function undoProposal(db: PrismaClient, id: string, user: Decider): Promise<void> {
  const head = await db.proposal.findUnique({ where: { id }, select: { kind: true } });
  if (!head) throw new ProposalError('NOT_FOUND', 'الاقتراح مو موجود');
  if (!mayDecide(user, head.kind)) throw new ProposalError('NOT_ALLOWED', 'ما عندك صلاحية تتراجع عن هالاقتراح');
  try {
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM proposal WHERE id = ${id} FOR UPDATE`;
      const p = await tx.proposal.findUniqueOrThrow({ where: { id } });
      if (p.status !== 'EXECUTED') throw new ProposalError('NOT_ALLOWED', p.status === 'UNDONE' ? 'انعمل تراجع من قبل' : 'ما انتنفذ لنتراجع عنه');
      if (!isKind(p.kind)) throw new ProposalError('BAD_INPUT', 'نوع الاقتراح مو معروف');
      const k = KINDS[p.kind];
      if (!k.undoable || !k.undo) throw new ProposalError('NOT_ALLOWED', 'هالنوع ما فيه تراجع');
      const payload = (k.schema as z.ZodType).parse(p.payload);
      await (k.undo as (tx: Prisma.TransactionClient, p: unknown, r: Record<string, unknown>, c: { userId: string }) => Promise<void>)(tx, payload, (p.result ?? {}) as Record<string, unknown>, { userId: user.id });
      await tx.proposal.update({ where: { id }, data: { status: 'UNDONE', undoneAt: new Date(), undoneById: user.id } });
      await audit(tx, { userId: user.id, action: 'proposal.undo', entity: 'Proposal', entityId: id, after: { kind: p.kind } });
    }, { timeout: 30_000, maxWait: 10_000 });
  } catch (e) {
    if (e instanceof ProposalError) throw e;
    throw new ProposalError('FAILED', messageOf(e));
  }
}
