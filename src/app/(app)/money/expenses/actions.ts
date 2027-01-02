'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { type Preview, type TreeRow, createExpense, explainExpense, previewExpense, voidExpense } from '@/core/expenses/expenses';
import { readExpense, sentence, text } from '@/core/expenses/form';
import { StockError } from '@/core/stock/errors';
import { saveProof } from '@/core/stock/proof';

export interface ExpenseState {
  error?: string;
  ok?: boolean;
  id?: string;
}

const LIST = '/money/expenses';

export async function createExpenseAction(_prev: ExpenseState, fd: FormData): Promise<ExpenseState> {
  const me = await requirePermission('expenses.create');
  try {
    // the photo of the receipt, when one was taken: kept like a batch's receipt, then named on the expense
    const file = fd.get('proof');
    const proofFileId = file instanceof File && file.size > 0 ? await saveProof(db, { name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, me.id) : null;
    const e = await createExpense(db, { ...readExpense(fd), proofFileId }, me.id);
    revalidatePath(LIST);
    return { ok: true, id: e.id };
  } catch (e) {
    const s = sentence(e) ?? (e instanceof StockError ? e.message : null);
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

export async function explainExpenseAction(id: string): Promise<{ rows: TreeRow[]; baseAmount: string | null } | { error: string }> {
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
