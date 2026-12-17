'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { baseCurrency, isDay, todayOf } from '@/core/rates/rates';
import { addCost } from '@/core/stock/add-cost';
import type { CostLineInput } from '@/core/stock/cost-lines';
import { StockError } from '@/core/stock/errors';
import { correctPrice, priceBatch } from '@/core/stock/pricing';
import { type ReceiptPreview, previewReceipt, receiveBatch } from '@/core/stock/receive';
import { saveProof } from '@/core/stock/proof';
import { WalletError } from '@/core/wallets/errors';

export interface StockState {
  error?: string;
  ok?: boolean;
  number?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** A refusal of the stock, wallet or ledger rules is a sentence for the person; anything else is a real fault and surfaces as one. */
function sentence(e: unknown): string | null {
  return e instanceof StockError || e instanceof WalletError || e instanceof LedgerError ? e.message : null;
}

/** The cost lines as the form sends them (one JSON field): only the ones with an amount are kept. */
function readLines(fd: FormData): CostLineInput[] {
  try {
    const parsed: unknown = JSON.parse(text(fd, 'lines') || '[]');
    const raw = (Array.isArray(parsed) ? parsed : []).filter((l): l is Partial<CostLineInput> => !!l && typeof l === 'object');
    return raw
      .filter((l) => String(l.amount ?? '').trim())
      .map((l) => ({ costTypeId: String(l.costTypeId ?? ''), amount: String(l.amount ?? ''), walletId: String(l.walletId ?? ''), commission: String(l.commission ?? '') }));
  } catch {
    return [];
  }
}

export async function receiveAction(_prev: StockState, fd: FormData): Promise<StockState> {
  const me = await requirePermission('batches.receive');
  // Cost is a key: a person who may receive but not add a cost saves the receipt «بدون سعر» — the server enforces it, not the form.
  const mayPrice = me.permissions.has('batches.add_cost');
  const variants: { itemVariantId: string; qty: string }[] = [];
  for (const [k, v] of fd.entries()) if (k.startsWith('variant:')) variants.push({ itemVariantId: k.slice(8), qty: String(v) });
  // «رصيد افتتاحي» writes a journal entry against capital: it needs the price key AND the second-hand key (the one that approves an opening count) — checked before anything is saved
  const wantsOpening = text(fd, 'opening') === '1';
  if (wantsOpening && !(mayPrice && me.permissions.has('counts.approve'))) return { error: 'الرصيد الافتتاحي بدو صلاحية «أضف كلفة على دفعة» و«وافق على الجرد» مع بعض' };
  try {
    let proofFileId: string | null = null;
    const file = fd.get('proof');
    if (file instanceof File && file.size > 0) proofFileId = await saveProof(db, { name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, me.id);
    const opening = wantsOpening;
    const costLines = mayPrice ? readLines(fd) : [];
    const b = await receiveBatch(
      db,
      {
        itemId: text(fd, 'itemId'), warehouseId: text(fd, 'warehouseId'), supplierId: text(fd, 'supplierId') || null, day: text(fd, 'day'), qty: text(fd, 'qty'), variants,
        costLines, opening, noPrice: !mayPrice || text(fd, 'noPrice') === '1', proofFileId, proofNote: text(fd, 'proofNote'), note: text(fd, 'note'),
      },
      me.id
    );
    // received from a purchase draft: the reminder is done (only the same item and warehouse close it)
    const draftId = text(fd, 'draftId');
    if (draftId) await db.purchaseDraft.updateMany({ where: { id: draftId, status: 'DRAFT', itemId: text(fd, 'itemId'), warehouseId: text(fd, 'warehouseId') }, data: { status: 'RECEIVED' } });
    revalidatePath('/stock/items');
    revalidatePath('/stock/moves');
    revalidatePath('/stock/purchase-drafts');
    return { ok: true, number: b.number };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

/** «كلفة القطعة» while typing. Without the cost key the figures are never computed; the variants sentence still is. */
export async function previewReceiptAction(fd: FormData): Promise<{ preview?: ReceiptPreview; hint?: string }> {
  const me = await requirePermission('batches.receive');
  const withCost = me.permissions.has('costs.view') && me.permissions.has('batches.add_cost');
  const day = isDay(text(fd, 'day')) ? text(fd, 'day') : await todayOf(db);
  const variants: { qty: string }[] = [];
  for (const [k, v] of fd.entries()) if (k.startsWith('variant:')) variants.push({ qty: String(v) });
  try {
    const preview = await previewReceipt(db, { qty: text(fd, 'qty'), day, variants, hasVariants: text(fd, 'hasVariants') === '1', costLines: withCost ? readLines(fd) : [], opening: text(fd, 'opening') === '1' && me.permissions.has('counts.approve'), allowUnrated: true }, await baseCurrency(db));
    return { preview };
  } catch (e) {
    const s = sentence(e);
    if (s) return { hint: s };
    return { hint: 'اكتب الأرقام بشكل صحيح' };
  }
}

export async function addCostAction(batchId: string, _prev: StockState, fd: FormData): Promise<StockState> {
  const me = await requirePermission('batches.add_cost');
  try {
    await addCost(db, { batchId, line: { costTypeId: text(fd, 'costTypeId'), amount: text(fd, 'amount'), walletId: text(fd, 'walletId'), commission: text(fd, 'commission') }, day: text(fd, 'day') }, me.id);
    revalidatePath('/stock/items');
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function priceBatchAction(batchId: string, _prev: StockState, fd: FormData): Promise<StockState> {
  const me = await requirePermission('batches.add_cost');
  try {
    await priceBatch(db, { batchId, lines: readLines(fd), day: text(fd, 'day') }, me.id);
    revalidatePath('/stock/items');
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}

export async function correctPriceAction(batchId: string, _prev: StockState, fd: FormData): Promise<StockState> {
  const me = await requirePermission('batches.add_cost');
  try {
    await correctPrice(db, { batchId, walletId: text(fd, 'walletId'), amount: text(fd, 'amount'), reason: text(fd, 'reason'), day: text(fd, 'day') }, me.id);
    revalidatePath('/stock/items');
    return { ok: true };
  } catch (e) {
    const s = sentence(e);
    if (s) return { error: s };
    throw e;
  }
}
