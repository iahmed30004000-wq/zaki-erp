/**
 * What the assistant (and the connector) may ASK the ERP (S19, 02 §10.6). Every tool is read-only and returns AGGREGATES and ids — never a note, never a person — and
 * carries the FIGURES it read, each with the formula in words, so every number in an answer opens its explanation. The only tool that writes is `propose_action`,
 * and it writes a PROPOSAL row that waits for a human; it never runs anything. Every result passes the guard before it leaves.
 */
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { capitalOf, explainCapital } from '../capital/capital';
import { D, ZERO, fixed } from '../money/decimal';
import { availableOf } from '../links/workspace/tasks';
import { periodOf } from '../profit/periods';
import { explainProfit, realProfit } from '../profit/real';
import { todayOf } from '../rates/rates';
import { createProposal } from '../proposals/create';
import { type Figure, KIND_KEYS, KINDS, ProposalError, isKind } from '../proposals/kinds';
import { GuardError, guardResult } from './guard';
import type { ToolDef } from './types';

export interface ToolCtx {
  db: PrismaClient;
  now: Date;
  source: 'ASSISTANT' | 'CONNECTOR';
  userId: string | null;
  /** The keys this asker holds; money tools need the key of the number. */
  can: (key: string) => boolean;
}
export interface ToolOut { data: unknown; figures: Figure[]; proposalId?: string }
export interface Tool { def: ToolDef; needs: string | null; run: (ctx: ToolCtx, args: Record<string, unknown>) => Promise<ToolOut> }

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const TOOLS: Tool[] = [
  {
    needs: 'capital.view',
    def: { name: 'capital_now', description: 'رأس المال اليوم: المجموع وأسطره (محافظ، بضاعة، مواد، قيد التجميع، بالطريق، مستحقات).', schema: obj({}) },
    run: async ({ db, now }) => {
      const c = await capitalOf(db, { day: await todayOf(db, now) });
      return { data: { day: c.day, currency: c.base, total: c.total, rows: c.rows.map((r) => ({ label: r.label, amount: r.amount })), needsRate: c.needsRate }, figures: [{ label: 'رأس المال', value: `${c.total} ${c.base}`, formula: explainCapital(c).join(' ') }] };
    },
  },
  {
    needs: 'profit.view',
    def: { name: 'profit_period', description: 'الربح الحقيقي لمدة: month (هالشهر) أو last (الشهر الماضي) أو year (هالسنة).', schema: obj({ period: { type: 'string', enum: ['month', 'last', 'year'] } }) },
    run: async ({ db, now }, a) => {
      const key = typeof a.period === 'string' && ['month', 'last', 'year'].includes(a.period) ? a.period : 'month';
      const { period } = periodOf(key, await todayOf(db, now));
      const r = await realProfit(db, period);
      return { data: { from: period.from, to: period.to, cash: r.cash, stockDelta: r.stockDelta, receivablesDelta: r.receivablesDelta, real: r.real, needsRate: r.needsRate }, figures: [{ label: `الربح الحقيقي ${period.from} → ${period.to}`, value: r.real, formula: explainProfit(r).join(' ') }] };
    },
  },
  {
    needs: null,
    def: { name: 'low_stock', description: 'المواد والأصناف اللي متاحها وصل لحد التنبيه أو تحته (المتاح = الموجود − المحجوز).', schema: obj({}) },
    run: async ({ db, now }) => {
      const alerts = await db.itemAlert.findMany();
      const avail = await availableOf(db, now);
      const names = new Map((await db.item.findMany({ where: { id: { in: alerts.map((a) => a.itemId) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
      const low = alerts.map((a) => ({ itemId: a.itemId, name: names.get(a.itemId) ?? 'صنف', available: fixed(avail.get(a.itemId) ?? ZERO, 3), level: fixed(D(a.level), 3) })).filter((r) => D(r.available).lte(D(r.level))).sort((x, y) => D(x.available).comparedTo(D(y.available)));
      return {
        data: { withAlert: alerts.length, low },
        figures: low.map((r) => ({ label: r.name, value: `${r.available} من حد ${r.level}`, formula: `المتاح = الموجود بالمخازن − المحجوز لطلبات. الحد: ${r.level} (من «حد التنبيه» للصنف).` })),
      };
    },
  },
  {
    needs: null,
    def: { name: 'available_of', description: 'المتاح من أصناف: الأسماء أو جزء منها (حتى 10 أصناف).', schema: obj({ name: { type: 'string' } }, ['name']) },
    run: async ({ db, now }, a) => {
      const q = String(a.name ?? '').trim().slice(0, 60);
      if (!q) return { data: { items: [] }, figures: [] };
      const found = await db.item.findMany({ where: { name: { contains: q, mode: 'insensitive' }, isActive: true }, select: { id: true, name: true }, take: 10, orderBy: { name: 'asc' } });
      const avail = await availableOf(db, now);
      const items = found.map((i) => ({ itemId: i.id, name: i.name, available: fixed(avail.get(i.id) ?? ZERO, 3) }));
      return { data: { items }, figures: items.map((i) => ({ label: i.name, value: i.available, formula: 'المتاح = الموجود بالمخازن − المحجوز لطلبات.' })) };
    },
  },
  {
    needs: null,
    def: { name: 'list_warehouses', description: 'المخازن الفعّالة بأرقامها المعرِّفة.', schema: obj({}) },
    run: async ({ db }) => ({ data: { warehouses: (await db.warehouse.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } })) }, figures: [] }),
  },
  {
    needs: null,
    def: {
      name: 'propose_action',
      description: `اقترح إجراء — بينكتب اقتراح بصندوق الموافقات وبينتظر موافقة الإنسان، ما بيتنفذ شي. الأنواع: ${KIND_KEYS.join(' | ')}. payload بحسب النوع: TRANSFER_DRAFT {fromWarehouseId,toWarehouseId,lines:[{itemId,qty}]} · PURCHASE_DRAFT {itemId,warehouseId,qty} · ADS_APPROVE {ids:[…]} · EXPENSE_VOID {expenseId} · COUNT_OPEN {warehouseId} · ALERT_LEVEL {itemId,level}. الكميات نصوص مثل "12" أو "3.5".`,
      schema: obj({ kind: { type: 'string', enum: KIND_KEYS }, payload: { type: 'object' }, reason: { type: 'string' }, figures: { type: 'array', items: obj({ label: { type: 'string' }, value: { type: 'string' }, formula: { type: 'string' } }, ['label', 'value', 'formula']) } }, ['kind', 'payload', 'reason']),
    },
    run: async ({ db, source, userId }, a) => {
      const kind = String(a.kind ?? '');
      if (!isKind(kind)) throw new ProposalError('BAD_INPUT', 'نوع الاقتراح مو معروف');
      const figures = z.array(z.object({ label: z.string(), value: z.string(), formula: z.string() })).max(8).catch([]).parse(a.figures);
      const r = await createProposal(db, { kind, payload: a.payload, reason: String(a.reason ?? ''), figures, source, byUserId: userId });
      return { data: { proposalId: r.id, status: 'PENDING', alreadyWaiting: !r.created, waiting: 'بانتظار موافقة الإنسان بصندوق الموافقات' }, figures: [], proposalId: r.id };
    },
  },
];

export const toolByName = (name: string) => TOOLS.find((t) => t.def.name === name);
export const defsFor = (can: (k: string) => boolean): ToolDef[] => TOOLS.filter((t) => t.needs === null || can(t.needs)).map((t) => t.def);
export { KINDS };

/** Runs one tool for an asker. Refuses what the asker may not read, and anything that fails the guard. Errors come back as plain words, never a stack. */
export async function runTool(ctx: ToolCtx, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; out: ToolOut | null; text: string }> {
  const t = toolByName(name);
  if (!t) return { ok: false, out: null, text: 'هالأداة مو موجودة' };
  if (t.needs && !ctx.can(t.needs)) return { ok: false, out: null, text: 'هالرقم مو من صلاحيات هالسؤال' };
  try {
    const out = await t.run(ctx, args);
    guardResult(out.data);
    return { ok: true, out, text: JSON.stringify({ ...(out.data as object), figures: out.figures.map((f) => ({ label: f.label, value: f.value })) }) };
  } catch (e) {
    return { ok: false, out: null, text: e instanceof ProposalError ? e.message : e instanceof GuardError ? 'النتيجة انمنعت لأنها فيها نص حر' : 'ما قدرت أجيب الرقم' };
  }
}
