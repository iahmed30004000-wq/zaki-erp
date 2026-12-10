'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { approveProposal, rejectProposal } from '@/core/proposals/execute';
import { ProposalError } from '@/core/proposals/kinds';
import { setExecutionStopped } from '@/core/proposals/kill-switch';
import { undoProposal } from '@/core/proposals/undo';

export interface InboxState { error?: string; ok?: boolean }

async function run(fn: () => Promise<unknown>): Promise<InboxState> {
  try { await fn(); } catch (e) { if (e instanceof ProposalError) return { error: e.message }; throw e; }
  revalidatePath('/ai/inbox');
  return { ok: true };
}

export async function approveAction(id: string): Promise<InboxState> {
  const me = await requirePermission('proposals.decide');
  return run(() => approveProposal(db, id, me));
}
export async function rejectAction(id: string): Promise<InboxState> {
  const me = await requirePermission('proposals.decide');
  return run(() => rejectProposal(db, id, me));
}
export async function undoAction(id: string): Promise<InboxState> {
  const me = await requirePermission('proposals.decide');
  return run(() => undoProposal(db, id, me));
}
export async function stopAction(stopped: boolean): Promise<InboxState> {
  const me = await requirePermission('proposals.decide');
  return run(() => setExecutionStopped(db, stopped, me.id));
}
