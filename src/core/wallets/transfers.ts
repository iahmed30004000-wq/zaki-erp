/**
 * Transfers between two wallets (02 §5.3–5.4): `WALLET(to) ← WALLET(from)`, a commission `EXPENSE ← WALLET(from)` (type «عمولات تحويل»),
 * and whatever the two base amounts leave over goes to an explicit `FX_DIFF` line — the ledger never invents one.
 * Typed: the amount out, then EITHER the rate OR the amount in. Typing both is refused; the other is derived and shown.
 * A transfer is written once (a trigger refuses a change); undoing it is one reversing entry for both legs.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { reverse } from '../ledger/reverse';
import { type Dec, D, Decimal, fixed } from '../money/decimal';
import { round3, round6 } from '../money/round';
import { baseCurrency, dateToDay, dayToDate, rateFor } from '../rates/rates';
import { inTx } from '../tx';
import { assertAmount, assertRealDay } from './dates';
import { WalletError } from './errors';
import { commissionTypeId } from './movements';
import { nextTransferNumber } from './numbering';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export interface NewTransfer {
  fromWalletId: string;
  toWalletId: string;
  amountOut: string;
  /** Units of the receiving currency for one of the sending one. */
  rate?: string;
  amountIn?: string;
  commission?: string;
  /** The name of the expense type the commission is booked under, when it is not the transfers' own (an ad top-up's). */
  commissionType?: string;
  day: string;
  note?: string;
}

/** What the typed figures mean: the other one of rate / amount in, derived. Pure, so a screen shows it live and the posting uses the same. */
export function deriveTransfer(input: { amountOut: string; rate?: string; amountIn?: string; sameCurrency: boolean }): { rate: Dec; amountIn: Dec } {
  const out = D(input.amountOut);
  const rate = input.rate?.trim();
  const amountIn = input.amountIn?.trim();
  if (rate && amountIn) throw new WalletError('BOTH_TYPED', 'كتبت السعر والمبلغ الواصل مع بعض — امسح واحد منهم والتاني بينحسب لحاله');
  if (!rate && !amountIn) {
    if (input.sameCurrency) return { rate: new Decimal(1), amountIn: out };
    throw new WalletError('BAD_INPUT', 'اكتب السعر أو المبلغ الواصل — المحفظتين بعملتين مختلفتين');
  }
  if (rate) {
    const r = D(assertDecimal(rate, 'السعر'));
    if (!r.greaterThan(0)) throw new WalletError('BAD_INPUT', 'السعر لازم يكون أكبر من صفر');
    return { rate: r, amountIn: round3(out.times(r)) };
  }
  const inn = D(assertAmount(amountIn!, 'المبلغ الواصل', { positive: true }));
  return { rate: inn.dividedBy(out).toDecimalPlaces(12, Decimal.ROUND_HALF_UP), amountIn: inn };
}

function assertDecimal(text: string, what: string): string {
  const t = text.trim().replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/,/g, '');
  if (!/^\d+(\.\d{1,12})?$/.test(t)) throw new WalletError('BAD_INPUT', `${what}: اكتب رقم (حتى 12 منزلة بعد الفاصلة)`);
  return t;
}

