/**
 * THE one function every document posts through (02 §5.1). One balanced entry or nothing:
 *   · every line's rate is the day's rate of its currency (base = 1), or the one the caller typed; a day without a rate is refused (`RATE_REQUIRED`) —
 *     unless the caller says `allowUnrated` (Fix 1a): then the line is written UNRATED (rate and base NULL, see `unrated.ts`) and the entry must balance per currency;
 *   · `amountBase = round6(amount × rate)`; the base amounts of an entry add up to EXACTLY zero — the caller balances with an explicit FX_DIFF
 *     line, this function never invents one;
 *   · the same `key` posted twice returns the first entry and writes nothing (a replayed event is harmless) — except that a caller who did not say `allowUnrated`
 *     is refused (`UNRATED`) the replay of an entry that has an unrated line, never handed one;
 *   · nothing is ever edited or deleted — the database refuses it. A mistake is a reversing entry (`reverse.ts`).
 * Amounts are signed strings in the line's own currency: debit +, credit −.
 */
import type { Prisma } from '@prisma/client';
import { type Dec, D, MoneyError, ZERO, fixed, placesOf, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { dayToDate, isCode, isDay, normCode, rateFor } from '../rates/rates';
import { baseCurrency } from '../rates/rates';
import { type AccountCode, isAccount } from './accounts';
import { LedgerError } from './errors';

export interface LineDims {
  walletId?: string;
  warehouseId?: string;
  itemId?: string;
  batchId?: string;
  expenseTypeId?: string;
  partnerId?: string;
  receivableId?: string;
  countryId?: string;
  storeId?: string;
  campaignRef?: string;
  orderRef?: string;
  assemblyOrderId?: string;
  transferId?: string;
  isCommission?: boolean;
}

export interface LineInput extends LineDims {
  account: AccountCode;
  /** Signed, in `currencyCode`, at most three decimal places. */
  amount: string;
  currencyCode: string;
  /** Typed by the caller (a transfer's own agreed rate). Without it the day's rate is read. */
  rate?: string;
  /**
   * Stock value moves between stock accounts at the six places the batches carry (a unit's share of a batch is not a whole number of thousandths).
   * Only for a line in the base currency: `amount` stays the three-place figure (within 0.001 of it) and `amountBase` is exactly this.
   */
  baseAmount?: string;
}

export interface EntryInput {
  /** Idempotency key, unique per document event: «<docType>:<docId>:<event>». */
  key: string;
  /** The business day, «YYYY-MM-DD». */
  occurredOn: string;
  docType: string;
  docId: string;
  number?: string;
  memo?: string;
  createdById?: string | null;
  lines: LineInput[];
  /**
   * A movement in a currency with no rate for its day is written unrated instead of refused (a country's own currency). Off by default: every caller that does not
   * say so behaves exactly as before. An entry with an unrated line balances per currency (Σ amount of each currency = 0), as the database checks at commit.
   */
  allowUnrated?: boolean;
}

const entryWithLines = { include: { lines: { orderBy: { pos: 'asc' as const } } } } satisfies Prisma.JournalEntryDefaultArgs;
export type PostedEntry = Prisma.JournalEntryGetPayload<typeof entryWithLines>;
/** An entry whose every line is rated — what a caller that did not ask for `allowUnrated` always gets. */
export type RatedEntry = Omit<PostedEntry, 'lines'> & { lines: (Omit<PostedEntry['lines'][number], 'rate' | 'amountBase'> & { rate: Prisma.Decimal; amountBase: Prisma.Decimal })[] };

export interface PostResult {
  entry: PostedEntry;
  /** true when the key was already posted: nothing was written. */
  replayed: boolean;
}
export interface RatedPostResult {
  entry: RatedEntry;
  replayed: boolean;
}

const DIM_KEYS = [
  'walletId', 'warehouseId', 'itemId', 'batchId', 'expenseTypeId', 'partnerId', 'receivableId', 'countryId', 'storeId', 'campaignRef', 'orderRef', 'assemblyOrderId', 'transferId',
] as const;

export async function post(tx: Prisma.TransactionClient, input: EntryInput & { allowUnrated: true }): Promise<PostResult>;
export async function post(tx: Prisma.TransactionClient, input: EntryInput & { allowUnrated?: false }): Promise<RatedPostResult>;
export async function post(tx: Prisma.TransactionClient, input: EntryInput): Promise<PostResult>;
export async function post(tx: Prisma.TransactionClient, input: EntryInput): Promise<PostResult | RatedPostResult> {
  if (!input.key.trim()) throw new LedgerError('BAD_ENTRY', 'القيد ما إله مفتاح');
  if (!isDay(input.occurredOn)) throw new LedgerError('BAD_ENTRY', 'تاريخ القيد غير صحيح');
  if (!input.docType.trim() || !input.docId.trim()) throw new LedgerError('BAD_ENTRY', 'القيد لازم يشير لمستند');
  if (input.lines.length < 2) throw new LedgerError('BAD_ENTRY', 'القيد لازم يكون فيه سطرين على الأقل');

  // two posts of the same key at the same moment wait for each other, so the second one finds the first
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.key}))`;
  const already = await tx.journalEntry.findUnique({ where: { key: input.key }, ...entryWithLines });
  if (already) {
    // a caller that did not ask for unrated lines is never handed one
    if (!input.allowUnrated && already.lines.some((l) => l.amountBase === null)) throw new LedgerError('UNRATED', 'القيد فيه حركة بدها سعر صرف', { key: input.key });
    return { entry: already, replayed: true } as PostResult;
  }

  const base = await baseCurrency(tx);
  const dayRates = new Map<string, Dec>();
  const rows: Prisma.JournalLineCreateWithoutEntryInput[] = [];
  const bases: Dec[] = [];
  const perCurrency = new Map<string, Dec>();
  let anyUnrated = false;

  for (const [pos, line] of input.lines.entries()) {
    if (!isAccount(line.account)) throw new LedgerError('BAD_ACCOUNT', `حساب غير معروف: ${String(line.account)}`);
    const code = normCode(line.currencyCode);
    if (!isCode(code)) throw new LedgerError('BAD_ENTRY', 'رمز العملة غير صحيح');

    let amount: Dec;
    try {
      amount = D(line.amount);
    } catch (e) {
      if (e instanceof MoneyError) throw new LedgerError('BAD_AMOUNT', 'المبلغ لازم يكون رقم');
      throw e;
    }
    if (amount.isZero()) throw new LedgerError('BAD_AMOUNT', 'سطر بمبلغ صفر ما إله معنى');
    if (placesOf(amount) > 3) throw new LedgerError('BAD_AMOUNT', 'المبلغ أكتر من ثلاث منازل عشرية: قرّبه قبل ما ترسله');

    let rate: Dec | null;
    if (line.rate !== undefined) {
      try {
        rate = D(line.rate);
      } catch (e) {
        if (e instanceof MoneyError) throw new LedgerError('BAD_RATE', 'السعر لازم يكون رقم');
        throw e;
      }
      if (!rate.greaterThan(0)) throw new LedgerError('BAD_RATE', 'السعر لازم يكون أكبر من صفر');
      if (code === base && !rate.equals(1)) throw new LedgerError('BAD_RATE', 'سعر عملة الأساس 1 دايماً');
    } else {
      const known = dayRates.get(code);
      if (known) rate = known;
      else {
        const found = await rateFor(tx, input.occurredOn, code);
        if (!found && input.allowUnrated) {
          rate = null; // written unrated: no figure is invented, not even a zero
        } else if (!found) {
          throw new LedgerError('RATE_REQUIRED', `ما في سعر صرف لـ${code} بتاريخ ${input.occurredOn} — اكتب السعر من شاشة أسعار الصرف`, {
            day: input.occurredOn,
            currency: code,
          });
        } else {
          dayRates.set(code, found.rate);
          rate = found.rate;
        }
      }
    }

    perCurrency.set(code, (perCurrency.get(code) ?? ZERO).plus(amount));
    if (rate === null) {
      anyUnrated = true;
      if (line.baseAmount !== undefined) throw new LedgerError('BAD_AMOUNT', 'مبلغ بلا سعر ما بيقبل مبلغ دقيق بعملة الأساس');
      const dimsU: Record<string, string | boolean> = {};
      for (const k of DIM_KEYS) if (line[k]) dimsU[k] = line[k] as string;
      rows.push({ pos, account: line.account, amount: fixed(amount, 3), currencyCode: code, rate: null, amountBase: null, isCommission: !!line.isCommission, ...dimsU });
      continue;
    }

    let amountBase = round6(amount.times(rate));
    if (line.baseAmount !== undefined) {
      let exact: Dec;
      try {
        exact = D(line.baseAmount);
      } catch (e) {
        if (e instanceof MoneyError) throw new LedgerError('BAD_AMOUNT', 'المبلغ لازم يكون رقم');
        throw e;
      }
      if (code !== base) throw new LedgerError('BAD_AMOUNT', 'الستة منازل بس لعملة الأساس');
      if (placesOf(exact) > 6) throw new LedgerError('BAD_AMOUNT', 'المبلغ أكتر من ست منازل عشرية');
      if (exact.minus(amount).abs().greaterThanOrEqualTo(D('0.001'))) throw new LedgerError('BAD_AMOUNT', 'المبلغ والمبلغ الدقيق مو متقاربين');
      amountBase = exact;
    }
    bases.push(amountBase);
    const dims: Record<string, string | boolean> = {};
    for (const k of DIM_KEYS) if (line[k]) dims[k] = line[k] as string;
    rows.push({
      pos,
      account: line.account,
      amount: fixed(amount, 3),
      currencyCode: code,
      rate: rate.toString(),
      amountBase: fixed(amountBase, 6),
      isCommission: !!line.isCommission,
      ...dims,
    });
  }

  if (anyUnrated) {
    // an entry with an unrated line cannot be balanced in the base currency: each currency must add up to zero by itself (the database checks the same at commit),
    // and the lines that ARE rated still add up to zero in the base currency among themselves
    for (const [code, total] of perCurrency) {
      if (!total.equals(ZERO)) throw new LedgerError('UNBALANCED', `القيد مو متوازن بـ${code}: الفرق ${fixed(total, 3)}. القيد اللي فيه حركة بلا سعر لازم يتوازن بكل عملة لحالها`, { difference: fixed(total, 3), currency: code });
    }
    const ratedTotal = sum(bases);
    if (!ratedTotal.equals(ZERO)) throw new LedgerError('UNBALANCED', `القيد مو متوازن: الحركات اللي إلها سعر فرقها ${fixed(ratedTotal, 6)} بعملة الأساس. أضف سطر فرق صرف صريح`, { difference: fixed(ratedTotal, 6) });
  } else {
    const total = sum(bases);
    if (!total.equals(ZERO)) {
      throw new LedgerError('UNBALANCED', `القيد مو متوازن: الفرق ${fixed(total, 6)} بعملة الأساس. أضف سطر فرق صرف صريح`, { difference: fixed(total, 6) });
    }
  }

  const entry = await tx.journalEntry.create({
    data: {
      occurredOn: dayToDate(input.occurredOn),
      docType: input.docType,
      docId: input.docId,
      number: input.number,
      memo: input.memo,
      key: input.key,
      createdById: input.createdById ?? null,
      lines: { create: rows },
    },
    ...entryWithLines,
  });
  return { entry, replayed: false } as PostResult;
}
