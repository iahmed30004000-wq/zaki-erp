/**
 * Transfers between two of our warehouses (02 §4.6). The shared pieces: the words of the states, the lock, the checking of the lines as typed, and the one
 * way a cost of a transfer is posted (`TRANSIT ← WALLET`, the commission riding with it) — a cost lands in the value of the units that arrive, and only there.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { type LineInput, post } from '../ledger/post';
import { D, ZERO } from '../money/decimal';
import { type CostLineInput, checkLine, stockAccount } from '../stock/cost-lines';
import { StockError } from '../stock/errors';
import { assertAmount, assertRealDay } from '../wallets/dates';

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'مسودة',
  AWAITING_COUNTER: 'بانتظار العدّاد',
  SENT: 'بالطريق',
  RECEIVED: 'وصل',
  RECEIVED_WITH_DIFFERENCE: 'وصل بفرق',
  CANCELLED: 'ملغي',
};

export interface LineInput0 {
  itemId: string;
  itemVariantId?: string | null;
  qty: string;
}

export const accountOf = stockAccount;

export async function lockTransfer(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT id FROM transfer WHERE id = ${id} FOR UPDATE`;
  const t = await tx.transfer.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } }, costs: true } });
  if (!t) throw new StockError('NOT_FOUND', 'النقل مو موجود');
  return t;
}

/** The lines as typed: live items, a variant where the item has them, a positive quantity, no pair twice. */
export async function checkLines(tx: Prisma.TransactionClient, lines: LineInput0[]) {
  if (lines.length === 0) throw new StockError('BAD_INPUT', 'أضف صنف واحد على الأقل');
  const seen = new Set<string>();
  const out: { itemId: string; itemVariantId: string | null; qty: string; kind: string }[] = [];
  for (const l of lines) {
    const item = await tx.item.findUnique({ where: { id: l.itemId }, include: { variants: true } });
    if (!item || !item.isActive) throw new StockError('BAD_INPUT', 'اختار الصنف');
    const variantId = l.itemVariantId?.trim() || null;
    if (item.hasVariants && !variantId) throw new StockError('BAD_INPUT', `اختار اللون أو المقاس لـ«${item.name}»`);
    if (!item.hasVariants && variantId) throw new StockError('BAD_INPUT', `«${item.name}» بلا ألوان ومقاسات`);
    if (variantId && !item.variants.some((v) => v.id === variantId)) throw new StockError('BAD_INPUT', 'في لون أو مقاس مو تابع للصنف');
    const key = `${item.id}|${variantId ?? ''}`;
    if (seen.has(key)) throw new StockError('BAD_INPUT', `«${item.name}» انكتب مرتين`);
    seen.add(key);
    out.push({ itemId: item.id, itemVariantId: variantId, qty: assertAmount(l.qty, `كمية «${item.name}»`, { positive: true }), kind: item.kind });
  }
  return out;
}

export async function checkWarehouses(tx: Prisma.TransactionClient, fromId: string, toId: string) {
  if (!fromId || !toId) throw new StockError('BAD_INPUT', 'اختار المخزن اللي بينبعت منه واللي بيوصل له');
  if (fromId === toId) throw new StockError('BAD_INPUT', 'المخزنين نفس المخزن — اختار مخزنين مختلفين');
  for (const id of [fromId, toId]) {
    const w = await tx.warehouse.findUnique({ where: { id } });
    if (!w) throw new StockError('BAD_INPUT', 'المخزن مو موجود');
    if (!w.isActive) throw new StockError('NOT_ALLOWED', `المخزن «${w.name}» موقوف`);
  }
}

/** Pays one cost of a transfer from a wallet into the value that is on the road. Returns the row's base amounts. */
export async function postTransferCost(
  tx: Prisma.TransactionClient,
  a: { transferId: string; number: string; fromWarehouseId: string; phase: 'SEND' | 'ROAD' | 'RECEIVE'; line: CostLineInput; day: string; userId: string }
) {
  const c = await checkLine(tx, a.line);
  const day = await assertRealDay(tx, a.day);
  const id = randomUUID();
  const cur = c.wallet.currencyCode;
  const dims = { transferId: a.transferId };
  const lines: LineInput[] = [
    { account: 'TRANSIT', amount: c.amount, currencyCode: cur, ...dims },
    { account: 'WALLET', amount: `-${c.amount}`, currencyCode: cur, walletId: c.wallet.id, ...dims },
  ];
  const hasCommission = !D(c.commission).isZero();
  if (hasCommission) {
    lines.push(
      { account: 'TRANSIT', amount: c.commission, currencyCode: cur, isCommission: true, ...dims },
      { account: 'WALLET', amount: `-${c.commission}`, currencyCode: cur, walletId: c.wallet.id, isCommission: true, ...dims }
    );
  }
  const { entry } = await post(tx, { key: `transfer-cost:${id}`, occurredOn: day, docType: 'TRANSFER', docId: a.transferId, memo: `${a.number} — ${c.type.name}`, createdById: a.userId, lines });
  const main = entry.lines.find((l) => l.account === 'TRANSIT' && !l.isCommission)!;
  const comm = entry.lines.find((l) => l.account === 'TRANSIT' && l.isCommission);
  await tx.transferCost.create({
    data: {
      id, transferId: a.transferId, phase: a.phase, costTypeId: c.type.id, amount: c.amount, currencyCode: cur, rate: D(main.rate).toString(), amountBase: D(main.amountBase).toString(), walletId: c.wallet.id,
      commissionAmount: hasCommission ? c.commission : null, commissionBase: comm ? D(comm.amountBase).toString() : null, journalEntryId: entry.id, createdById: a.userId,
    },
  });
  return { id, amountBase: D(main.amountBase), commissionBase: comm ? D(comm.amountBase) : ZERO };
}

export const TRANSFER_NUMBER = (prefix: string, n: bigint) => `${prefix}${String(n).padStart(6, '0')}`;
