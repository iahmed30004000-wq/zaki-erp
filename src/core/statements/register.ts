/** The inbox handlers of the money events that are about statements (02 §5.5) and cash taken by hand. */
import { registerHandler } from '../links/inbox';
import { onApproved } from './on-approved';
import { onCollection } from './on-collection';
import { onCorrected } from './on-corrected';
import { onMatched } from './on-matched';

export function registerStatementHandlers(): void {
  registerHandler('statement.matched', onMatched);
  registerHandler('statement.approved', onApproved);
  registerHandler('statement.order_corrected', onCorrected);
  registerHandler('collection.recorded', onCollection);
}
