'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { D, fixed } from '@/core/money/decimal';
import { PartnerError } from '@/core/partners/errors';
import { recordMove, reverseMove, savePartners, statementOf, type PartnerInput } from '@/core/partners/partners';
import { afterDraw } from '@/core/partners/statement';
import { dateToDay, rateFor } from '@/core/rates/rates';
import { WalletError } from '@/core/wallets/errors';
import { assertAmount } from '@/core/wallets/dates';

export interface PartnerState {
  error?: string;
  ok?: boolean;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const LIST = '/money/partners';

/** A refusal of the partner, wallet or ledger rules is a sentence for the person; anything else is a real fault and surfaces as one. */
function sentence(e: unknown): string | null {
  return e instanceof PartnerError || e instanceof WalletError || e instanceof LedgerError ? e.message : null;
}

export async function saveSharesAction(_prev: PartnerState, fd: FormData): Promise<PartnerState> {
  const me = await requirePermission('partners.manage');
  const rows: PartnerInput[] = [];
  for (const i of fd.getAll('row').map(String)) {
    rows.push({ id: text(fd, `id:${i}`) || undefined, name: text(fd, `name:${i}`), sharePercent: text(fd, `share:${i}`), isActive: fd.get(`active:${i}`) === 'on' });
  }
  try {
    await savePartners(db, rows, me.id);
    revalidatePath(LIST);
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function recordMoveAction(_prev: PartnerState, fd: FormData): Promise<PartnerState> {
  const me = await requirePermission('partners.draw');
  try {
    await recordMove(db, {
      partnerId: text(fd, 'partnerId'), kind: text(fd, 'kind') || 'DRAW', walletId: text(fd, 'walletId'), amount: text(fd, 'amount'),
      day: text(fd, 'day'), storeId: text(fd, 'storeId') || null, note: text(fd, 'note'),
    }, me.id);
    revalidatePath(LIST);
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function reverseMoveAction(id: string, _prev: PartnerState, fd: FormData): Promise<PartnerState> {
  const me = await requirePermission('partners.draw');
  try {
    await reverseMove(db, id, text(fd, 'reason'), me.id);
    revalidatePath(LIST);
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export interface AfterPreview {
  baseValue: string;
  baseCurrency: string;
  draws: string;
  balance: string | null;
  broken: string | null;
}

/** «بعد هالسحب» for what is typed so far: the base value at the day's rate, and what the statement would show after it. Writes nothing. */
export async function previewMoveAction(fd: FormData): Promise<{ preview?: AfterPreview; hint?: string }> {
  await requirePermission('partners.draw');
  try {
    const partnerId = text(fd, 'partnerId');
    const wallet = await db.wallet.findUnique({ where: { id: text(fd, 'walletId') } });
    if (!partnerId || !wallet) return { hint: 'اختار الشريك والمحفظة' };
    const amount = assertAmount(text(fd, 'amount'), 'المبلغ', { positive: true });
    const r = await rateFor(db, text(fd, 'day') || dateToDay(new Date()), wallet.currencyCode);
    if (!r) return { hint: 'ما في سعر صرف لهاليوم لهالعملة' };
    const value = D(amount).times(D(String(r.rate)));
    const st = await statementOf(db, null);
    const line = st.lines.find((l) => l.id === partnerId);
    if (!line) return { hint: 'الشريك مو بالكشف' };
    const signed = text(fd, 'kind') === 'INJECTION' ? value.negated() : value;
    const after = afterDraw({ entitlement: line.entitlement, draws: line.draws }, fixed(signed, 6), st.places);
    return { preview: { baseValue: fixed(value, st.places), baseCurrency: st.baseCurrency, draws: after.draws, balance: after.balance, broken: after.broken } };
  } catch (e) {
    const s = sentence(e);
    if (s) return { hint: s };
    throw e;
  }
}

