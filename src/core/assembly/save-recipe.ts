/**
 * «احفظها وصفة» (02 §4.5 step 7): offered once, after «جاهز», for a product that has no recipe. It writes version 1 from what the order really used —
 * the pulled quantities net of returns — per piece made, then the screen opens the recipe builder to adjust it. «مش هلّق» ends the offer for that order.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { createRecipe } from '../items/recipes';
import { D, fixed } from '../money/decimal';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { lockOrder, orderFigures } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

/** True when the order is finished, its product has no recipe and the offer was never answered. */
export async function recipeOffered(client: Client, orderId: string): Promise<boolean> {
  const o = await client.assemblyOrder.findUnique({ where: { id: orderId } });
  if (!o || o.status !== 'DONE' || o.recipeOffer !== 'NONE') return false;
  return (await client.recipe.count({ where: { itemId: o.productItemId, archivedAt: null } })) === 0;
}

export function saveAsRecipe(client: Client, orderId: string, userId: string) {
  return inTx(client, async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!(await recipeOffered(tx, orderId))) throw new StockError('NOT_ALLOWED', 'الوصفة ما بتنعرض هون');
    const pieces = D(order.producedQty ?? '0');
    const f = await orderFigures(tx, orderId);
    const lines = f.materials.filter((m) => m.qty.greaterThan(0)).map((m) => ({ materialItemId: m.materialItemId, qty: fixed(m.qty.dividedBy(pieces), 6).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') }));
    if (lines.length === 0) throw new StockError('NOT_ALLOWED', 'ما في مواد مسحوبة نحسب منها وصفة');
    const r = await createRecipe(tx, { itemId: order.productItemId, lines, note: `من أمر التجميع ${order.number}` }, userId);
    await tx.assemblyOrder.update({ where: { id: order.id }, data: { recipeOffer: 'SAVED' } });
    return { productItemId: order.productItemId, recipeId: r.recipeId };
  });
}

export function dismissRecipeOffer(client: Client, orderId: string) {
  return inTx(client, async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status === 'DONE' && order.recipeOffer === 'NONE') await tx.assemblyOrder.update({ where: { id: order.id }, data: { recipeOffer: 'DISMISSED' } });
  });
}
