'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { orderFigures } from '@/core/assembly/common';
import { addAssemblyCost, reverseAssemblyCost } from '@/core/assembly/cost';
import { cancelOrder, finishOrder } from '@/core/assembly/finish';
import { pullMaterials, returnPull } from '@/core/assembly/pull';
import { dismissRecipeOffer, saveAsRecipe } from '@/core/assembly/save-recipe';
import { type ComponentsAnswer, type PullPreview, componentsFor, previewPull } from '@/core/assembly/suggest';
import { requirePermission } from '@/core/auth/guard';
import { requestDamage } from '@/core/damage/request';
import { db } from '@/core/db';
import { ItemError, addComponentUse } from '@/core/items/items';
import { LedgerError } from '@/core/ledger/errors';
import { D, fixed } from '@/core/money/decimal';
import { round6 } from '@/core/money/round';
import { StockError } from '@/core/stock/errors';
import { WalletError } from '@/core/wallets/errors';

export interface AssemblyState {
  error?: string;
  ok?: boolean;
  /** Where the screen goes next (the recipe builder after «احفظها وصفة»). */
  next?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const sentence = (e: unknown): string | null => (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError || e instanceof ItemError ? e.message : null);

function readLines(fd: FormData): { materialItemId: string; qty: string }[] {
  try {
    return (JSON.parse(text(fd, 'lines') || '[]') as { materialItemId?: string; qty?: string }[]).filter((l) => l.materialItemId && String(l.qty ?? '').trim()).map((l) => ({ materialItemId: String(l.materialItemId), qty: String(l.qty) }));
  } catch {
    return [];
  }
}

/** The components of a product in a warehouse, with the lot and the price (only for the cost key). */
export async function componentsAction(productId: string, warehouseId: string, all: boolean, pieces = ''): Promise<ComponentsAnswer> {
  const me = await requirePermission('assembly.open');
  return componentsFor(db, { productId, warehouseId, all, pieces, withCost: me.permissions.has('costs.view') });
}

export async function previewPullAction(warehouseId: string, lines: { materialItemId: string; qty: string }[]): Promise<PullPreview> {
  const me = await requirePermission('assembly.pull');
  return previewPull(db, { warehouseId, lines, withCost: me.permissions.has('costs.view') });
}

/** The new-order screen's «اسحب»: the order is made by this press; the person lands on its page. */
export async function newOrderAction(_prev: AssemblyState, fd: FormData): Promise<AssemblyState> {
  const me = await requirePermission('assembly.open');
  if (!me.permissions.has('assembly.pull')) return { error: 'ما عندك صلاحية تسحب مكوّنات' };
  let id: string;
  try {
    const r = await pullMaterials(db, { open: { productItemId: text(fd, 'productId'), warehouseId: text(fd, 'warehouseId'), plannedQty: text(fd, 'planned') || null }, lines: readLines(fd) }, me.id);
    id = r.orderId;
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
  revalidatePath('/stock/assembly');
  redirect(`/stock/assembly/${id}`);
}

async function guarded(fn: () => Promise<AssemblyState | void>, paths: string[]): Promise<AssemblyState> {
  try {
    const r = await fn();
    for (const p of paths) revalidatePath(p);
    return r ?? { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function pullMoreAction(orderId: string, _prev: AssemblyState, fd: FormData): Promise<AssemblyState> {
  const me = await requirePermission('assembly.pull');
  return guarded(async () => void (await pullMaterials(db, { orderId, lines: readLines(fd) }, me.id)), [`/stock/assembly/${orderId}`]);
}

export async function returnAction(orderId: string, pullNo: number, materialItemId: string): Promise<AssemblyState> {
  const me = await requirePermission('assembly.pull');
  return guarded(async () => void (await returnPull(db, { orderId, pullNo, materialItemId: materialItemId || null }, me.id)), [`/stock/assembly/${orderId}`]);
}

export async function costAction(orderId: string, _prev: AssemblyState, fd: FormData): Promise<AssemblyState> {
  const me = await requirePermission('batches.add_cost');
  return guarded(
    async () => void (await addAssemblyCost(db, { orderId, line: { costTypeId: text(fd, 'costTypeId'), amount: text(fd, 'amount'), walletId: text(fd, 'walletId'), commission: text(fd, 'commission') }, day: text(fd, 'day') }, me.id)),
    [`/stock/assembly/${orderId}`]
  );
}

export async function reverseCostAction(orderId: string, costId: string, _prev: AssemblyState, fd: FormData): Promise<AssemblyState> {
  const me = await requirePermission('batches.add_cost');
  return guarded(async () => void (await reverseAssemblyCost(db, { costId, orderId, reason: text(fd, 'reason') }, me.id)), [`/stock/assembly/${orderId}`]);
}

export async function finishAction(orderId: string, _prev: AssemblyState, fd: FormData): Promise<AssemblyState> {
  const me = await requirePermission('assembly.finish');
  const variants: { itemVariantId: string; qty: string }[] = [];
  for (const [k, v] of fd.entries()) if (k.startsWith('variant:')) variants.push({ itemVariantId: k.slice(8), qty: String(v) });
  return guarded(async () => void (await finishOrder(db, { orderId, pieces: text(fd, 'pieces'), variants, wasteNote: text(fd, 'wasteNote') }, me.id)), [`/stock/assembly/${orderId}`, '/stock/assembly', '/stock/items']);
}

/** «لو خلصت هلّق: كلفة القطعة = …» while the pieces are typed. */
export async function previewFinishAction(orderId: string, pieces: string): Promise<{ unitCost: string | null }> {
  const me = await requirePermission('assembly.finish');
  if (!me.permissions.has('costs.view')) return { unitCost: null };
  const o = await db.assemblyOrder.findUnique({ where: { id: orderId } });
  const n = pieces.trim().replace(/,/g, '');
  if (!o || !/^\d+(\.\d{1,3})?$/.test(n) || D(n).isZero()) return { unitCost: null };
  const f = await orderFigures(db, orderId);
  return { unitCost: fixed(round6(f.wip.dividedBy(D(n))), 6) };
}

export async function cancelAction(orderId: string): Promise<AssemblyState> {
  const me = await requirePermission('assembly.open');
  return guarded(async () => void (await cancelOrder(db, orderId, me.id)), [`/stock/assembly/${orderId}`, '/stock/assembly']);
}

export async function saveRecipeAction(orderId: string): Promise<AssemblyState> {
  const me = await requirePermission('items.manage');
  return guarded(async () => {
    const r = await saveAsRecipe(db, orderId, me.id);
    return { ok: true, next: `/stock/items/${r.productItemId}` };
  }, [`/stock/assembly/${orderId}`]);
}

export async function dismissOfferAction(orderId: string): Promise<AssemblyState> {
  await requirePermission('assembly.finish');
  return guarded(async () => void (await dismissRecipeOffer(db, orderId)), [`/stock/assembly/${orderId}`]);
}

/** «اربطه بـ{المنتج}»: the reference only suggests, and it is added on the spot. */
export async function linkUseAction(materialItemId: string, productItemId: string): Promise<{ error?: string }> {
  const me = await requirePermission('items.manage');
  try {
    await addComponentUse(db, materialItemId, productItemId, me.id);
    return {};
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

/** «انكسر منه» (decision 1 of 26/12): a component broke inside this open order. It asks the second hand; once approved only it is written off and pulled again. */
export async function brokeAction(orderId: string, materialItemId: string, _prev: AssemblyState, fd: FormData): Promise<AssemblyState> {
  const me = await requirePermission('damage.request');
  return guarded(
    async () => void (await requestDamage(db, { targetKind: 'ORDER_COMPONENT', assemblyOrderId: orderId, componentItemId: materialItemId, qty: text(fd, 'qty'), reasonId: text(fd, 'reasonId'), note: text(fd, 'note') }, me.id)),
    [`/stock/assembly/${orderId}`, '/stock/damage']
  );
}
