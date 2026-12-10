/**
 * A cost added to a batch that already exists (02 §4.2): freight that came later, a customs bill. It is a cost line like any other (a wallet pays it, an
 * optional commission follows it) and it raises the batch's VALUE by amount + commission, spread over the units LEFT — the units already gone keep the cost
 * they left with. Refused when nothing is left («سجّلها مصروف»), and refused on a batch that has no price yet (price it first).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { D, fixed } from '../money/decimal';
import { assertRealDay } from '../wallets/dates';
import { type CostLineInput, postCostLine } from './cost-lines';
import { StockError } from './errors';
import { momentOf } from './receive';
import { unitCost } from './fifo';
import { writeMove } from './moves';
import { inTx } from '../tx';

type Client = PrismaClient | Prisma.TransactionClient;

export function addCost(client: Client, input: { batchId: string; line: CostLineInput; day: string }, userId: string | null) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM batch WHERE id = ${input.batchId} FOR UPDATE`;
    const batch = await tx.batch.findUnique({ where: { id: input.batchId } });
    if (!batch) throw new StockError('NOT_FOUND', 'الدفعة مو موجودة');
    if (batch.costPending) throw new StockError('NOT_ALLOWED', 'الدفعة بدون سعر — اكتب سعرها أول، وبعدها أضف كلفة');
    if (D(batch.qtyOnHand).isZero()) throw new StockError('NOT_ALLOWED', 'ما ضل قطع بهالدفعة — سجّلها مصروف');
    const item = await tx.item.findUniqueOrThrow({ where: { id: batch.itemId } });
    const day = await assertRealDay(tx, input.day);
    // before the batch is open (while it is in assembly) or while every unit is still there, it is spread over all of them; later, over what is left
    const appliesTo = batch.status === 'IN_ASSEMBLY' || D(batch.qtyOnHand).equals(D(batch.qtyIn)) ? 'ALL_UNITS' : 'REMAINING_UNITS';
    const p = await postCostLine(tx, { batchId: batch.id, itemKind: item.kind, itemId: item.id, warehouseId: batch.warehouseId, day, line: input.line, appliesTo, userId, memo: `${batch.number} — كلفة مضافة` });
    const added = p.amountBase.plus(p.commissionBase);
    const value = D(batch.valueBase).plus(added);
    await tx.batch.update({ where: { id: batch.id }, data: { valueBase: fixed(value, 6) } });
    await writeMove(tx, { at: await momentOf(tx, day), warehouseId: batch.warehouseId, itemId: batch.itemId, batchId: batch.id, type: 'COST_ADDED', qty: '0', valueBase: added, docType: 'BATCH', docId: batch.id, key: `cost:${p.rowId}`, userId });
    await audit(tx, { userId, action: 'batch.add_cost', entity: 'Batch', entityId: batch.id, after: { lineId: p.rowId, added: fixed(added, 6), appliesTo, day } });
    const now = unitCost(value, batch.qtyOnHand);
    return { batchId: batch.id, valueBase: fixed(value, 6), unitCost: now ? fixed(now, 6) : null, appliesTo };
  });
}
