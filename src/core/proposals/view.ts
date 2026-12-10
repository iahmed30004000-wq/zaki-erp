/** A proposal as the card shows it: the sentence of what changes, its figures with formulas, and what may be done with it. */
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { type Figure, KINDS, type Names, figureSchema, isKind } from './kinds';

export interface ProposalCard {
  id: string; kind: string; kindLabel: string; sentence: string; reason: string; figures: Figure[]; source: string; status: string;
  undoable: boolean; needs: string; createdAt: Date; decidedAt: Date | null; error: string | null; result: Record<string, unknown> | null;
}

export async function namesOf(db: PrismaClient): Promise<Names> {
  const [items, warehouses] = await Promise.all([db.item.findMany({ select: { id: true, name: true } }), db.warehouse.findMany({ select: { id: true, name: true } })]);
  return { items: new Map(items.map((i) => [i.id, i.name])), warehouses: new Map(warehouses.map((w) => [w.id, w.name])) };
}

export async function listProposals(db: PrismaClient, o: { status?: string[]; take?: number } = {}): Promise<ProposalCard[]> {
  const rows = await db.proposal.findMany({ where: o.status ? { status: { in: o.status } } : {}, orderBy: { createdAt: o.status?.includes('PENDING') && o.status.length === 1 ? 'asc' : 'desc' }, take: o.take ?? 100 });
  const names = await namesOf(db);
  return rows.map((p) => {
    const k = isKind(p.kind) ? KINDS[p.kind] : null;
    const parsed = k ? (k.schema as z.ZodType).safeParse(p.payload) : null;
    const figs = z.array(figureSchema).safeParse(p.figures);
    return {
      id: p.id, kind: p.kind, kindLabel: k?.label ?? 'اقتراح', needs: k?.needs ?? '', undoable: !!k?.undoable,
      sentence: k && parsed?.success ? (k.describe as (p: unknown, n: Names) => string)(parsed.data, names) : 'اقتراح مو مفهوم',
      reason: p.reason, figures: figs.success ? figs.data : [], source: p.source, status: p.status, createdAt: p.createdAt, decidedAt: p.decidedAt, error: p.error,
      result: (p.result ?? null) as Record<string, unknown> | null,
    };
  });
}
