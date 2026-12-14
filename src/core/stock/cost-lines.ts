/**
 * One cost line of a batch (02 §4.2): a free label from the cost-type list, an amount in the wallet's own currency, the wallet it was paid from, an
 * optional commission. It posts ONE balanced entry — `STOCK_* ← WALLET` (+ the commission pair, flagged) — at the day's rate, and the row keeps the rate
 * and the base values the entry froze. The commission follows its item: it is part of the batch's cost.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { type LineInput, post } from '../ledger/post';
import { type Dec, D, ZERO } from '../money/decimal';
import { baseCurrency } from '../rates/rates';
import { assertAmount } from '../wallets/dates';
import { StockError } from './errors';

export interface CostLineInput {
  costTypeId: string;
  amount: string;
  walletId: string;
  commission?: string;
}

export const stockAccount = (itemKind: string) => (itemKind === 'MATERIAL' ? ('STOCK_MATERIALS' as const) : ('STOCK_FINISHED' as const));

/** The line as typed, checked: a live cost type, a live wallet, a positive amount, a commission that may be zero. */
export async function checkLine(tx: Prisma.TransactionClient, l: CostLineInput) {
  const type = await tx.costType.findUnique({ where: { id: l.costTypeId } });
  if (!type || !type.isActive) throw new StockError('BAD_INPUT', 'اختار نوع الكلفة');
  const wallet = await tx.wallet.findUnique({ where: { id: l.walletId } });
  if (!wallet) throw new StockError('BAD_INPUT', 'اختار المحفظة اللي انحسبت منها الكلفة');
  if (!wallet.isActive) throw new StockError('NOT_ALLOWED', `المحفظة «${wallet.name}» موقوفة`);
  const amount = assertAmount(l.amount, 'مبلغ الكلفة', { positive: true });
  const commission = l.commission?.trim() ? assertAmount(l.commission, 'العمولة') : '0';
  return { type, wallet, amount, commission };
}

export interface PostedLine {
  rowId: string;
  entryId: string;
  amountBase: Dec;
  commissionBase: Dec;
  currencyCode: string;
  rate: Dec;
}

/** Posts the line against the batch and writes its row. `appliesTo` says whether it was spread over every unit or only the ones left. */
export async function postCostLine(
  tx: Prisma.TransactionClient,
  a: { batchId: string; itemKind: string; itemId: string; warehouseId: string; day: string; line: CostLineInput; appliesTo: 'ALL_UNITS' | 'REMAINING_UNITS'; userId: string | null; memo?: string }
): Promise<PostedLine> {
  const c = await checkLine(tx, a.line);
  const id = randomUUID();
  const dims = { itemId: a.itemId, batchId: a.batchId, warehouseId: a.warehouseId };
  const stock = stockAccount(a.itemKind);
  const lines: LineInput[] = [
    { account: stock, amount: c.amount, currencyCode: c.wallet.currencyCode, ...dims },
    { account: 'WALLET', amount: `-${c.amount}`, currencyCode: c.wallet.currencyCode, walletId: c.wallet.id, ...dims },
  ];
  const hasCommission = !D(c.commission).isZero();
  if (hasCommission) {
    lines.push(
      { account: stock, amount: c.commission, currencyCode: c.wallet.currencyCode, isCommission: true, ...dims },
      { account: 'WALLET', amount: `-${c.commission}`, currencyCode: c.wallet.currencyCode, walletId: c.wallet.id, isCommission: true, ...dims }
    );
  }
  const { entry } = await post(tx, { key: `batch-cost:${id}`, occurredOn: a.day, docType: 'BATCH', docId: a.batchId, memo: a.memo, createdById: a.userId, lines });
  const main = entry.lines.find((l) => l.account === stock && !l.isCommission)!;
  const comm = entry.lines.find((l) => l.account === stock && l.isCommission);
  const amountBase = D(main.amountBase);
  const commissionBase = comm ? D(comm.amountBase) : ZERO;
  await tx.batchCostLine.create({
    data: {
      id, batchId: a.batchId, costTypeId: c.type.id, amount: c.amount, currencyCode: c.wallet.currencyCode, rate: D(main.rate).toString(), amountBase: amountBase.toString(), walletId: c.wallet.id,
      commissionAmount: hasCommission ? c.commission : null, commissionBase: hasCommission ? commissionBase.toString() : null, appliesTo: a.appliesTo, journalEntryId: entry.id, createdById: a.userId,
    },
  });
  return { rowId: id, entryId: entry.id, amountBase, commissionBase, currencyCode: c.wallet.currencyCode, rate: D(main.rate) };
}

/** «رصيد افتتاحي»: what a line says when the goods were paid for before the system — a cost type and an amount in the base currency, no wallet, no commission. */
export async function checkOpeningLine(tx: Prisma.TransactionClient, l: Pick<CostLineInput, 'costTypeId' | 'amount' | 'commission'>) {
  const type = await tx.costType.findUnique({ where: { id: l.costTypeId } });
  if (!type || !type.isActive) throw new StockError('BAD_INPUT', 'اختار نوع الكلفة');
  if (l.commission?.trim()) throw new StockError('BAD_INPUT', 'الرصيد الافتتاحي بلا عمولة — اكتب السعر كامل بالمبلغ');
  const amount = assertAmount(l.amount, 'مبلغ الكلفة', { positive: true });
  return { type, amount };
}

/**
 * An opening cost line: ONE balanced entry `STOCK_* ← EQUITY_OPENING` in the base currency (rate 1, no wallet, nothing taken from any wallet). It raises the batch's
 * value and the capital by the same amount; the cost row keeps `walletId = null`. The owner's rule (14/12): goods paid for before the system enter at their own price.
 */
export async function postOpeningCostLine(
  tx: Prisma.TransactionClient,
  a: { batchId: string; itemKind: string; itemId: string; warehouseId: string; day: string; line: Pick<CostLineInput, 'costTypeId' | 'amount' | 'commission'>; userId: string | null; memo?: string }
): Promise<PostedLine> {
  const c = await checkOpeningLine(tx, a.line);
  const id = randomUUID();
  const cur = await baseCurrency(tx);
  const dims = { itemId: a.itemId, batchId: a.batchId, warehouseId: a.warehouseId };
  const stock = stockAccount(a.itemKind);
  const { entry } = await post(tx, {
    key: `batch-cost:${id}`, occurredOn: a.day, docType: 'BATCH', docId: a.batchId, memo: a.memo ? `رصيد افتتاحي — ${a.memo}` : 'رصيد افتتاحي', createdById: a.userId,
    lines: [
      { account: stock, amount: c.amount, currencyCode: cur, ...dims },
      { account: 'EQUITY_OPENING', amount: `-${c.amount}`, currencyCode: cur, ...dims },
    ],
  });
  const main = entry.lines.find((l) => l.account === stock)!;
  const amountBase = D(main.amountBase);
  await tx.batchCostLine.create({
    data: { id, batchId: a.batchId, costTypeId: c.type.id, amount: c.amount, currencyCode: cur, rate: D(main.rate).toString(), amountBase: amountBase.toString(), walletId: null, appliesTo: 'ALL_UNITS', journalEntryId: entry.id, createdById: a.userId },
  });
  return { rowId: id, entryId: entry.id, amountBase, commissionBase: ZERO, currencyCode: cur, rate: D(main.rate) };
}
