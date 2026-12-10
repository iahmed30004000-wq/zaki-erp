/**
 * What a proposal can DO (S19, 02 §10.6): six kinds, each mapped to a service that already exists and is already tested — a proposal never writes by itself, it is only
 * the order that «وافق» runs. Each kind says: the shape of its payload, the key the approver must also hold (on top of «قرّر بالمقترحات»), how to describe itself in plain
 * words, how to run, and — where the service has a reverse — how to take it back. A kind with no reverse says so on its card before the owner approves.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../audit/log';
import { approveSpend } from '../ads/approve';
import { voidSheet } from '../counts/void';
import { openSheet } from '../counts/open';
import { voidExpense } from '../expenses/expenses';
import { D } from '../money/decimal';
import { StockError } from '../stock/errors';
import { cancelTransfer } from '../transfers/cancel';
import { createTransfer } from '../transfers/create';

export class ProposalError extends Error {
  constructor(public code: 'BAD_INPUT' | 'NOT_ALLOWED' | 'STOPPED' | 'NOT_FOUND' | 'FAILED', message: string) { super(message); }
}

const id = z.string().min(1).max(64);
const qty = z.string().regex(/^\d+(\.\d{1,3})?$/).refine((v) => D(v).greaterThan(D('0')), 'qty');

export interface Figure { label: string; value: string; formula: string }
export const figureSchema = z.object({ label: z.string().min(1).max(80), value: z.string().min(1).max(60), formula: z.string().max(400) });

interface KindDef<S extends z.ZodType> {
  kind: string;
  label: string;
  schema: S;
  /** The key the approver must hold besides `proposals.decide`. */
  needs: string;
  undoable: boolean;
  /** One sentence for the card: what changes. */
  describe: (p: z.infer<S>, names: Names) => string;
  run: (tx: Prisma.TransactionClient, p: z.infer<S>, ctx: { userId: string; proposalId: string }) => Promise<Record<string, unknown>>;
  undo?: (tx: Prisma.TransactionClient, p: z.infer<S>, result: Record<string, unknown>, ctx: { userId: string }) => Promise<void>;
}
export interface Names { items: Map<string, string>; warehouses: Map<string, string> }

const def = <S extends z.ZodType>(d: KindDef<S>) => d;
const nm = (m: Map<string, string>, k: string, fallback: string) => m.get(k) ?? fallback;

