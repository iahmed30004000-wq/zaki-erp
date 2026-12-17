'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAnyPermission, requirePermission } from '@/core/auth/guard';
import { approveSheet, setUnitCosts } from '@/core/counts/approve';
import { openSheet } from '@/core/counts/open';
import { submitSheet } from '@/core/counts/submit';
import { voidSheet } from '@/core/counts/void';
import { addCountItem, removeCountItem, writeCounts } from '@/core/counts/write';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { StockError } from '@/core/stock/errors';
import { WalletError } from '@/core/wallets/errors';

export interface CountState {
  error?: string;
  ok?: boolean;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const sentence = (e: unknown): string | null => (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError ? e.message : null);
const refresh = ['/stock/counts', '/stock/items', '/stock/moves', '/stock/damage'];

/** «ورقة جرد جديدة»: the person lands on the sheet. */
export async function openAction(_prev: CountState, fd: FormData): Promise<CountState> {
  const me = await requirePermission('counts.count');
  let id = '';
  try {
    id = (await openSheet(db, { warehouseId: text(fd, 'warehouseId'), mode: text(fd, 'mode') === 'OPENING' ? 'OPENING' : 'REGULAR', ageDay: text(fd, 'ageDay') || undefined }, me.id)).id;
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath('/stock/counts');
  redirect(`/stock/counts/${id}`);
}

/** The figures typed so far (called on every «التالي»). */
export async function saveAction(sheetId: string, entries: { lineId: string; counted: string }[]): Promise<CountState> {
  const me = await requirePermission('counts.count');
  try {
    await writeCounts(db, { sheetId, entries }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  return { ok: true };
}

export async function removeItemAction(sheetId: string, lineId: string): Promise<CountState> {
  const me = await requirePermission('counts.count');
  try {
    await removeCountItem(db, { sheetId, lineId }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(`/stock/counts/${sheetId}`);
  return { ok: true };
}

export async function addItemAction(sheetId: string, itemId: string): Promise<CountState> {
  const me = await requirePermission('counts.count');
  try {
    await addCountItem(db, { sheetId, itemId }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(`/stock/counts/${sheetId}`);
  return { ok: true };
}

export async function submitAction(sheetId: string): Promise<CountState> {
  const me = await requirePermission('counts.count');
  try {
    await submitSheet(db, sheetId, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  for (const p of refresh) revalidatePath(p);
  return { ok: true };
}

/** «وافق وطبّق»; on an opening sheet the unit costs typed beside it are saved first. */
export async function approveAction(sheetId: string, _prev: CountState, fd: FormData): Promise<CountState> {
  const me = await requirePermission('counts.approve');
  try {
    const costs = JSON.parse(text(fd, 'costs') || '[]') as { lineId: string; unitCost: string; costNote?: string }[];
    if (costs.length > 0) await setUnitCosts(db, { sheetId, costs }, me.id);
    await approveSheet(db, sheetId, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    if (e instanceof SyntaxError) return { error: 'الأسعار مو مفهومة' };
    throw e;
  }
  for (const p of refresh) revalidatePath(p);
  return { ok: true };
}

export async function voidAction(sheetId: string, _prev: CountState, fd: FormData): Promise<CountState> {
  const me = await requireAnyPermission(['counts.count', 'counts.approve']);
  try {
    await voidSheet(db, { sheetId, reason: text(fd, 'reason'), canDecide: me.permissions.has('counts.approve') }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  for (const p of refresh) revalidatePath(p);
  return { ok: true };
}
