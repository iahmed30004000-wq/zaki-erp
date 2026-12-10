'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { previewExpense } from '@/core/expenses/expenses';
import { readExpense, sentence } from '@/core/expenses/form';
import { ApprovalError, dismissDraft, saveDraft } from '@/core/links/workspace/approved-request';
import type { Preview } from '@/core/expenses/expenses';
import type { ExpenseState } from '../actions';

const LIST = '/money/expenses/drafts';

/** The person registers the draft: ONE expense posts, marked as coming from the task system's approved request. */
export async function saveDraftAction(id: string, _prev: ExpenseState, fd: FormData): Promise<ExpenseState> {
  const me = await requirePermission('expenses.create');
  try {
    const e = await saveDraft(db, id, readExpense(fd), me.id);
    revalidatePath(LIST);
    revalidatePath('/money/expenses');
    return { ok: true, id: e.id };
  } catch (e) {
    if (e instanceof ApprovalError) return { error: e.message };
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function dismissDraftAction(id: string): Promise<ExpenseState> {
  const me = await requirePermission('expenses.create');
  try {
    await dismissDraft(db, id, me.id);
    revalidatePath(LIST);
    return { ok: true };
  } catch (e) {
    if (e instanceof ApprovalError) return { error: e.message };
    throw e;
  }
}

/** «وين بينزل» on what is typed so far; writes nothing. */
export async function previewDraftAction(fd: FormData): Promise<{ preview?: Preview; hint?: string }> {
  await requirePermission('expenses.create');
  try {
    return { preview: await previewExpense(db, readExpense(fd)) };
  } catch (e) {
    const s = sentence(e);
    if (s) return { hint: s };
    throw e;
  }
}
