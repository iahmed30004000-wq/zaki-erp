/** A proposal is a row, never an action (S19). The same order twice while the first still waits is one proposal. */
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../audit/log';
import { type Figure, KINDS, ProposalError, figureSchema, isKind } from './kinds';

export interface NewProposal { kind: string; payload: unknown; reason: string; figures?: Figure[]; source: 'ASSISTANT' | 'CONNECTOR' | 'RULE'; byUserId?: string | null }

const stable = (v: unknown): string => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v));

export async function createProposal(db: PrismaClient, input: NewProposal): Promise<{ id: string; created: boolean }> {
  if (!isKind(input.kind)) throw new ProposalError('BAD_INPUT', 'نوع الاقتراح مو معروف');
  const payload = (KINDS[input.kind].schema as z.ZodType).safeParse(input.payload);
  if (!payload.success) throw new ProposalError('BAD_INPUT', 'تفاصيل الاقتراح ناقصة أو مو مضبوطة');
  const reason = input.reason.trim().replace(/\s+/g, ' ');
  if (!reason || reason.length > 300) throw new ProposalError('BAD_INPUT', 'اكتب سبب الاقتراح بجملة قصيرة');
  const figures = z.array(figureSchema).max(8).safeParse(input.figures ?? []);
  if (!figures.success) throw new ProposalError('BAD_INPUT', 'أرقام الاقتراح مو مضبوطة');
  const dedupeKey = createHash('sha256').update(`${input.kind}|${stable(payload.data)}`).digest('hex');
  const same = await db.proposal.findFirst({ where: { dedupeKey, status: 'PENDING' }, select: { id: true } });
  if (same) return { id: same.id, created: false };
  try {
    return await db.$transaction(async (tx) => {
      const p = await tx.proposal.create({ data: { kind: input.kind, payload: payload.data as Prisma.InputJsonValue, reason, figures: figures.data as unknown as Prisma.InputJsonValue, source: input.source, dedupeKey } });
      await audit(tx, { userId: input.byUserId ?? null, action: 'proposal.create', entity: 'Proposal', entityId: p.id, after: { kind: input.kind, source: input.source } });
      return { id: p.id, created: true };
    });
  } catch (e) {
    // two at once with the same order: the unique key lets one in, the other finds it
    const again = await db.proposal.findFirst({ where: { dedupeKey, status: 'PENDING' }, select: { id: true } });
    if (again) return { id: again.id, created: false };
    throw e;
  }
}
