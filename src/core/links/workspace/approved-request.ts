/**
 * An approved money request of the task system (`approval.approved`, contract `workspace-erp.v1`, S18). It NEVER posts money: it opens one draft «مصروف بانتظار التسجيل»
 * per `request_id` — a repeat changes nothing — with the amount, the currency and, when the owner mapped its box to a wallet of the same currency, the wallet.
 * A person who holds `expenses.create` then picks the type and the level and saves; only that posts ONE expense, marked «من طلب بتيم ذكي».
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { createExpense, type NewExpense } from '../../expenses/expenses';
import { D, fixed } from '../../money/decimal';
import { getSetting } from '../../settings/settings';

export const TEAM_SOURCE = 'TEAM';

export class ApprovalError extends Error {
  constructor(public code: 'body.bad' | 'draft.unknown' | 'draft.closed' | 'draft.not_expense', message: string) { super(message); }
}

/** What the request is for, as the task system names it (a word of the contract, never free text). */
export const PURPOSES = ['expense', 'transfer'] as const;
export type Purpose = (typeof PURPOSES)[number];
export const PURPOSE_LABEL: Record<Purpose, string> = { expense: 'طلب مصروف', transfer: 'تحويل بين الصناديق' };
export const purposeLabel = (p: string) => PURPOSE_LABEL[p as Purpose] ?? 'طلب';

export interface Approval { requestId: string; purpose: Purpose; amountMinor: string; currency: string; box: string; decidedAt: Date }

const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

/** Reads the body of the event. Anything the contract does not name is ignored (so nothing unknown is ever stored). */
export function readApproval(body: unknown): Approval {
  const b = body as { event?: unknown; data?: Record<string, unknown> } | null;
  const d = b?.data;
  if (!b || b.event !== 'approval.approved' || !d || typeof d !== 'object') throw new ApprovalError('body.bad', 'الحدث مش مفهوم');
  const requestId = clip(d.request_id, 128);
  const minor = typeof d.amount_minor === 'number' ? String(d.amount_minor) : typeof d.amount_minor === 'string' ? d.amount_minor.trim() : '';
  const currency = clip(d.currency, 5).toUpperCase();
  const purpose = clip(d.purpose, 20);
  const at = typeof d.decided_at === 'number' ? new Date(d.decided_at < 1e11 ? d.decided_at * 1000 : d.decided_at) : new Date(String(d.decided_at ?? ''));
  if (!requestId || !(PURPOSES as readonly string[]).includes(purpose) || !/^[1-9]\d{0,17}$/.test(minor) || !/^[A-Z]{3,5}$/.test(currency) || Number.isNaN(at.getTime())) throw new ApprovalError('body.bad', 'الحدث ناقص أو غلط');
  return { requestId, purpose: purpose as Purpose, amountMinor: minor, currency, box: clip(d.box, 80), decidedAt: at };
}

/** The wallet the owner mapped to a box («الصندوق = المحفظة», one per line), if it is active and of the request's currency. */
export async function walletOfBox(client: Client, box: string, currency: string): Promise<string | null> {
  if (!box) return null;
  for (const line of (await getSetting(client, 'workspace.boxWallets')).split('\n')) {
    const i = line.indexOf('=');
    if (i < 0 || line.slice(0, i).trim() !== box) continue;
    const w = await client.wallet.findFirst({ where: { name: line.slice(i + 1).trim(), isActive: true, currencyCode: currency }, select: { id: true } });
    return w?.id ?? null;
  }
  return null;
}
type Client = PrismaClient | Prisma.TransactionClient;

/** Opens the draft. Returns whether it was new. */
export async function openDraft(client: PrismaClient, a: Approval): Promise<{ id: string; created: boolean }> {
  const had = await client.expenseDraft.findUnique({ where: { requestId: a.requestId } });
  if (had) return { id: had.id, created: false };
  const walletId = await walletOfBox(client, a.box, a.currency);
  try {
    const row = await client.expenseDraft.create({ data: { requestId: a.requestId, purpose: a.purpose, amountMinor: a.amountMinor, currencyCode: a.currency, box: a.box, decidedAt: a.decidedAt, walletId } });
    return { id: row.id, created: true };
  } catch {
    // two deliveries at once: the unique key let one in
    const again = await client.expenseDraft.findUnique({ where: { requestId: a.requestId } });
    if (again) return { id: again.id, created: false };
    throw new ApprovalError('body.bad', 'ما انفتحت المسودة');
  }
}

/** The amount in the currency's own units, from the minor unit the owner set on the country that uses the currency; null when no country says. */
export async function draftAmount(client: Client, d: { amountMinor: Prisma.Decimal; currencyCode: string }): Promise<string | null> {
  const c = await client.country.findFirst({ where: { currencyCode: d.currencyCode }, select: { minorUnit: true } });
  if (!c) return null;
  return fixed(D(d.amountMinor).div(D('10').pow(c.minorUnit)), c.minorUnit);
}

export interface DraftRow { id: string; requestId: string; purpose: string; box: string; currencyCode: string; amount: string | null; walletId: string | null; decidedAt: Date; status: string }

export async function openDrafts(client: Client): Promise<DraftRow[]> {
  const rows = await client.expenseDraft.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' } });
  const out: DraftRow[] = [];
  for (const r of rows) out.push({ id: r.id, requestId: r.requestId, purpose: r.purpose, box: r.box, currencyCode: r.currencyCode, amount: await draftAmount(client, r), walletId: r.walletId, decidedAt: r.decidedAt, status: r.status });
  return out;
}

/** The person saves the draft: ONE expense (`source TEAM`, `sourceRef` = the request, so a double tap books once) and the draft is closed in the same transaction. */
export async function saveDraft(client: PrismaClient, id: string, expense: Omit<NewExpense, 'source' | 'sourceRef'>, userId: string) {
  return client.$transaction(async (tx) => {
    const d = await tx.expenseDraft.findUnique({ where: { id } });
    if (!d) throw new ApprovalError('draft.unknown', 'المسودة مش موجودة');
    if (d.status === 'SAVED' && d.expenseId) return tx.expense.findUniqueOrThrow({ where: { id: d.expenseId } });
    if (d.status !== 'OPEN') throw new ApprovalError('draft.closed', 'هالمسودة انسكّرت');
    if (d.purpose !== 'expense') throw new ApprovalError('draft.not_expense', 'هاد طلب تحويل: سجّله من شاشة التحويلات وبعدين سكّره من هون');
    const note = `من طلب بتيم ذكي — ${purposeLabel(d.purpose)}${expense.note?.trim() ? ` — ${expense.note.trim()}` : ''}`;
    const e = await createExpense(tx, { ...expense, note, source: TEAM_SOURCE, sourceRef: d.requestId }, userId);
    await tx.expenseDraft.update({ where: { id }, data: { status: 'SAVED', expenseId: e.id, savedAt: new Date(), savedById: userId, walletId: expense.walletId } });
    return e;
  });
}

export async function dismissDraft(client: PrismaClient, id: string, userId: string): Promise<void> {
  const d = await client.expenseDraft.findUnique({ where: { id } });
  if (!d) throw new ApprovalError('draft.unknown', 'المسودة مش موجودة');
  if (d.status !== 'OPEN') throw new ApprovalError('draft.closed', 'هالمسودة انسكّرت');
  await client.expenseDraft.update({ where: { id }, data: { status: 'DISMISSED', savedAt: new Date(), savedById: userId } });
}
