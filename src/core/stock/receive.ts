/**
 * Receiving a batch (02 §4.1–4.4). One purchase is one batch with its own count, its own price and its own free cost lines; it never blends with the
 * batch before it. It posts one entry per cost line (`STOCK_* ← WALLET`, commission inside), one `StockMove RECEIPT` per variant, and the batch's value is the
 * sum of what the entries froze:
 *
 *     unit cost = (Σ line.amountBase + Σ commissionBase) ÷ qty        (six places)
 *
 * A receipt carries a photo or a written reason for having none. «استلام بدون سعر» is a batch with no cost lines: flagged, outside every cost figure, until
 * its price is written once (`pricing.ts`).
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { split } from '../money/split';
import { rateFor, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount, assertRealDay, momentInZone } from '../wallets/dates';
import { type CostLineInput, checkOpeningLine, postCostLineMayBeUnrated, postOpeningCostLine } from './cost-lines';
import { StockError } from './errors';
import { afterReceipt } from './mirror/after';
import { settleEarlierLots } from './mirror/before-opening';
import { writeMove } from './moves';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export interface ReceiveInput {
  itemId: string;
  warehouseId: string;
  supplierId?: string | null;
  /** The real day, «YYYY-MM-DD». */
  day: string;
  qty: string;
  /** One row per variant when the item has variants; the quantities must add up to `qty`. */
  variants?: { itemVariantId: string; qty: string }[];
  costLines?: CostLineInput[];
  /** «بدون سعر»: no cost lines on purpose. Without it, a receipt with no cost lines is refused. */
  noPrice?: boolean;
  /**
   * «رصيد افتتاحي»: the goods were paid for before the system. Every cost line is `STOCK ← EQUITY_OPENING` in the base currency — no wallet, no commission, nothing taken
   * from any wallet; the stock and the capital rise by the price. It needs a price (it cannot go with «بدون سعر»).
   */
  opening?: boolean;
  proofFileId?: string | null;
  proofNote?: string;
  note?: string;
}

/** The moment a real day is registered at: now if it is today, else noon in the owner's zone, so the day never slips across midnight. */
export async function momentOf(client: Client, day: string, now = new Date()): Promise<Date> {
  if (day === (await todayOf(client, now))) return now;
  return momentInZone(await getSetting(client, 'timezone'), day, '12:00');
}

/** The sentence of 02 §4.4 when the variants do not add up to the batch. */
export function variantsProblem(total: string, variants: { qty: string }[]): string | null {
  const got = sum(variants.map((v) => D(v.qty)));
  const want = D(total);
  if (got.equals(want)) return null;
  const d = want.minus(got);
  return `المجموع ${got.toString()} والدفعة ${want.toString()} — الفرق ${d.abs().toString()}`;
}

/**
 * Fix 1b: a receipt is either every line rated or every line waiting for a rate — never half: a rated line would raise the stock in the ledger while the batch has no
 * value. Returns the sentence when the wallets' currencies are mixed (some with a rate for the day, some without). Used by the save and by the preview, so they agree.
 */
export async function mixedRateProblem(client: Client, day: string, walletIds: string[]): Promise<string | null> {
  if (walletIds.length < 2) return null;
  const wallets = await client.wallet.findMany({ where: { id: { in: walletIds } }, select: { currencyCode: true } });
  const checked = await Promise.all([...new Set(wallets.map((w) => w.currencyCode))].map(async (code) => [code, !!(await rateFor(client, day, code))] as const));
  if (!(checked.some(([, ok]) => ok) && checked.some(([, ok]) => !ok))) return null;
  return `ما في سعر صرف لـ${checked.filter(([, ok]) => !ok).map(([code]) => code).join('، ')} بهاليوم وباقي الكلف إلها سعر — اكتب سعر الصرف من «أسعار الصرف» أو خلّي كل كلف الدفعة بعملة وحدة`;
}

