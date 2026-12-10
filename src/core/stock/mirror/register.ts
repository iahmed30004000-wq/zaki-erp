/** The inbox handlers of the six stock events (02 §3.5). */
import { registerHandler } from '../../links/inbox';
import { onDelivered } from './on-delivered';
import { onReleased } from './on-released';
import { onReserved } from './on-reserved';
import { onReturn } from './on-return';
import { onShipped } from './on-shipped';
import { onUnshipped } from './on-unshipped';

export function registerStockHandlers(): void {
  registerHandler('stock.reserved', async (tx, ev) => void (await onReserved(tx, ev)));
  registerHandler('stock.released', onReleased);
  registerHandler('stock.shipped', onShipped);
  registerHandler('stock.unshipped', onUnshipped);
  registerHandler('stock.delivered', onDelivered);
  registerHandler('stock.return_received', onReturn);
}
