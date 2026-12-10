/**
 * Opening an order (02 §4.5 step 1): the product, the warehouse, and the recipe version the product has now (kept even when a newer one is saved later).
 * The screen opens nothing by itself: the order is made by the first «اسحب» or the first «أضف كلفة» (`pullMaterials` / `addAssemblyCost` with `open`).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { fixed, D } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';

type Client = PrismaClient | Prisma.TransactionClient;

export interface OpenInput {
  productItemId: string;
  warehouseId: string;
  /** «كم قطعة؟» when a recipe drove the pull; only a plan, never the output. */
  plannedQty?: string | null;
}

export function openOrder(client: Client, input: OpenInput, userId: string) {
  return inTx(client, async (tx) => {
    const product = await tx.item.findUnique({ where: { id: input.productItemId } });
    if (!product || product.kind !== 'PRODUCT' || !product.isActive) throw new StockError('BAD_INPUT', 'اختار المنتج');
    const wh = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
    if (!wh || !wh.isActive) throw new StockError('BAD_INPUT', 'اختار المخزن');
    const recipe = await tx.recipe.findFirst({
      where: { itemId: product.id, archivedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('assembly_number_seq') AS n`;
    const number = `${await getSetting(tx, 'assembly.numberPrefix')}${String(n).padStart(6, '0')}`;
    const planned = input.plannedQty?.trim() ? D(input.plannedQty) : null;
    const order = await tx.assemblyOrder.create({
      data: { number, kind: 'BUILD', productItemId: product.id, warehouseId: wh.id, recipeVersionId: recipe?.versions[0]?.id ?? null, plannedQty: planned && planned.greaterThan(0) ? fixed(planned, 3) : null, openedById: userId },
    });
    await audit(tx, { userId, action: 'assembly.open', entity: 'AssemblyOrder', entityId: order.id, after: { number, productItemId: product.id, warehouseId: wh.id, recipeVersionId: order.recipeVersionId } });
    return order;
  });
}
