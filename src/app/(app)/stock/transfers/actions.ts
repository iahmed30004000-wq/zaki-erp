'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { type CurrentUser, requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { todayOf } from '@/core/rates/rates';
import type { CostLineInput } from '@/core/stock/cost-lines';
import { StockError } from '@/core/stock/errors';
import { cancelTransfer } from '@/core/transfers/cancel';
import { addTransferCost } from '@/core/transfers/cost';
import { createTransfer } from '@/core/transfers/create';
import { receiveTransfer } from '@/core/transfers/receive';
import { sendTransfer } from '@/core/transfers/send';
import { type Transferable, type TransferPreview, previewTransfer, transferable } from '@/core/transfers/view';
import { WalletError } from '@/core/wallets/errors';

export interface TransferState {
  error?: string;
  ok?: boolean;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const sentence = (e: unknown): string | null => (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError ? e.message : null);

function readJson<T>(fd: FormData, k: string): T[] {
  try {
    return JSON.parse(text(fd, k) || '[]') as T[];
  } catch {
    return [];
  }
}

/** The cost lines as the form sends them: only those with an amount are kept. */
function readCosts(fd: FormData): CostLineInput[] {
  return readJson<Partial<CostLineInput>>(fd, 'costs')
    .filter((l) => String(l.amount ?? '').trim())
    .map((l) => ({ costTypeId: String(l.costTypeId ?? ''), amount: String(l.amount ?? ''), walletId: String(l.walletId ?? ''), commission: String(l.commission ?? '') }));
}

function readLines(fd: FormData) {
  return readJson<{ itemId?: string; itemVariantId?: string | null; qty?: string }>(fd, 'lines')
    .filter((l) => l.itemId && String(l.qty ?? '').trim())
    .map((l) => ({ itemId: String(l.itemId), itemVariantId: l.itemVariantId ? String(l.itemVariantId) : null, qty: String(l.qty) }));
}

/** What the sending warehouse holds: the choices of the lines. */
export async function thingsAction(warehouseId: string): Promise<Transferable[]> {
  await requirePermission('transfers.send');
  return transferable(db, warehouseId);
}

export async function previewAction(fromWarehouseId: string, toWarehouseId: string, lines: { itemId: string; itemVariantId?: string | null; qty: string }[], costs: CostLineInput[]): Promise<{ preview?: TransferPreview; hint?: string }> {
  const me = await requirePermission('transfers.send');
  const withCost = me.permissions.has('costs.view') && me.permissions.has('batches.add_cost');
  try {
    const preview = await previewTransfer(db, { fromWarehouseId, toWarehouseId, lines, costs: withCost ? costs.filter((c) => c.amount.trim() && c.walletId && c.costTypeId) : [], day: await todayOf(db), withCost });
    return { preview };
  } catch (e) {
    return { hint: sentence(e) ?? 'اكتب الأرقام بشكل صحيح' };
  }
}

/** «أرسل» or «احفظ مسودة» of the new-transfer screen; the person lands on the transfer's page. */
export async function createAction(_prev: TransferState, fd: FormData): Promise<TransferState> {
  const me = await requirePermission('transfers.send');
  const send = text(fd, 'intent') !== 'draft';
  const mayPay = me.permissions.has('batches.add_cost');
  let id = '';
  try {
    const r = await createTransfer(db, { fromWarehouseId: text(fd, 'from'), toWarehouseId: text(fd, 'to'), lines: readLines(fd), costs: mayPay ? readCosts(fd) : [], note: text(fd, 'note') }, me.id, { send });
    id = r.id;
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath('/stock/transfers');
  revalidatePath('/stock/items');
  redirect(`/stock/transfers/${id}`);
}

async function run(me: CurrentUser, work: (userId: string, can: (k: string) => boolean) => Promise<unknown>, paths: string[]): Promise<TransferState> {
  try {
    await work(me.id, (k) => me.permissions.has(k));
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  for (const p of paths) revalidatePath(p);
  return { ok: true };
}

const refresh = ['/stock/transfers', '/stock/items', '/stock/moves'];

export async function sendAction(id: string, _prev: TransferState, fd: FormData): Promise<TransferState> {
  const me = await requirePermission('transfers.send');
  return run(me, (uid, can) => sendTransfer(db, id, uid, can('batches.add_cost') ? readCosts(fd) : []), refresh);
}

export async function receiveAction(id: string, _prev: TransferState, fd: FormData): Promise<TransferState> {
  const me = await requirePermission('transfers.receive');
  return run(me, (uid, can) => receiveTransfer(db, { transferId: id, counts: readJson<{ lineId: string; qty: string }>(fd, 'counts'), costs: can('batches.add_cost') ? readCosts(fd) : [] }, uid), refresh);
}

export async function costAction(id: string, _prev: TransferState, fd: FormData): Promise<TransferState> {
  const me = await requirePermission('batches.add_cost');
  return run(me, (uid) => addTransferCost(db, { transferId: id, line: { costTypeId: text(fd, 'costTypeId'), amount: text(fd, 'amount'), walletId: text(fd, 'walletId'), commission: text(fd, 'commission') } }, uid), refresh);
}

export async function cancelAction(id: string): Promise<TransferState> {
  const me = await requirePermission('transfers.send');
  return run(me, (uid) => cancelTransfer(db, id, uid), refresh);
}
