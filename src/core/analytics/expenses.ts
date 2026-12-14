/**
 * EXPENSES (S17): حسب النوع والمستوى — إيجارات، رواتب، اشتراكات…
 * For الكل: each expense once, at the level it was typed. With a level chosen: what reached that country / warehouse / store from every expense
 * (`ExpenseAllocation`, the same derivation as «وين بينزل هالمصروف»), so the total of a level is what it carries, never the sum of the levels.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { UnratedNote } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import type { Period } from '../profit/real';
import { liveExpenses, unratedExpenses } from './common';
import type { Scope } from './scope';

type Client = PrismaClient | Prisma.TransactionClient;

export interface TypeRow {
  typeId: string;
  name: string;
  group: string;
  amount: string;
  count: number;
  /** 0–100, one decimal, share of the total. */
  share: string | null;
}
export interface LevelRow {
  level: string;
  label: string;
  amount: string;
  count: number;
}
const LEVEL_LABELS: Record<string, string> = { GENERAL: 'عام', COUNTRY: 'بلد', WAREHOUSE: 'مخزن', STORE: 'متجر' };

export async function expensesAnalysis(client: Client, p: Period, scope: Scope): Promise<{ total: string; byType: TypeRow[]; byLevel: LevelRow[]; needsRate: UnratedNote | null }> {
  const live = await liveExpenses(client, p);
  const needsRate = await unratedExpenses(client, live);
  const per = new Map<string, { amount: Dec; ids: Set<string> }>();
  const lv = new Map<string, { amount: Dec; ids: Set<string> }>();
  const bump = (m: Map<string, { amount: Dec; ids: Set<string> }>, key: string, v: Dec, id: string) => {
    const cur = m.get(key) ?? { amount: ZERO, ids: new Set<string>() };
    cur.amount = cur.amount.plus(v);
    cur.ids.add(id);
    m.set(key, cur);
  };
  if (live.length > 0) {
    if (scope.level.kind === 'ALL') {
      const lines = await client.journalLine.groupBy({ by: ['entryId'], where: { account: 'EXPENSE', entryId: { in: live.map((e) => e.entryId) } }, _sum: { amountBase: true } });
      const base = new Map(lines.map((l) => [l.entryId, D(l._sum.amountBase ?? '0')]));
      for (const e of live) {
        const v = base.get(e.entryId) ?? ZERO;
        bump(per, e.expenseTypeId, v, e.id);
        bump(lv, e.level, v, e.id);
      }
    } else {
      // what reached the stores of the level (every expense reaches its stores); an expense that reached no store at all (a country with no shop yet)
      // is read at the level itself, so nothing typed inside the level goes missing
      const typeOf = new Map(live.map((e) => [e.id, e]));
      const all = await client.expenseAllocation.findMany({ where: { expenseId: { in: live.map((e) => e.id) }, level: { in: ['STORE', scope.level.kind] } }, select: { expenseId: true, level: true, nodeId: true, amountBase: true } });
      const reachedStores = new Set(all.filter((r) => r.level === 'STORE').map((r) => r.expenseId));
      const mine = new Set(scope.stores ?? []);
      for (const r of all) {
        const take = r.level === 'STORE' ? mine.has(r.nodeId) : scope.level.kind !== 'STORE' && !reachedStores.has(r.expenseId) && r.nodeId === scope.level.id;
        if (!take) continue;
        const e = typeOf.get(r.expenseId)!;
        bump(per, e.expenseTypeId, D(r.amountBase), e.id);
        bump(lv, e.level, D(r.amountBase), e.id);
      }
    }
  }
  const types = await client.expenseType.findMany({ where: { id: { in: [...per.keys()] } }, select: { id: true, name: true, group: true } });
  const t = new Map(types.map((x) => [x.id, x]));
  const total = [...per.values()].reduce((a, v) => a.plus(v.amount), ZERO);
  const byType: TypeRow[] = [...per.entries()]
    .map(([typeId, v]) => ({ typeId, name: t.get(typeId)?.name ?? '—', group: t.get(typeId)?.group ?? '', amount: fixed(v.amount, 3), count: v.ids.size, share: total.isZero() ? null : fixed(v.amount.dividedBy(total).times(100), 1) }))
    .sort((a, b) => D(b.amount).comparedTo(D(a.amount)));
  const byLevel: LevelRow[] = ['GENERAL', 'COUNTRY', 'WAREHOUSE', 'STORE'].filter((l) => lv.has(l)).map((l) => ({ level: l, label: LEVEL_LABELS[l]!, amount: fixed(lv.get(l)!.amount, 3), count: lv.get(l)!.ids.size }));
  return { total: fixed(total, 3), byType, byLevel, needsRate };
}

export const EXPENSES_FORMULA = [
  'مصاريف النوع = مجموع المصاريف اللي انكتبت من هالنوع بالمدة (بدون الملغي).',
  'للكل: كل مصروف مرة وحدة، على المستوى اللي انكتب عليه. لما تختار بلد أو مخزن أو متجر: اللي وصل لهالمستوى من كل المصاريف حسب «وين بينزل هالمصروف».',
];
