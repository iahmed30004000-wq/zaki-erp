/**
 * What each document that waits for the counter does again (02 §3.6). Kept apart from `stock-ops.ts` so that file imports no document: the documents
 * import it. Load this module once where the retry runs.
 */
import type { PrismaClient } from '@prisma/client';
import { pullMaterials } from '../../assembly/pull';
import { approveSheet } from '../../counts/approve';
import { approveDamage, type Decision } from '../../damage/approve';
import { createTransfer, type TransferInput } from '../../transfers/create';
import { sendTransfer } from '../../transfers/send';
import type { CostLineInput } from '../../stock/cost-lines';
import { registerCall, retryWaits } from './stock-ops';

type PullInput = Parameters<typeof pullMaterials>[1];

let done = false;
export function registerCalls(): void {
  if (done) return;
  done = true;
  registerCall('transfers.send', (db, a: { transferId: string; userId: string; extraCosts: CostLineInput[] }) => sendTransfer(db, a.transferId, a.userId, a.extraCosts));
  registerCall('transfers.create', (db, a: { input: TransferInput; userId: string }) => createTransfer(db, a.input, a.userId, { send: true }));
  registerCall('damage.approve', (db, a: { d: Decision; userId: string }) => approveDamage(db, a.d, a.userId));
  registerCall('counts.approve', (db, a: { sheetId: string; userId: string }) => approveSheet(db, a.sheetId, a.userId));
  registerCall('assembly.pull', (db, a: { input: PullInput; userId: string }) => pullMaterials(db, a.input, a.userId));
}

/** One round of the waiting documents. */
export async function retryCounterWaits(db: PrismaClient) {
  registerCalls();
  return retryWaits(db);
}
