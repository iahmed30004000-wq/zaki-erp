/** `ads.manual_spend`: a hand-written spend typed on the order system's bench. It becomes a PENDING day like any other; the ad account is chosen when it is approved. */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';
import { D } from '../money/decimal';
import { upsertSpend } from './pull';

const schema = z.object({ entry_id: z.string().min(1), store_id: z.string().min(1), product_id: z.string().nullable(), day: z.string().min(8), amount: z.string().regex(/^\d+(\.\d+)?$/), currency: z.string().min(1) }).passthrough();

export async function onManualSpend(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = schema.parse(ev.data);
  await upsertSpend(tx, {
    day: d.day.slice(0, 10), campaignRef: `manual:${d.entry_id}`, adAccountRef: null, storeId: d.store_id, omsProductId: d.product_id, currencyCode: d.currency.trim().toUpperCase(), amount: D(d.amount), source: 'OMS_MANUAL',
  });
}