async function checkReceipt(tx: Prisma.TransactionClient, input: ReceiveInput) {
  const item = await tx.item.findUnique({ where: { id: input.itemId }, include: { variants: { where: { isActive: true } } } });
  if (!item || !item.isActive) throw new StockError('BAD_INPUT', 'اختار الصنف');
  const wh = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
  if (!wh || !wh.isActive) throw new StockError('BAD_INPUT', 'اختار المخزن');
  const supplierId = input.supplierId?.trim() || null;
  if (supplierId && !(await tx.supplier.findUnique({ where: { id: supplierId } }))) throw new StockError('BAD_INPUT', 'المورّد أو المصنع مو موجود');
  const day = await assertRealDay(tx, input.day);
  const qty = assertAmount(input.qty, 'الكمية', { positive: true });

  const variants: { itemVariantId: string; qty: string }[] = [];
  if (item.hasVariants) {
    const seen = new Set<string>();
    for (const v of input.variants ?? []) {
      const q = v.qty.trim() ? assertAmount(v.qty, 'كمية اللون أو المقاس') : '0';
      if (D(q).isZero()) continue;
      if (!item.variants.some((x) => x.id === v.itemVariantId)) throw new StockError('BAD_INPUT', 'في لون أو مقاس مو تابع للصنف');
      if (seen.has(v.itemVariantId)) throw new StockError('BAD_INPUT', 'اللون أو المقاس انكتب مرتين');
      seen.add(v.itemVariantId);
      variants.push({ itemVariantId: v.itemVariantId, qty: q });
    }
    if (variants.length === 0) throw new StockError('VARIANTS', 'اكتب كمية كل لون ومقاس — مجموعها لازم يساوي كمية الدفعة');
    const problem = variantsProblem(qty, variants);
    if (problem) throw new StockError('VARIANTS', problem);
  } else if ((input.variants ?? []).some((v) => !D(v.qty.trim() || '0').isZero())) {
    throw new StockError('BAD_INPUT', 'هالصنف بلا ألوان ومقاسات');
  }

  const proofNote = clean(input.proofNote);
  const proofFileId = input.proofFileId?.trim() || null;
  if (proofFileId && !(await tx.proofFile.findUnique({ where: { id: proofFileId }, select: { id: true } }))) throw new StockError('BAD_INPUT', 'صورة الإيصال مو موجودة');
  const minChars = await getSetting(tx, 'stock.minProofNoteChars');
  if (!proofFileId && [...proofNote].length < minChars) throw new StockError('NO_PROOF', 'حط صورة الإيصال، أو اكتب ليش ما في صورة');

  const lines = input.costLines ?? [];
  if (input.opening && input.noPrice) throw new StockError('BAD_INPUT', 'الرصيد الافتتاحي لازم يكون له سعر — اختار «بسعر» أو «بدون سعر»، مش الاتنين');
  if (lines.length === 0 && !input.noPrice) throw new StockError('BAD_INPUT', 'أضف كلفة للدفعة، أو اختار «بدون سعر»');
  return { item, wh, supplierId, day, qty, variants, proofNote: proofNote || null, proofFileId, lines };
}

