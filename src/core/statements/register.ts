/** The inbox handlers of the money events that are about statements (02 §5.5) and cash taken by hand. */
import type { Prisma } from '@prisma/client';
import { rebuildAllocations } from '../expenses/expenses';
import { type Handler, type HandlerInput, registerHandler } from '../links/inbox';
import { todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { onApproved } from './on-approved';
import { onCollection } from './on-collection';
import { onCorrected } from './on-corrected';
import { onMatched } from './on-matched';

/**
 * Switch `expenses.rebuildOnStatement` (off by default): the month's expense shares «by sales» and «by orders» weigh what the statements booked, and until now they saw a new statement at
 * the next nightly rebuild. ON: right after a statement event is booked, the current month is rebuilt in the same transaction, under a savepoint (a rebuild that fails never stops the link).
 */
const andRebuild = (handler: Handler): Handler => async (tx: Prisma.TransactionClient, ev: HandlerInput) => {
  await handler(tx, ev);
  if (!(await getSetting(tx, 'expenses.rebuildOnStatement'))) return;
  const month = (await todayOf(tx)).slice(0, 7);
  await tx.$executeRawUnsafe('SAVEPOINT rebuild_on_statement');
  try {
    await rebuildAllocations(tx, month);
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT rebuild_on_statement');
  } catch (e) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT rebuild_on_statement');
    console.error('expense rebuild after a statement failed', e);
  }
};

export function registerStatementHandlers(): void {
  registerHandler('statement.matched', andRebuild(onMatched));
  registerHandler('statement.approved', andRebuild(onApproved));
  registerHandler('statement.order_corrected', andRebuild(onCorrected));
  registerHandler('collection.recorded', andRebuild(onCollection));
}