export function createTransfer(client: Client, input: NewTransfer, userId: string) {
  return inTx(client, async (tx) => {
    if (input.fromWalletId === input.toWalletId) throw new WalletError('BAD_INPUT', 'اختار محفظتين مختلفتين');
    const [from, to] = await Promise.all([tx.wallet.findUnique({ where: { id: input.fromWalletId } }), tx.wallet.findUnique({ where: { id: input.toWalletId } })]);
    if (!from || !to) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (!from.isActive || !to.isActive) throw new WalletError('STOPPED', 'في محفظة موقوفة');
    const out = assertAmount(input.amountOut, 'المبلغ الطالع', { positive: true });
    const commission = input.commission?.trim() ? assertAmount(input.commission, 'العمولة') : '0';
    const day = await assertRealDay(tx, input.day);
    const same = from.currencyCode === to.currencyCode;
    const d = deriveTransfer({ amountOut: out, rate: input.rate, amountIn: input.amountIn, sameCurrency: same });
    if (!d.amountIn.greaterThan(0)) throw new WalletError('BAD_INPUT', 'المبلغ الواصل طلع صفر — راجع السعر');
    if (same && !d.amountIn.equals(D(out))) throw new WalletError('BAD_INPUT', 'المحفظتين بنفس العملة: الواصل بيساوي الطالع. إذا في أجرة سجّلها كعمولة');

    // The two sides at the day's rates; the base difference is the explicit FX line.
    const base = await baseCurrency(tx);
    const rateA = await rateFor(tx, day, from.currencyCode);
    const rateB = await rateFor(tx, day, to.currencyCode);
    const waiting = !rateA || !rateB; // Fix 1c-4: a currency with no rate no longer stops the transfer — it is saved unrated and the rating pass finishes it

    const id = randomUUID();
    const number = await nextTransferNumber(tx);
    const lines: LineInput[] = [
      { account: 'WALLET', amount: `-${out}`, currencyCode: from.currencyCode, walletId: from.id, countryId: from.countryId },
      { account: 'WALLET', amount: fixed(d.amountIn, 3), currencyCode: to.currencyCode, walletId: to.id, countryId: to.countryId },
    ];
    if (waiting) {
      // Each currency balances by itself through «فرق صرف» (+out, −in); once both rates exist the base total of those two lines is exactly the difference the rated path writes.
      if (!same) {
        lines.push(
          { account: 'FX_DIFF', amount: fixed(D(out), 3), currencyCode: from.currencyCode, walletId: from.id },
          { account: 'FX_DIFF', amount: `-${fixed(d.amountIn, 3)}`, currencyCode: to.currencyCode, walletId: to.id }
        );
      }
    } else {
      const outBase = round6(D(out).times(rateA!.rate));
      const inBase = round6(d.amountIn.times(rateB!.rate));
      const fx = outBase.minus(inBase);
      if (!fx.isZero()) {
        // An amount has three places, a base figure six: a line of ±0.001 at the rate that makes its base amount the exact difference.
        const code = from.currencyCode !== base ? from.currencyCode : to.currencyCode;
        const walletId = code === from.currencyCode ? from.id : to.id;
        lines.push({ account: 'FX_DIFF', amount: fx.isNegative() ? '-0.001' : '0.001', currencyCode: code, rate: fx.abs().times(1000).toString(), walletId });
      }
    }
    if (!D(commission).isZero()) {
      const expenseTypeId = await commissionTypeId(tx, input.commissionType);
      lines.push(
        { account: 'EXPENSE', amount: commission, currencyCode: from.currencyCode, expenseTypeId, isCommission: true, walletId: from.id, countryId: from.countryId },
        { account: 'WALLET', amount: `-${commission}`, currencyCode: from.currencyCode, isCommission: true, walletId: from.id, countryId: from.countryId }
      );
    }
    const { entry } = await post(tx, { key: `wallet-transfer:${id}`, occurredOn: day, docType: 'WALLET_TRANSFER', docId: id, number, memo: clean(input.note) || undefined, createdById: userId, lines, allowUnrated: true });
    const row = await tx.walletTransfer.create({
      data: { id, number, fromWalletId: from.id, toWalletId: to.id, amountOut: out, amountIn: fixed(d.amountIn, 3), rate: d.rate.toString(), commission, occurredOn: dayToDate(day), note: clean(input.note) || null, entryId: entry.id, createdById: userId },
    });
    await audit(tx, { userId, action: 'wallet.transfer', entity: 'WalletTransfer', entityId: id, after: { number, from: from.id, to: to.id, out, in: fixed(d.amountIn, 3), rate: d.rate.toString(), commission, day } });
    return row;
  });
}

/** Undoes both legs (and the commission) with one reversing entry and a reason. Doing it twice returns the same reversal. */
export function reverseTransfer(client: Client, transferId: string, reason: string, userId: string) {
  return inTx(client, async (tx) => {
    if (!clean(reason)) throw new WalletError('BAD_INPUT', 'اكتب سبب العكس');
    const t = await tx.walletTransfer.findUnique({ where: { id: transferId } });
    if (!t) throw new WalletError('NOT_FOUND', 'التحويل مو موجود');
    const r = await reverse(tx, t.entryId, reason, { userId });
    if (!r.replayed) await audit(tx, { userId, action: 'wallet.transfer_reverse', entity: 'WalletTransfer', entityId: t.id, after: { number: t.number, reason: clean(reason) } });
    return r.entry;
  });
}

export interface TransferRow {
  id: string;
  number: string;
  day: string;
  from: { id: string; name: string; currencyCode: string };
  to: { id: string; name: string; currencyCode: string };
  amountOut: string;
  amountIn: string;
  rate: string;
  commission: string;
  note: string | null;
  reversed: boolean;
  /** Fix 1c-4: a line of this transfer still waits for its exchange rate. */
  ratePending: boolean;
}

export async function listTransfers(client: Client, f: { walletId?: string; from?: string; to?: string; take?: number } = {}): Promise<TransferRow[]> {
  const rows = await client.walletTransfer.findMany({
    where: {
      ...(f.walletId ? { OR: [{ fromWalletId: f.walletId }, { toWalletId: f.walletId }] } : {}),
      ...(f.from || f.to ? { occurredOn: { ...(f.from ? { gte: dayToDate(f.from) } : {}), ...(f.to ? { lte: dayToDate(f.to) } : {}) } } : {}),
    },
    orderBy: [{ occurredOn: 'desc' }, { number: 'desc' }],
    take: f.take ?? 100,
  });
  const wallets = new Map((await client.wallet.findMany({ select: { id: true, name: true, currencyCode: true } })).map((w) => [w.id, w]));
  const reversed = new Set((await client.journalEntry.findMany({ where: { reversalOfId: { in: rows.map((r) => r.entryId) } }, select: { reversalOfId: true } })).map((e) => e.reversalOfId));
  const waiting = new Set((await client.journalLine.findMany({ where: { entryId: { in: rows.map((r) => r.entryId) }, amountBase: null }, select: { entryId: true }, distinct: ['entryId'] })).map((l) => l.entryId));
  const ref = (id: string) => ({ id, name: wallets.get(id)?.name ?? '—', currencyCode: wallets.get(id)?.currencyCode ?? '' });
  return rows.map((r) => ({
    id: r.id, number: r.number, day: dateToDay(r.occurredOn), from: ref(r.fromWalletId), to: ref(r.toWalletId),
    amountOut: fixed(D(r.amountOut), 3), amountIn: fixed(D(r.amountIn), 3), rate: D(r.rate).toString(), commission: fixed(D(r.commission), 3),
    note: r.note, reversed: reversed.has(r.entryId), ratePending: waiting.has(r.entryId),
  }));
}
