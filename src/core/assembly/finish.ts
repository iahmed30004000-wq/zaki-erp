/**
 * «جاهز» (02 §4.5 step 6): the person types the pieces made. The output batch is created with that count and the WHOLE value of the order's WIP:
 *
 *     unit cost = WIP ÷ pieces        (six places)
 *
 * Journal `STOCK_FINISHED ← WIP` for that value, so capital is exactly what it was; `finish(0)` is refused; a product with colours and sizes splits the
 * pieces over them (they must add up). If a lot taken with no price is still unpriced, the output batch is `costPending` («كلفة ناقصة») and stays outside
 * every cost figure until that lot is priced (`reprice.ts`). What went into the batch is written per material (`BatchComponent`).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { post } from '../ledger/post';
import { D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { split } from '../money/split';
import { baseCurrency, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { StockError } from '../stock/errors';
import { afterReceipt } from '../stock/mirror/after';
import { writeMove } from '../stock/moves';
import { momentOf, variantsProblem } from '../stock/receive';
import { inTx } from '../tx';
import { assertAmount } from '../wallets/dates';
import { lockOrder, mustBeOpen, orderFigures, valueLine } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export interface FinishInput {
  orderId: string;
  pieces: string;
  variants?: { itemVariantId: string; qty: string }[];
  wasteNote?: string;
}

export function finishOrder(client: Client, input: FinishInput, userId: string) {
  return inTx(client, async (tx) => {
    const order = await lockOrder(tx, input.orderId);
    mustBeOpen(order);
    // a broken component waiting for the second hand would leave its value inside the finished batch: it is decided first
    if (await tx.damageOrder.count({ where: { targetKind: 'ORDER_COMPONENT', status: 'PENDING', assemblyOrderId: order.id } })) throw new StockError('NOT_ALLOWED', 'في مكوّن تالف بهالأمر بانتظار الاعتماد — احسمه من «إتلاف» أول');
    const pieces = assertAmount(input.pieces, 'عدد القطع', { positive: true });
    const product = await tx.item.findUniqueOrThrow({ where: { id: order.productItemId }, include: { variants: { where: { isActive: true } } } });
    let variants: { itemVariantId: string; qty: string }[] = [];
    if (product.hasVariants) {
      const seen = new Set<string>();
      for (const v of input.variants ?? []) {
        const q = v.qty.trim() ? assertAmount(v.qty, 'كمية اللون أو المقاس') : '0';
        if (D(q).isZero()) continue;
        if (!product.variants.some((x) => x.id === v.itemVariantId)) throw new StockError('BAD_INPUT', 'في لون أو مقاس مو تابع للمنتج');
        if (seen.has(v.itemVariantId)) throw new StockError('BAD_INPUT', 'اللون أو المقاس انكتب مرتين');
        seen.add(v.itemVariantId);
        variants.push({ itemVariantId: v.itemVariantId, qty: q });
      }
      const problem = variantsProblem(pieces, variants);
      if (problem) throw new StockError('VARIANTS', problem);
    } else variants = [];

    const f = await orderFigures(tx, order.id);
    if (f.materials.length === 0 && f.costValue.isZero()) throw new StockError('NOT_ALLOWED', 'ما انسحب شي ولا انضافت كلفة — ما في شي يتجمّع');
    const wip = f.wip;
    const at = await momentOf(tx, await todayOf(tx));
    const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('batch_number_seq') AS n`;
    const number = `${await getSetting(tx, 'stock.batchPrefix')}${String(n).padStart(6, '0')}`;
    const batch = await tx.batch.create({
      data: {
        number, itemId: product.id, warehouseId: order.warehouseId, kind: 'ASSEMBLY', status: 'OPEN', receivedAt: at, fifoAt: at, qtyIn: pieces, qtyOnHand: pieces, valueBase: fixed(wip, 6),
        assemblyOrderId: order.id, note: input.wasteNote?.trim() || null, costPending: f.unpricedLots > 0, createdById: userId,
      },
    });
    for (const v of variants) await tx.batchVariantQty.create({ data: { batchId: batch.id, itemVariantId: v.itemVariantId, qtyIn: v.qty, qtyOnHand: v.qty } });
    for (const m of f.materials) await tx.batchComponent.create({ data: { batchId: batch.id, materialItemId: m.materialItemId, qty: fixed(m.qty, 3), valueBase: fixed(m.value, 6) } });

    const parts = variants.length ? split(wip, variants.map((v) => v.qty), 6) : [wip];
    const rows = variants.length ? variants.map((v, i) => ({ variantId: v.itemVariantId as string | null, qty: v.qty, value: parts[i]! })) : [{ variantId: null as string | null, qty: pieces, value: wip }];
    for (const r of rows) {
      await writeMove(tx, { at, warehouseId: order.warehouseId, itemId: product.id, itemVariantId: r.variantId, batchId: batch.id, type: 'OUTPUT', qty: r.qty, valueBase: r.value, docType: 'ASSEMBLY', docId: order.id, key: `assembly-output:${order.id}:${r.variantId ?? ''}`, userId });
    }
    if (wip.greaterThan(ZERO)) {
      const v = valueLine(wip);
      const cur = await baseCurrency(tx);
      await post(tx, {
        key: `assembly-finish:${order.id}`, occurredOn: await todayOf(tx), docType: 'ASSEMBLY', docId: order.id, memo: `${order.number} — جاهز`, createdById: userId,
        lines: [
          { account: 'STOCK_FINISHED', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, warehouseId: order.warehouseId, itemId: product.id, batchId: batch.id, assemblyOrderId: order.id },
          { account: 'WIP', amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, warehouseId: order.warehouseId, assemblyOrderId: order.id },
        ],
      });
    }
    await afterReceipt(tx, { op: 'RECEIPT', ops: rows.map((r) => ({ warehouseId: order.warehouseId, itemId: product.id, variantId: r.variantId, qty: D(r.qty) })), doc: { type: 'ASSEMBLY', id: batch.id, number }, idKey: batch.id });
    await tx.assemblyOrder.update({ where: { id: order.id }, data: { status: 'DONE', producedQty: pieces, outputBatchId: batch.id, wasteNote: input.wasteNote?.trim() || null, finishedAt: new Date() } });
    await audit(tx, { userId, action: 'assembly.finish', entity: 'AssemblyOrder', entityId: order.id, after: { pieces, batchId: batch.id, wip: fixed(wip, 6), costPending: f.unpricedLots > 0 } });
    return { orderId: order.id, batchId: batch.id, batchNumber: number, pieces, valueBase: fixed(wip, 6), unitCost: fixed(round6(wip.dividedBy(D(pieces))), 6), costPending: f.unpricedLots > 0 };
  });
}

/** The two readings of a cancelled order: it holds nothing (every pull returned, no cost) and it never finished. */
export function cancelOrder(client: Client, orderId: string, userId: string) {
  return inTx(client, async (tx) => {
    const order = await lockOrder(tx, orderId);
    mustBeOpen(order);
    const f = await orderFigures(tx, order.id);
    if (f.materials.some((m) => !m.qty.isZero())) throw new StockError('NOT_ALLOWED', 'في مواد مسحوبة — رجّعها كلها أول');
    if (!f.costValue.isZero()) throw new StockError('NOT_ALLOWED', 'في كلفة انضافت على الأمر — ما بنلغيه');
    await tx.assemblyOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED', finishedAt: new Date() } });
    await audit(tx, { userId, action: 'assembly.cancel', entity: 'AssemblyOrder', entityId: order.id });
    return { ok: true };
  });
}
