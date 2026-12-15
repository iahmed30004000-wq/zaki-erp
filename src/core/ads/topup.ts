/**
 * «شحن حساب إعلانات» (02 §5.8): money from a real wallet into an ad account's wallet, with the commission the platform or the exchanger took. It is a wallet transfer
 * (`WALLET(ad) ← WALLET`, the commission `EXPENSE ← WALLET` under the ad commission type, an explicit FX line when the two currencies differ) that also leaves its own row, so
 * the account's commission can be spread over what that account paid for.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { D } from '../money/decimal';
import { dateToDay, rateFor } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertRealDay } from '../wallets/dates';
import { WalletError } from '../wallets/errors';
import { createTransfer } from '../wallets/transfers';
import { monthOf, spreadCommission } from './spread-commission';

type Client = PrismaClient | Prisma.TransactionClient;

export interface NewTopUp {
  fromWalletId: string;
  adWalletId: string;
  amount: string;
  /** What reached the ad account, when the two wallets have different currencies (or the rate instead). */
  amountIn?: string;
  rate?: string;
  commission?: string;
  day: string;
  note?: string;
}

export function createTopUp(client: Client, input: NewTopUp, userId: string) {
  return inTx(client, async (tx) => {
    const [from, ad] = await Promise.all([tx.wallet.findUnique({ where: { id: input.fromWalletId } }), tx.wallet.findUnique({ where: { id: input.adWalletId } })]);
    if (!from || !ad) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (ad.kind !== 'AD_ACCOUNT') throw new WalletError('BAD_INPUT', 'الشحن بيروح لمحفظة من نوع «حساب إعلانات»');
    if (from.kind === 'AD_ACCOUNT') throw new WalletError('BAD_INPUT', 'اشحن من محفظة فيها فلوس فعلية، مش من حساب إعلانات');
    // the commission is spread over the ads tree in base: without a rate for its currency that cannot be drawn yet, so the top-up with a commission waits for the rate (a plain transfer does not)
    const day0 = await assertRealDay(tx, input.day);
    if (input.commission?.trim() && !D(input.commission).isZero() && !(await rateFor(tx, day0, from.currencyCode))) {
      throw new WalletError('BAD_INPUT', `ما في سعر صرف لـ${from.currencyCode} بتاريخ ${day0}: اكتب السعر من «أسعار الصرف» وبعدها اشحن مع العمولة`);
    }
    const t = await createTransfer(
      tx,
      { fromWalletId: from.id, toWalletId: ad.id, amountOut: input.amount, amountIn: input.amountIn, rate: input.rate, commission: input.commission, commissionType: await getSetting(tx, 'ads.commissionType'), day: input.day, note: input.note },
      userId
    );
    const row = await tx.adTopUp.create({
      data: { number: t.number, transferId: t.id, fromWalletId: from.id, adWalletId: ad.id, amount: t.amountIn, currencyCode: ad.currencyCode, commission: t.commission, occurredOn: t.occurredOn, createdById: userId },
    });
    await spreadCommission(tx, monthOf(dateToDay(t.occurredOn)), ad.id);
    await audit(tx, { userId, action: 'ads.topup', entity: 'AdTopUp', entityId: row.id, after: { number: t.number, from: from.id, to: ad.id, amount: t.amountOut.toString(), commission: t.commission.toString() } });
    return row;
  });
}
