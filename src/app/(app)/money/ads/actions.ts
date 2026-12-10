'use server';

import { revalidatePath } from 'next/cache';
import { addManualSpend, approveSpend, linkAccount, linkCampaign, rejectSpend } from '@/core/ads/approve';
import { createTopUp } from '@/core/ads/topup';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { ExpenseError } from '@/core/expenses/errors';
import { WalletError } from '@/core/wallets/errors';

export interface AdsState {
  error?: string;
  ok?: boolean;
  said?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const LIST = '/money/ads';
const sentence = (e: unknown): string | null => (e instanceof WalletError || e instanceof LedgerError || e instanceof ExpenseError ? e.message : null);

/** «شحن جديد»: from a real wallet into an ad account, with the commission. */
export async function topUpAction(_prev: AdsState, fd: FormData): Promise<AdsState> {
  const me = await requirePermission('ads.topup');
  try {
    await createTopUp(db, { fromWalletId: text(fd, 'fromWalletId'), adWalletId: text(fd, 'adWalletId'), amount: text(fd, 'amount'), amountIn: text(fd, 'amountIn') || undefined, commission: text(fd, 'commission'), day: text(fd, 'day'), note: text(fd, 'note') }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(LIST);
  revalidatePath('/money/wallets');
  return { ok: true };
}

/** «اعتمد الكل» (every day waiting on the screen) or «اعتمد المحدد» (the ticked ones). Days that cannot be approved yet are named, never forced. */
export async function approveAction(_prev: AdsState, fd: FormData): Promise<AdsState> {
  const me = await requirePermission('ads.approve');
  const intent = text(fd, 'intent');
  const ids = (intent === 'all' ? fd.getAll('all') : fd.getAll('pick')).map((v) => String(v)).filter(Boolean);
  if (ids.length === 0) return { error: 'ما اخترت ولا يوم' };
  try {
    const r = await approveSpend(db, ids, me.id);
    revalidatePath(LIST);
    revalidatePath('/money/expenses');
    revalidatePath('/money/wallets');
    return r.skipped.length > 0 ? { ok: r.approved > 0, said: `اعتمدنا ${r.approved}، وبقي ${r.skipped.length} بدّه شي منك (مكتوب عند كل يوم)` } : { ok: true, said: `اعتمدنا ${r.approved}` };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function rejectAction(id: string, _prev: AdsState, fd: FormData): Promise<AdsState> {
  const me = await requirePermission('ads.approve');
  try {
    await rejectSpend(db, id, text(fd, 'reason'), me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(LIST);
  return { ok: true };
}

export async function linkCampaignAction(campaignRef: string, _prev: AdsState, fd: FormData): Promise<AdsState> {
  const me = await requirePermission('ads.approve');
  try {
    await linkCampaign(db, campaignRef, text(fd, 'itemId'), me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(LIST);
  return { ok: true };
}

export async function linkAccountAction(adAccountRef: string, _prev: AdsState, fd: FormData): Promise<AdsState> {
  const me = await requirePermission('ads.approve');
  try {
    await linkAccount(db, adAccountRef, text(fd, 'walletId'), me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(LIST);
  return { ok: true };
}

export async function manualSpendAction(_prev: AdsState, fd: FormData): Promise<AdsState> {
  const me = await requirePermission('ads.approve');
  try {
    await addManualSpend(db, { day: text(fd, 'day'), storeId: text(fd, 'storeId'), itemId: text(fd, 'itemId'), amount: text(fd, 'amount'), adWalletId: text(fd, 'adWalletId'), note: text(fd, 'note') }, me.id);
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath(LIST);
  return { ok: true };
}
