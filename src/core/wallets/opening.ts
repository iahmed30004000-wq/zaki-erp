/**
 * «رصيد افتتاحي»: the signed physical count behind a wallet's starting balance.
 * Ported rules (OMS `wallet-opening-count.ts`, zaki-ai-osm @ 7cc5527), now over the ledger and exact decimals:
 *   · once, ever — the count is the statement of where the money started;
 *   · refused when the wallet has already moved: a live balance is reconciled by the daily closing, not by a second «opening»;
 *   · the count names who counted it (at least three characters): a count without a name is not a signed count;
 *   · a count is a past event: not in the future; and a figure out of range is refused.
 * It posts `WALLET ← EQUITY_OPENING` on the day it was counted; a zero count is recorded and posts nothing.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { post } from '../ledger/post';
import { D } from '../money/decimal';
import { dayIn } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount } from './dates';
import { WalletError } from './errors';

type Client = PrismaClient | Prisma.TransactionClient;
const MAX = D('1000000000');

export function recordOpeningCount(
  client: Client,
  input: { walletId: string; countedAmount: string; countedByName: string; countedAt: Date; note?: string; userId: string },
  now = new Date()
) {
  return inTx(client, async (tx) => {
    const w = await tx.wallet.findUnique({ where: { id: input.walletId }, include: { opening: true } });
    if (!w) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (w.opening) {
      throw new WalletError('ALREADY_COUNTED', `«${w.name}» انعدّت مرة بمعرفة ${w.opening.countedByName} بتاريخ ${w.opening.countedAt.toISOString().slice(0, 10)}. الرصيد الافتتاحي بيتسجّل مرة وحدة وما بيتعاد.`);
    }
    const moved = await tx.journalLine.count({ where: { account: 'WALLET', walletId: w.id } });
    if (moved > 0) {
      throw new WalletError('HAS_MOVEMENTS', `«${w.name}» إلها حركات — عدّ الرصيد وهو متحرّك بيصير بالإقفال اليومي مو بالرصيد الافتتاحي. سجّل الفرق هناك مع تفسير مكتوب.`);
    }
    const countedByName = input.countedByName.trim().replace(/\s+/g, ' ');
    if (countedByName.length < 3) throw new WalletError('BAD_INPUT', 'اكتب اسم اللي عدّ المبلغ — العدّ بدون اسم مو عدّ موقّع');
    if (input.countedAt.getTime() > now.getTime() + 60_000) throw new WalletError('BAD_INPUT', 'وقت العدّ بالمستقبل');
    const amount = assertAmount(input.countedAmount, 'المبلغ المعدود');
    if (D(amount).greaterThan(MAX)) throw new WalletError('BAD_INPUT', 'المبلغ المعدود خارج النطاق');
    const earliest = await getSetting(tx, 'wallets.earliestDay');
    const day = dayIn(await getSetting(tx, 'timezone'), input.countedAt);
    if (day < earliest) throw new WalletError('BAD_INPUT', 'تاريخ العدّ قديم كتير — راجع السنة');

    let entryId: string | null = null;
    if (!D(amount).isZero()) {
      const { entry } = await post(tx, {
        key: `wallet-opening:${w.id}`, occurredOn: day, docType: 'WALLET_OPENING', docId: w.id, memo: `رصيد افتتاحي — عدّه ${countedByName}`, createdById: input.userId,
        lines: [
          { account: 'WALLET', amount, currencyCode: w.currencyCode, walletId: w.id, countryId: w.countryId },
          { account: 'EQUITY_OPENING', amount: `-${amount}`, currencyCode: w.currencyCode, walletId: w.id, countryId: w.countryId },
        ],
      });
      entryId = entry.id;
    }
    const row = await tx.walletOpening.create({
      data: { walletId: w.id, countedAmount: amount, currencyCode: w.currencyCode, countedByName, countedAt: input.countedAt, note: input.note?.trim() || null, recordedById: input.userId, entryId },
    });
    await audit(tx, { userId: input.userId, action: 'wallet.opening', entity: 'Wallet', entityId: w.id, after: { amount, countedByName, day } });
    return row;
  });
}
