/**
 * `order.facts` (02 §10.1): what an order is worth and in what state, kept only to EXPECT its money — the line «مسلَّم ولسا ما إجا كشفه» on the capital
 * screen (02 §7). Nothing is posted. The order is the order system's: a fact that arrives again simply overwrites the last one. No customer field.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';

const facts = z.object({
  order_id: z.string().min(1),
  order_number: z.string().nullable().optional(),
  store_id: z.string().min(1),
  country_id: z.string().nullable().optional(),
  currency: z.string().min(1).nullable().optional(),
  state: z.string().min(1).optional(),
  total: z.union([z.string(), z.number()]).nullable().optional(),
  delivery_fee: z.union([z.string(), z.number()]).nullable().optional(),
});

export async function onOrderFacts(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const f = facts.parse(ev.data);
  const data = {
    storeId: f.store_id,
    ...(f.order_number ? { orderNumber: f.order_number } : {}),
    ...(f.state ? { state: f.state } : {}),
    ...(f.total != null ? { total: String(f.total) } : {}),
    ...(f.delivery_fee != null ? { deliveryFee: String(f.delivery_fee) } : {}),
    ...(f.currency ? { currencyCode: f.currency } : {}),
    ...(f.country_id ? { countryId: f.country_id } : {}),
  };
  await tx.orderRef.upsert({ where: { id: f.order_id }, create: { id: f.order_id, ...data }, update: data });
}
