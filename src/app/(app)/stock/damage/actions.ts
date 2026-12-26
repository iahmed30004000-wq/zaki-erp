'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAnyPermission, requirePermission } from '@/core/auth/guard';
import { pullMaterials } from '@/core/assembly/pull';
import { CounterWaiting } from '@/core/links/push/stock-ops';
import { approveDamage } from '@/core/damage/approve';
import { rejectDamage } from '@/core/damage/reject';
import { type DamageRequest, requestDamage } from '@/core/damage/request';
import { type BatchChoice, type StockChoice, damageChoices } from '@/core/damage/view';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { StockError } from '@/core/stock/errors';
import { WalletError } from '@/core/wallets/errors';

export interface DamageState {
  error?: string;
  ok?: boolean;
  /** The save worked but something waits (the exchange rate): said to the person before the sheet closes. */
  note?: string;
  /** The save worked and something else happened or did not (the replacement pull of a broken component): said before the sheet closes. */
  info?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const sentence = (e: unknown): string | null => (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError ? e.message : null);
const refresh = ['/stock/damage', '/stock/items', '/stock/moves', '/money/receivables'];

/** What a warehouse holds that can be reported (units already waiting for a decision are not offered). */
export async function choicesAction(warehouseId: string): Promise<{ stock: StockChoice[]; batches: BatchChoice[] }> {
  await requirePermission('damage.request');
  return damageChoices(db, warehouseId);
}

export async function requestAction(_prev: DamageState, fd: FormData): Promise<DamageState> {
  const me = await requirePermission('damage.request');
  const kind = text(fd, 'targetKind') as DamageRequest['targetKind'];
  try {
    await requestDamage(db, {
      targetKind: kind, warehouseId: text(fd, 'warehouseId'), itemId: text(fd, 'itemId'), itemVariantId: text(fd, 'variantId') || null, batchId: text(fd, 'batchId') || null,
      componentItemId: text(fd, 'componentItemId') || null, qty: text(fd, 'qty'), reasonId: text(fd, 'reasonId'), note: text(fd, 'note'),
    }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  for (const p of refresh) revalidatePath(p);
  redirect('/stock/damage');
}

export async function approveAction(id: string, _prev: DamageState, fd: FormData): Promise<DamageState> {
  const me = await requirePermission('damage.approve');
  let note: string | undefined;
  let replace: { orderId: string; materialItemId: string; qty: string } | null = null;
  try {
    const r = await approveDamage(db, {
      orderId: id, outcome: text(fd, 'outcome'), debtorKind: text(fd, 'debtorKind') || undefined, debtorRef: text(fd, 'debtorRef'), partnerId: text(fd, 'partnerId') || undefined,
      walletId: text(fd, 'walletId') || undefined, soldAmount: text(fd, 'soldAmount'), expenseTypeId: text(fd, 'expenseTypeId') || undefined, note: text(fd, 'note'),
    }, me.id);
    note = r.pendingRate ?? undefined;
    replace = r.replace;
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  // a broken component of an open assembly order is pulled again in its place (decision 1 of 26/12); too little in the warehouse leaves it to a later pull
  let info: string | undefined;
  if (replace) {
    try {
      await pullMaterials(db, { orderId: replace.orderId, lines: [{ materialItemId: replace.materialItemId, qty: replace.qty }] }, me.id);
      info = 'انسحب بدال المكوّن التالف من المخزن.';
    } catch (e) {
      // the write-off is saved whatever happens here: never report the approval as failed
      if (e instanceof CounterWaiting) info = 'المكوّن التالف انشطب، وسحب بداله بيستنى عدّاد نظام الطلبات وبيكمل لحاله.';
      else info = `المكوّن التالف انشطب، بس ما انسحب بداله${sentence(e) ? `: ${sentence(e)}` : ''}. اسحب من أمر التجميع لما يتوفّر.`;
    }
    revalidatePath(`/stock/assembly/${replace.orderId}`);
  }
  for (const p of refresh) revalidatePath(p);
  return { ok: true, note, info };
}

/** «ارفض» by the one who decides, or «اسحب طلبي» by the one who asked. */
export async function rejectAction(id: string, _prev: DamageState, fd: FormData): Promise<DamageState> {
  const me = await requireAnyPermission(['damage.approve', 'damage.request']);
  try {
    await rejectDamage(db, { orderId: id, note: text(fd, 'note'), canDecide: me.permissions.has('damage.approve') }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  for (const p of refresh) revalidatePath(p);
  return { ok: true };
}
