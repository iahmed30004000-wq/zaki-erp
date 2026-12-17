'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { setItemAlertLevel } from '@/core/items/alert';
import { db } from '@/core/db';
import { applyAutoLink, createItemForProduct, linkProduct } from '@/core/items/auto-link';
import { ItemError, addComponentUse, addItemUnit, addVariant, archiveItemUnit, createItem, removeComponentUse, setItemActive, setVariantActive, updateItem } from '@/core/items/items';
import type { Kind, Sourcing } from '@/core/items/labels';
import { QtyError } from '@/core/items/quantity';
import { addRecipeVersion, archiveRecipe, createRecipe } from '@/core/items/recipes';

export interface ItemState {
  error?: string;
  ok?: boolean;
  note?: string;
  id?: string;
  version?: number;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** Every refusal the rules give is a sentence for the person; anything else is a real fault and surfaces as one. */
async function run(fn: () => Promise<ItemState | void>, paths: string[]): Promise<ItemState> {
  try {
    const r = (await fn()) ?? {};
    for (const p of paths) revalidatePath(p);
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ItemError || e instanceof QtyError) return { error: e.message };
    throw e;
  }
}

const LIST = '/stock/items';
const ONE = (id: string) => `/stock/items/${id}`;

export async function createItemAction(_prev: ItemState, fd: FormData): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => {
    const item = await createItem(db, {
      name: text(fd, 'name'),
      kind: text(fd, 'kind') as Kind,
      sourcing: (text(fd, 'sourcing') || undefined) as Sourcing | undefined,
      unitId: text(fd, 'unitId') || undefined,
      categoryId: text(fd, 'categoryId') || null,
      sku: text(fd, 'sku') || null,
    }, me.id);
    return { id: item.id };
  }, [LIST]);
}

export async function updateItemAction(id: string, _prev: ItemState, fd: FormData): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => {
    const sourcing = text(fd, 'sourcing');
    await updateItem(db, id, {
      name: text(fd, 'name'),
      sourcing: sourcing ? (sourcing as Sourcing) : undefined,
      categoryId: text(fd, 'categoryId') || null,
      isTest: fd.get('isTest') === 'on',
    }, me.id);
    // «حد التنبيه» rides on the same sheet (only when the field was sent, so an old form never clears it)
    if (fd.has('alertLevel')) await setItemAlertLevel(db, id, text(fd, 'alertLevel'), me.id);
  }, [LIST, ONE(id)]);
}

export async function setItemActiveAction(id: string, active: boolean): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(() => setItemActive(db, id, active, me.id), [LIST, ONE(id)]);
}

export async function addVariantAction(itemId: string, _prev: ItemState, fd: FormData): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  const options = text(fd, 'options').split(/[,،\n]/).map((s) => s.trim()).filter(Boolean);
  return run(async () => { await addVariant(db, itemId, text(fd, 'label') || options.join(' / '), options, me.id); }, [ONE(itemId)]);
}

export async function setVariantActiveAction(itemId: string, variantId: string, active: boolean): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(() => setVariantActive(db, variantId, active, me.id), [ONE(itemId)]);
}

export async function addUnitAction(itemId: string, _prev: ItemState, fd: FormData): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => { await addItemUnit(db, itemId, { label: text(fd, 'label'), num: text(fd, 'num'), den: text(fd, 'den') }, me.id); }, [ONE(itemId)]);
}

export async function archiveUnitAction(itemId: string, unitId: string): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(() => archiveItemUnit(db, unitId, me.id), [ONE(itemId)]);
}

export interface RecipeLineIn { materialItemId: string; qty: string; unitLabel: string }

/** Saves the lines as the product's recipe: the first save makes it, every later save is a new version. */
export async function saveRecipeAction(productId: string, lines: RecipeLineIn[]): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => {
    const current = await db.recipe.findFirst({ where: { itemId: productId, archivedAt: null }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
    const r = current ? await addRecipeVersion(db, current.id, { lines }, me.id) : await createRecipe(db, { itemId: productId, lines }, me.id);
    return { version: r.version };
  }, [ONE(productId)]);
}

export async function archiveRecipeAction(productId: string, recipeId: string): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(() => archiveRecipe(db, recipeId, me.id), [ONE(productId)]);
}

/** The quiet «انربط بالمنتج» made by dropping a component on a product, and its «تراجع». */
export async function addUseAction(productId: string, materialId: string): Promise<void> {
  const me = await requirePermission('items.manage');
  await addComponentUse(db, materialId, productId, me.id);
  revalidatePath(ONE(materialId));
}

export async function removeUseAction(productId: string, materialId: string): Promise<void> {
  const me = await requirePermission('items.manage');
  await removeComponentUse(db, materialId, productId, me.id);
  revalidatePath(ONE(materialId));
}

export async function toggleUseAction(materialId: string, productId: string, on: boolean): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => { await (on ? addComponentUse(db, materialId, productId, me.id) : removeComponentUse(db, materialId, productId, me.id)); }, [ONE(materialId), ONE(productId)]);
}

export async function linkProductAction(omsProductId: string, itemId: string): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(() => linkProduct(db, omsProductId, itemId, me.id), ['/stock/unlinked', LIST]);
}

export async function createForProductAction(omsProductId: string): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => { await createItemForProduct(db, omsProductId, me.id); }, ['/stock/unlinked', LIST]);
}

export async function autoLinkAction(): Promise<ItemState> {
  const me = await requirePermission('items.manage');
  return run(async () => {
    const r = await applyAutoLink(db, me.id);
    return { note: `انربط ${r.linked}، وانعمل ${r.created} صنف جديد، وفي ${r.proposed} بانتظار قرارك` };
  }, ['/stock/unlinked', LIST]);
}
