'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { approveClosing, recordClosing } from '@/core/wallets/closing';
import { isDay, dayIn } from '@/core/rates/rates';
import { getSetting } from '@/core/settings/settings';
import { momentInZone } from '@/core/wallets/dates';
import { WalletError } from '@/core/wallets/errors';
import type { WalletKind } from '@/core/wallets/labels';
import { recordMovement, reverseMovement } from '@/core/wallets/movements';
import { recordOpeningCount } from '@/core/wallets/opening';
import { createTransfer, reverseTransfer } from '@/core/wallets/transfers';
import { createWallet, joinWallets, setWalletActive, setWalletStores, updateWallet } from '@/core/wallets/wallets';

export interface MoneyState {
  error?: string;
  ok?: boolean;
  id?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** A refusal of the wallet rules or of the ledger is a sentence for the person; anything else is a real fault and surfaces as one. */
async function run(fn: () => Promise<MoneyState | void>, paths: string[]): Promise<MoneyState> {
  try {
    const r = (await fn()) ?? {};
    for (const p of paths) revalidatePath(p);
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof WalletError || e instanceof LedgerError) return { error: e.message };
    throw e;
  }
}

const LIST = '/money/wallets';
const ONE = (id: string) => `/money/wallets/${id}`;

export async function createWalletAction(_prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.manage');
  return run(async () => {
    const w = await createWallet(db, {
      name: text(fd, 'name'),
      currencyCode: text(fd, 'currencyCode'),
      kind: text(fd, 'kind') as WalletKind,
      countryId: text(fd, 'countryId'),
      storeIds: fd.getAll('storeIds').map(String),
    }, me.id);
    return { id: w.id };
  }, [LIST]);
}

export async function updateWalletAction(id: string, _prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.manage');
  return run(async () => {
    await updateWallet(db, id, { name: text(fd, 'name'), kind: text(fd, 'kind') as WalletKind, countryId: text(fd, 'countryId') }, me.id);
    await setWalletStores(db, id, fd.getAll('storeIds').map(String), me.id);
  }, [LIST, ONE(id)]);
}

export async function setWalletActiveAction(id: string, active: boolean): Promise<MoneyState> {
  const me = await requirePermission('wallets.manage');
  return run(() => setWalletActive(db, id, active, me.id), [LIST, ONE(id)]);
}

/** «ضمّها لمحفظة تانية»: two wallets that are one real account; the stores move, this one stops (zero balance only). Nothing of the ledger moves. */
export async function joinWalletAction(id: string, intoId: string): Promise<MoneyState> {
  const me = await requirePermission('wallets.manage');
  return run(() => joinWallets(db, { fromId: id, intoId }, me.id).then(() => undefined), [LIST, ONE(id), ONE(intoId)]);
}

export async function recordMovementAction(_prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.move');
  const walletId = text(fd, 'walletId');
  return run(async () => {
    await recordMovement(db, {
      walletId,
      type: text(fd, 'type') || 'OTHER_IN',
      amount: text(fd, 'amount'),
      day: text(fd, 'day'),
      note: text(fd, 'note'),
      storeId: text(fd, 'storeId') || null,
      countryId: text(fd, 'countryId') || null,
      commission: text(fd, 'commission'),
    }, me.id);
  }, [LIST, ONE(walletId), '/money/ledger']);
}

export async function reverseMovementAction(walletId: string, entryId: string, _prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.move');
  return run(async () => { await reverseMovement(db, entryId, text(fd, 'reason'), me.id); }, [LIST, ONE(walletId), '/money/ledger']);
}

export async function openingCountAction(walletId: string, _prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.manage');
  return run(async () => {
    const day = text(fd, 'day');
    const time = text(fd, 'time');
    if (!isDay(day)) throw new WalletError('BAD_INPUT', 'اختار يوم العدّ');
    // No hour typed: «now» when it is today (a count of this morning is a count of now), else midday of that day, in the owner's zone.
    const zone = await getSetting(db, 'timezone');
    const countedAt = time && /^\d{2}:\d{2}$/.test(time) ? momentInZone(zone, day, time) : day === dayIn(zone, new Date()) ? new Date() : momentInZone(zone, day, '12:00');
    if (Number.isNaN(countedAt.getTime())) throw new WalletError('BAD_INPUT', 'اختار يوم وساعة العدّ');
    await recordOpeningCount(db, { walletId, countedAmount: text(fd, 'amount'), countedByName: text(fd, 'by'), countedAt, note: text(fd, 'note'), userId: me.id });
  }, [LIST, ONE(walletId), '/money/ledger']);
}

export async function createTransferAction(_prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.transfer');
  return run(async () => {
    await createTransfer(db, {
      fromWalletId: text(fd, 'fromWalletId'),
      toWalletId: text(fd, 'toWalletId'),
      amountOut: text(fd, 'amountOut'),
      rate: text(fd, 'rate'),
      amountIn: text(fd, 'amountIn'),
      commission: text(fd, 'commission'),
      day: text(fd, 'day'),
      note: text(fd, 'note'),
    }, me.id);
  }, ['/money/transfers', LIST, '/money/ledger']);
}

export async function reverseTransferAction(transferId: string, _prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('wallets.transfer');
  return run(async () => { await reverseTransfer(db, transferId, text(fd, 'reason'), me.id); }, ['/money/transfers', LIST, '/money/ledger']);
}

export async function recordClosingAction(walletId: string, day: string, _prev: MoneyState, fd: FormData): Promise<MoneyState> {
  const me = await requirePermission('closing.record');
  return run(async () => { await recordClosing(db, { walletId, day, counted: text(fd, 'counted'), explanation: text(fd, 'explanation'), userId: me.id }); }, ['/money/closing']);
}

export async function approveClosingAction(closingId: string): Promise<MoneyState> {
  const me = await requirePermission('closing.approve');
  return run(async () => { await approveClosing(db, closingId, me.id); }, ['/money/closing']);
}
