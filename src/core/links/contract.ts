/** The event types of `oms-erp.v1` (02 §10.1). `tests/contracts/oms-erp.test.ts` proves this list is the contract's list. */
export const OMS_EVENT_TYPES = [
  'stock.reserved', 'stock.released', 'stock.shipped', 'stock.unshipped', 'stock.delivered', 'stock.return_received',
  'order.facts', 'expense.recorded', 'expense.voided', 'statement.matched', 'statement.approved', 'statement.order_corrected',
  'collection.recorded', 'payout.requested', 'ads.manual_spend', 'product.changed', 'store.changed', 'courier.changed',
] as const;

/** The code of the order system's card on «الربط»; the events and doors below belong to it. */
export const OMS = 'OMS';

/** The poke the order system sends through the signed hook. */
export const POKE_EVENT = 'erp.events_available';

/** A pseudo event written when the owner accepts a hole in the sequence; never sent by another system. */
export const GAP_ACCEPTED = 'gap.accepted';

/** The code of the task system's card on «الربط»: the ERP is its client (tasks, cards) and receives its signed approved requests. */
export const WORKSPACE = 'WORKSPACE';
/** Cards whose client is built here although the seeded row says `ready = false` (a migration may not rewrite rows). */
export const BUILT_LINKS: readonly string[] = [OMS, WORKSPACE];
