'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ExpenseError } from '@/core/expenses/errors';
import { type NewExpense, type Preview, type TreeRow, createExpense, explainExpense, previewExpense, voidExpense } from '@/core/expenses/expenses';
import { LedgerError } from '@/core/ledger/errors';
import { WalletError } from '@/core/wallets/errors';

export interface ExpenseState {
  error?: string;
  ok?: boolean;
  id?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const LIST = '/money/expenses';

/** A refusal of the expense, wallet or ledger rules is a sentence for the person; anything else is a real fault and surfaces as one. */
function sentence(e: unknown): string | null {
  return e instanceof ExpenseError || e instanceof WalletError || e instanceof LedgerError ? e.message : null;
}

/** The form's fields as the service takes them. PERCENT fields are named `pct:<childId>`. */
function readExpense(fd: FormData): NewExpense {
  const percents: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith('pct:')) percents[k.slice(4)] = String(v);
  return {
    expenseTypeId: text(fd, 'expenseTypeId'),
    amount: text(fd, 'amount'),
    walletId: text(fd, 'walletId'),
    commission: text(fd, 'commission'),
    level: text(fd, 'level'),
    countryId: text(fd, 'countryId') || null,
    warehouseId: text(fd, 'warehouseId') || null,
    storeId: text(fd, 'storeId') || null,
    itemId: text(fd, 'itemId') || null,
    method: text(fd, 'method') || 'EQUAL',
    percents,
    day: text(fd, 'day'),
    note: text(fd, 'note'),
  };
}

export async function createExpenseAction(_prev: ExpenseState, fd: FormData): Promise<ExpenseState> {
  const me = await requirePermission('expenses.create');
  try {
    const e = await createExpense(db, readExpense(fd), me.id);
    revalidatePath(LIST);
    return { ok: true, id: e.id };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function voidExpenseAction(id: string, _prev: ExpenseState, fd: FormData): Promise<ExpenseState> {
  const me = await requirePermission('expenses.void');
  try {
    await voidExpense(db, id, text(fd, 'reason'), me.id);
    revalidatePath(LIST);
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

/** «وين بينزل هالمصروف» on what is typed so far. Writes nothing. A half-typed form is not an error: it answers with what is missing. */
export async function previewExpenseAction(fd: FormData): Promise<{ preview?: Preview; hint?: string }> {
  await requirePermission('expenses.create');
  try {
    return { preview: await previewExpense(db, readExpense(fd)) };
  } catch (e) {
    const s = sentence(e);
    if (s) return { hint: s };
    throw e;
  }
}

export async function explainExpenseAction(id: string): Promise<{ rows: TreeRow[]; baseAmount: string } | { error: string }> {
  await requirePermission('wallets.view');
  try {
    const r = await explainExpense(db, id);
    return { rows: r.rows, baseAmount: r.baseAmount };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}
