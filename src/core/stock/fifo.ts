/**
 * FIRST IN, FIRST OUT — one pure function every taker of stock uses (02 §4.3): shipping, pulling into assembly, a transfer out, a damage with no batch named.
 *
 * Ported in spirit from the Workspace's lot costing (iahmed30004000-wq/zaki-workspace › src/lib/manufacturing/costing.ts @ b2b4854, `planFifo` and `lotShare`):
 * oldest lot first, a lot used up in pieces carries EXACTLY its value (each piece is rounded once, the last piece takes what is left), and a lot with no
 * price is taken in its turn but its piece is marked unpriced, never valued by a guess. The ERP differs on purpose (02 §4.0): each batch carries its own
 * price (`valueBase`), there is no average, and the order is `(fifoAt, receivedAt, id)`.
 *
 * Nothing here reads a database or a clock.
 */
import { type Dec, D, ZERO } from '../money/decimal';
import { round6 } from '../money/round';

export interface BatchFacts {
  id: string;
  fifoAt: Date | string;
  receivedAt: Date | string;
  /** What this request may take from the batch (its variant's quantity, or the batch's own when it has no variants). */
  avail: string | Dec;
  /** The batch's whole quantity left, which its `valueBase` belongs to. */
  qtyOnHand: string | Dec;
  valueBase: string | Dec;
  /** «بدون سعر»: taken in its turn, valued at nothing, flagged. */
  costPending?: boolean;
}

export interface Piece {
  batchId: string;
  qty: Dec;
  valueBase: Dec;
  /** The batch has no price yet: the cost of what used this piece is incomplete («كلفة ناقصة»). */
  unpriced: boolean;
}

const at = (d: Date | string) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

/** The order batches are taken in: the smallest `(fifoAt, receivedAt, id)` first. */
export function fifoOrder(a: Pick<BatchFacts, 'id' | 'fifoAt' | 'receivedAt'>, b: Pick<BatchFacts, 'id' | 'fifoAt' | 'receivedAt'>): number {
  return at(a.fifoAt) - at(b.fifoAt) || at(a.receivedAt) - at(b.receivedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The value `qty` carries out of a batch holding `qtyOnHand` worth `valueBase`: the whole value when it is all of it, else rounded once at six places. */
export function takeValue(valueBase: string | Dec, qtyOnHand: string | Dec, qty: string | Dec): Dec {
  const onHand = D(qtyOnHand);
  const q = D(qty);
  if (q.lessThanOrEqualTo(ZERO) || onHand.lessThanOrEqualTo(ZERO)) return ZERO;
  if (q.greaterThanOrEqualTo(onHand)) return D(valueBase);
  return round6(D(valueBase).times(q).dividedBy(onHand));
}

/** What one unit of a batch costs now: its remaining value over its remaining quantity (six places); null when nothing is left or it has no price yet. */
export function unitCost(valueBase: string | Dec, qtyOnHand: string | Dec, costPending = false): Dec | null {
  const onHand = D(qtyOnHand);
  if (costPending || onHand.lessThanOrEqualTo(ZERO)) return null;
  return round6(D(valueBase).dividedBy(onHand));
}

/**
 * Takes `qty` oldest first from the batches given. `shortfall` is what could not be found (0 when the stock was enough). The batches are not
 * changed: the caller writes the pieces. Batches with nothing available are skipped.
 */
export function allocate(batches: readonly BatchFacts[], qty: string | Dec): { pieces: Piece[]; shortfall: Dec } {
  let left = D(qty);
  const pieces: Piece[] = [];
  for (const b of [...batches].sort(fifoOrder)) {
    if (left.lessThanOrEqualTo(ZERO)) break;
    const avail = D(b.avail);
    if (avail.lessThanOrEqualTo(ZERO)) continue;
    const take = left.lessThan(avail) ? left : avail;
    const pending = !!b.costPending;
    pieces.push({ batchId: b.id, qty: take, valueBase: pending ? ZERO : takeValue(b.valueBase, b.qtyOnHand, take), unpriced: pending });
    left = left.minus(take);
  }
  return { pieces, shortfall: left.greaterThan(ZERO) ? left : ZERO };
}