export const KINDS = {
  TRANSFER_DRAFT: def({
    kind: 'TRANSFER_DRAFT', label: 'مسودة نقل', needs: 'transfers.send', undoable: true,
    schema: z.object({ fromWarehouseId: id, toWarehouseId: id, lines: z.array(z.object({ itemId: id, qty })).min(1).max(30) }),
    describe: (p, n) => `مسودة نقل من ${nm(n.warehouses, p.fromWarehouseId, 'مخزن')} إلى ${nm(n.warehouses, p.toWarehouseId, 'مخزن')}: ${p.lines.map((l) => `${nm(n.items, l.itemId, 'صنف')} ${l.qty}`).join('، ')}. بتنحفظ مسودة بس، ما بتتحرك بضاعة.`,
    run: async (tx, p, c) => { const t = await createTransfer(tx, { fromWarehouseId: p.fromWarehouseId, toWarehouseId: p.toWarehouseId, lines: p.lines }, c.userId, { send: false }); return { transferId: t.id, number: t.number }; },
    undo: async (tx, _p, r, c) => { await cancelTransfer(tx, String(r.transferId), c.userId); },
  }),
  PURCHASE_DRAFT: def({
    kind: 'PURCHASE_DRAFT', label: 'مسودة شراء', needs: 'batches.receive', undoable: true,
    schema: z.object({ itemId: id, warehouseId: id, qty }),
    describe: (p, n) => `مسودة شراء: ${nm(n.items, p.itemId, 'صنف')} ${p.qty} لمخزن ${nm(n.warehouses, p.warehouseId, 'مخزن')}. مجرد ورقة تذكير، ما بتتسجّل دفعة.`,
    run: async (tx, p, c) => {
      const item = await tx.item.findUnique({ where: { id: p.itemId }, select: { id: true } });
      const wh = await tx.warehouse.findUnique({ where: { id: p.warehouseId }, select: { id: true } });
      if (!item || !wh) throw new ProposalError('BAD_INPUT', 'الصنف أو المخزن مو موجود');
      const number = `PD-${c.proposalId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
      const d = await tx.purchaseDraft.create({ data: { number, itemId: p.itemId, warehouseId: p.warehouseId, qty: p.qty, proposalId: c.proposalId, createdById: c.userId } });
      return { draftId: d.id, number };
    },
    undo: async (tx, _p, r) => {
      const d = await tx.purchaseDraft.findUnique({ where: { id: String(r.draftId) } });
      if (!d || d.status !== 'DRAFT') throw new ProposalError('NOT_ALLOWED', 'المسودة انلغت من قبل');
      await tx.purchaseDraft.update({ where: { id: d.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    },
  }),
  ADS_APPROVE: def({
    kind: 'ADS_APPROVE', label: 'اعتماد صرف إعلانات', needs: 'ads.approve', undoable: false,
    schema: z.object({ ids: z.array(id).min(1).max(60) }),
    describe: (p) => `اعتماد صرف ${p.ids.length} يوم إعلانات محدد. بينسجّل مصروف عن كل يوم، وما في «تراجع» (بتلغي المصروف من شاشة المصاريف).`,
    run: async (tx, p, c) => {
      const r = await approveSpend(tx, p.ids, c.userId);
      if (r.approved === 0) throw new ProposalError('FAILED', `ما انعتمد ولا يوم: ${r.skipped.map((s) => s.reason).join('، ') || 'ما في شي جاهز'}`);
      return { approved: r.approved, skipped: r.skipped.length };
    },
  }),
  EXPENSE_VOID: def({
    kind: 'EXPENSE_VOID', label: 'إلغاء مصروف مكرر', needs: 'expenses.void', undoable: false,
    schema: z.object({ expenseId: id }),
    describe: () => 'إلغاء مصروف مكرر. بينعكس قيده وبيضل على القائمة معلّم «ملغي». ما في «تراجع».',
    run: async (tx, p, c) => { const e = await voidExpense(tx, p.expenseId, 'مصروف مكرر (اقتراح المساعد)', c.userId); return { reversalId: e.id }; },
  }),
  COUNT_OPEN: def({
    kind: 'COUNT_OPEN', label: 'فتح جرد لمخزن', needs: 'counts.approve', undoable: true,
    schema: z.object({ warehouseId: id }),
    describe: (p, n) => `فتح ورقة جرد لمخزن ${nm(n.warehouses, p.warehouseId, 'مخزن')}. الورقة بتنفتح فاضية من العدّ، وما بتتغيّر كميات.`,
    run: async (tx, p, c) => { const s = await openSheet(tx, { warehouseId: p.warehouseId, mode: 'REGULAR' }, c.userId); return { sheetId: s.id, number: s.number }; },
    undo: async (tx, _p, r, c) => { await voidSheet(tx, { sheetId: String(r.sheetId), reason: 'تراجع عن اقتراح المساعد', canDecide: true }, c.userId); },
  }),
  ALERT_LEVEL: def({
    kind: 'ALERT_LEVEL', label: 'تعديل حد التنبيه', needs: 'links.manage', undoable: true,
    schema: z.object({ itemId: id, level: qty.or(z.literal('0')) }),
    describe: (p, n) => `حد التنبيه لـ${nm(n.items, p.itemId, 'صنف')} يصير ${p.level}.`,
    run: async (tx, p, c) => {
      const item = await tx.item.findUnique({ where: { id: p.itemId }, select: { id: true } });
      if (!item) throw new ProposalError('BAD_INPUT', 'الصنف مو موجود');
      const before = await tx.itemAlert.findUnique({ where: { itemId: p.itemId } });
      await tx.itemAlert.upsert({ where: { itemId: p.itemId }, update: { level: p.level }, create: { itemId: p.itemId, level: p.level } });
      await audit(tx, { userId: c.userId, action: 'alert.set', entity: 'ItemAlert', entityId: p.itemId, before: before ? { level: before.level.toString() } : null, after: { level: p.level } });
      return { before: before ? before.level.toString() : null };
    },
    undo: async (tx, p, r, c) => {
      if (r.before === null || r.before === undefined) await tx.itemAlert.deleteMany({ where: { itemId: p.itemId } });
      else await tx.itemAlert.upsert({ where: { itemId: p.itemId }, update: { level: String(r.before) }, create: { itemId: p.itemId, level: String(r.before) } });
      await audit(tx, { userId: c.userId, action: 'alert.restore', entity: 'ItemAlert', entityId: p.itemId, after: { level: r.before } });
    },
  }),
};

export type KindKey = keyof typeof KINDS;
export const KIND_KEYS = Object.keys(KINDS) as KindKey[];
export const isKind = (k: string): k is KindKey => k in KINDS;

/** A StockError or a service error comes out as the plain Arabic sentence it already carries. */
export const messageOf = (e: unknown): string => (e instanceof ProposalError || e instanceof StockError || (e instanceof Error && 'code' in e) ? (e as Error).message : 'ما انتنفذ — جرّب مرة ثانية');