export function receiveBatch(client: Client, input: ReceiveInput, userId: string | null) {
  return inTx(client, async (tx) => {
    const c = await checkReceipt(tx, input);
    if (!input.opening) {
      const mixed = await mixedRateProblem(tx, c.day, c.lines.map((l) => l.walletId));
      if (mixed) throw new StockError('BAD_INPUT', mixed);
    }
    const at = await momentOf(tx, c.day);
    // the first goods of this item here, as an opening: what shipped before today is not on the shelf that is being entered
    if (input.opening && !(await tx.batch.findFirst({ where: { warehouseId: c.wh.id, itemId: c.item.id }, select: { id: true } }))) await settleEarlierLots(tx, { warehouseId: c.wh.id, itemId: c.item.id, until: new Date() });
    const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('batch_number_seq') AS n`;
    const number = `${await getSetting(tx, 'stock.batchPrefix')}${String(n).padStart(6, '0')}`;
    const id = randomUUID();
    await tx.batch.create({
      data: {
        id, number, itemId: c.item.id, warehouseId: c.wh.id, kind: 'PURCHASE', status: 'OPEN', supplierId: c.supplierId, receivedAt: at, fifoAt: at, qtyIn: c.qty, qtyOnHand: c.qty, valueBase: '0',
        note: clean(input.note) || null, costPending: true, proofFileId: c.proofFileId, proofNote: c.proofNote, createdById: userId,
      },
    });
    for (const v of c.variants) await tx.batchVariantQty.create({ data: { batchId: id, itemVariantId: v.itemVariantId, qtyIn: v.qty, qtyOnHand: v.qty } });

    let total: Dec = ZERO;
    // Fix 1b: a wallet whose currency has no rate for the day does not refuse the receipt. Its line is written unrated (the wallet is true in its own currency at once)
    // and the batch waits `costPending` — outside every cost figure and the capital, value 0 — until the rating pass gives the line its rate. Never a guessed rate.
    let waitsForRate = false;
    let ratedLines = 0;
    for (const line of c.lines) {
      const where = { batchId: id, itemKind: c.item.kind, itemId: c.item.id, warehouseId: c.wh.id, day: c.day, line, userId, memo: `${number} — ${c.item.name}` };
      const p = input.opening ? await postOpeningCostLine(tx, where) : await postCostLineMayBeUnrated(tx, { ...where, appliesTo: 'ALL_UNITS' });
      if (p.amountBase === null) waitsForRate = true;
      else ratedLines += 1;
      if (p.amountBase !== null) total = total.plus(p.amountBase).plus(p.commissionBase ?? ZERO);
    }
    // the batch is born `costPending` (the database lets it go priced ONCE, never back): it is released here only when every line has its rate
    // a rate typed between the mixed check and the post would leave a half-priced batch: refuse, the transaction rolls back
    if (waitsForRate && ratedLines > 0) throw new StockError('BAD_INPUT', 'سعر الصرف تغيّر أثناء الحفظ — جرّب مرة ثانية.');
    if (waitsForRate) total = ZERO; // every line waited
    else if (c.lines.length > 0) await tx.batch.update({ where: { id }, data: { valueBase: fixed(total, 6), costPending: false } });

    // one RECEIPT move per variant (the value split by quantity, adding up to the batch's), or one for an item without variants
    const parts = c.variants.length ? split(total, c.variants.map((v) => v.qty), 6) : [total];
    const rows = c.variants.length ? c.variants.map((v, i) => ({ variantId: v.itemVariantId as string | null, qty: v.qty, value: parts[i]! })) : [{ variantId: null as string | null, qty: c.qty, value: total }];
    for (const r of rows) {
      await writeMove(tx, { at, warehouseId: c.wh.id, itemId: c.item.id, itemVariantId: r.variantId, batchId: id, type: 'RECEIPT', qty: r.qty, valueBase: r.value, docType: 'BATCH', docId: id, key: `receipt:${id}:${r.variantId ?? ''}`, userId });
    }
    await afterReceipt(tx, { op: 'RECEIPT', ops: rows.map((r) => ({ warehouseId: c.wh.id, itemId: c.item.id, variantId: r.variantId, qty: D(r.qty) })), doc: { type: 'BATCH', id, number }, idKey: id });
    await audit(tx, { userId, action: 'batch.receive', entity: 'Batch', entityId: id, after: { number, itemId: c.item.id, warehouseId: c.wh.id, qty: c.qty, day: c.day, opening: !!input.opening, valueBase: fixed(total, 6), costPending: c.lines.length === 0 || waitsForRate, waitsForRate, lines: c.lines.length } });
    return (await tx.batch.findUnique({ where: { id } }))!;
  });
}

export interface ReceiptPreview {
  baseCurrency: string;
  lines: { label: string; amountBase: string; commissionBase: string }[];
  total: string;
  qty: string;
  /** Null while there is no price (no cost lines) or no quantity. */
  unitCost: string | null;
  variantsProblem: string | null;
  missing: string | null;
  /** Fix 1b: a line whose currency has no rate for the day — the receipt still saves, as «بدون سعر», until a rate is typed. */
  pendingRate: string | null;
}

/** «كلفة القطعة» before it is saved: the same arithmetic on the numbers typed so far, at the day's rates. Writes nothing. */
export async function previewReceipt(client: Client, input: { qty: string; day: string; variants?: { qty: string }[]; hasVariants?: boolean; costLines?: CostLineInput[]; opening?: boolean; allowUnrated?: boolean }, base: string): Promise<ReceiptPreview> {
  const out: ReceiptPreview = { baseCurrency: base, lines: [], total: '0', qty: input.qty, unitCost: null, variantsProblem: null, missing: null, pendingRate: null };
  let total: Dec = ZERO;
  let pending = false;
  if (input.allowUnrated && !input.opening) {
    const mixed = await mixedRateProblem(client, input.day, (input.costLines ?? []).filter((l) => l.walletId && l.amount.trim()).map((l) => l.walletId));
    if (mixed) out.missing = mixed;
  }
  for (const l of input.costLines ?? []) {
    if (input.opening) {
      // an opening line is already in the base currency: no wallet, no rate, no commission
      if (!l.amount.trim()) continue;
      const checked = await checkOpeningLine(client as Prisma.TransactionClient, l);
      const a = D(checked.amount);
      total = total.plus(a);
      out.lines.push({ label: checked.type.name, amountBase: fixed(a, 6), commissionBase: fixed(ZERO, 6) });
      continue;
    }
    if (!l.walletId || !l.amount.trim()) continue;
    const wallet = await client.wallet.findUnique({ where: { id: l.walletId } });
    const type = l.costTypeId ? await client.costType.findUnique({ where: { id: l.costTypeId } }) : null;
    if (!wallet) continue;
    const day = input.day;
    const r = await rateFor(client, day, wallet.currencyCode);
    if (!r) {
      if (input.allowUnrated) {
        // the receipt screen: it saves anyway, the wallet is true in its own currency, the batch waits for a rate (no guess, no zero)
        assertAmount(l.amount, 'مبلغ الكلفة', { positive: true });
        if (l.commission?.trim()) assertAmount(l.commission, 'العمولة');
        out.pendingRate = `ما في سعر صرف لـ${wallet.currencyCode} بهاليوم — الدفعة بتنحفظ «بدون سعر» والمبلغ بينسحب من المحفظة بعملتها، وبتضل بدون سعر لحد ما تكتب سعر الصرف من «أسعار الصرف» ويتحسب سعرها`;
        pending = true;
        continue;
      }
      out.missing = `ما في سعر صرف لـ${wallet.currencyCode} بهاليوم — اكتبه من «أسعار الصرف»`;
      continue;
    }
    const amount = assertAmount(l.amount, 'مبلغ الكلفة', { positive: true });
    const commission = l.commission?.trim() ? assertAmount(l.commission, 'العمولة') : '0';
    const rate = D(String(r.rate));
    const a = round6(D(amount).times(rate)), c = round6(D(commission).times(rate));
    total = total.plus(a).plus(c);
    out.lines.push({ label: type?.name ?? 'كلفة', amountBase: fixed(a, 6), commissionBase: fixed(c, 6) });
  }
  out.total = fixed(total, 6);
  const qty = input.qty.trim() ? assertAmount(input.qty, 'الكمية') : '0';
  out.qty = qty;
  if (!pending && !D(qty).isZero() && out.lines.length > 0) out.unitCost = fixed(round6(total.dividedBy(D(qty))), 6);
  if (input.hasVariants) out.variantsProblem = D(qty).isZero() ? null : variantsProblem(qty, (input.variants ?? []).filter((v) => v.qty.trim()).map((v) => ({ qty: assertAmount(v.qty, 'كمية اللون أو المقاس') })));
  return out;
}
