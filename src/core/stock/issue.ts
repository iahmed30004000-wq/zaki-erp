/**
 * Taking stock out, oldest first (02 §4.3). One function for every taker — assembly pulls, transfers out, damage, shipping: it locks the batches of the
 * item in that warehouse, asks `fifo.ts › allocate` which pieces to take, lowers each batch (its quantity, its variant's quantity and its VALUE by exactly
 * the piece's share) and writes one `StockMove` per piece. It posts no ledger entry: the caller's document knows which accounts it moves.
 * A shortage is refused unless the caller says it is ready to keep it waiting (`allowShort`: a shipped lot with no batch yet, 02 §3.5).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { inTx } from '../tx';
import { StockError } from './errors';
import { freeQty, heldIn } from '../damage/holds';
import { allocate, type Piece } from './fifo';
import { writeMove } from './moves';

type Client = PrismaClient | Prisma.TransactionClient;

export interface IssueInput {
  warehouseId: string;
  itemId: string;
  itemVariantId?: string | null;
  qty: string;
  /** The move's type (ISSUE, PULL, TRANSFER_OUT, DAMAGE, SHIP …). */
  type: string;
  docType: string;
  docId: string;
  /** Idempotency: the same key twice takes nothing the second time. */
  key: string;
  bucket?: string;
  orderRef?: string | null;
  at?: Date;
  allowShort?: boolean;
  userId?: string | null;
}

export interface IssuedPiece extends Piece {
  batchNumber: string;
}

export function issueFifo(client: Client, input: IssueInput) {
  return inTx(client, async (tx): Promise<{ pieces: IssuedPiece[]; shortfall: string; replayed: boolean }> => {
    const qty = D(input.qty);
    if (!qty.greaterThan(ZERO)) throw new StockError('BAD_INPUT', 'الكمية لازم تكون أكبر من صفر');
    const done = await tx.stockMove.findFirst({ where: { key: { startsWith: `${input.key}:` } } });
    if (done) return { pieces: [], shortfall: '0', replayed: true };
    const item = await tx.item.findUnique({ where: { id: input.itemId } });
    if (!item) throw new StockError('NOT_FOUND', 'الصنف مو موجود');
    const variantId = input.itemVariantId?.trim() || null;
    if (item.hasVariants && !variantId) throw new StockError('BAD_INPUT', 'اختار اللون أو المقاس');
    if (!item.hasVariants && variantId) throw new StockError('BAD_INPUT', 'هالصنف بلا ألوان ومقاسات');

    await tx.$queryRaw`SELECT id FROM batch WHERE "warehouseId" = ${input.warehouseId} AND "itemId" = ${input.itemId} AND "qtyOnHand" > 0 ORDER BY "fifoAt", "receivedAt", id FOR UPDATE`;
    const batches = await tx.batch.findMany({ where: { warehouseId: input.warehouseId, itemId: input.itemId, qtyOnHand: { gt: 0 } }, include: { variants: true } });
    // units a pending damage holds are not free to take (02 §4.7)
    const held = await heldIn(tx, batches.map((b) => b.id));
    const facts = batches.map((b) => ({
      id: b.id, fifoAt: b.fifoAt, receivedAt: b.receivedAt, qtyOnHand: b.qtyOnHand.toString(), valueBase: b.valueBase.toString(), costPending: b.costPending,
      avail: freeQty(b, variantId, held).toString(),
    }));
    const { pieces, shortfall } = allocate(facts, qty);
    if (shortfall.greaterThan(ZERO) && !input.allowShort) {
      const have = sum(facts.map((f) => D(f.avail)));
      throw new StockError('NOT_ENOUGH', `المتوفر ${have.toString()} بس والمطلوب ${qty.toString()}`);
    }
    const byId = new Map(batches.map((b) => [b.id, b]));
    const at = input.at ?? new Date();
    const out: IssuedPiece[] = [];
    for (const p of pieces) {
      const b = byId.get(p.batchId)!;
      const left = D(b.qtyOnHand).minus(p.qty);
      await tx.batch.update({ where: { id: b.id }, data: { qtyOnHand: fixed(left, 3), valueBase: fixed(D(b.valueBase).minus(p.valueBase), 6), status: left.isZero() ? 'CLOSED' : b.status } });
      if (variantId) {
        const v = b.variants.find((x) => x.itemVariantId === variantId)!;
        await tx.batchVariantQty.update({ where: { id: v.id }, data: { qtyOnHand: fixed(D(v.qtyOnHand).minus(p.qty), 3) } });
      }
      await writeMove(tx, {
        at, warehouseId: input.warehouseId, itemId: input.itemId, itemVariantId: variantId, batchId: b.id, type: input.type, bucket: input.bucket, qty: p.qty.negated(), valueBase: p.valueBase.negated(),
        docType: input.docType, docId: input.docId, orderRef: input.orderRef, key: `${input.key}:${b.id}`, userId: input.userId,
      });
      out.push({ ...p, batchNumber: b.number });
    }
    return { pieces: out, shortfall: fixed(shortfall, 3), replayed: false };
  });
}
