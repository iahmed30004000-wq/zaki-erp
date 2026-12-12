/**
 * What S03 does with the events of the order system: the three registry ones. Every other type of the contract is HELD in the inbox
 * until the step that owns it adds its handler (S08 stock, S13 money, …) — the cursor passes over it and that step replays it in order.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { applyAutoLink } from '../items/auto-link';
import { OMS } from './contract';
import { onManualSpend } from '../ads/on-manual-spend';
import { onExpenseRecorded, onExpenseVoided } from '../expenses/on-oms-expense';
import { onPayout } from '../expenses/on-payout';
import { onOrderFacts } from '../statements/on-order-facts';
import { registerStatementHandlers } from '../statements/register';
import { registerStockHandlers } from '../stock/mirror/register';
import { registerHandler } from './inbox';

const store = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  country_id: z.string().min(1).nullable().optional(),
  currency: z.string().min(1),
  is_test: z.boolean().optional(),
  status: z.string().min(1),
});
const courier = z.object({ code: z.string().min(1), name: z.string().min(1), country_id: z.string().nullable().optional() });
const product = z.object({ id: z.string().min(1) }).passthrough();

/** `clearGone`: only the registry read (the authority on which stores exist) brings a gone store back; a late or replayed event never does. */
export async function upsertStore(tx: Prisma.TransactionClient, source: string, s: z.infer<typeof store>, sample: boolean, opts: { clearGone?: boolean } = {}): Promise<void> {
  const data = {
    source,
    name: s.name,
    countryId: s.country_id ?? null,
    currencyCode: s.currency,
    isTest: s.is_test ?? false,
    status: s.status,
    isSample: sample,
    lastSeenAt: new Date(),
    ...(opts.clearGone ? { goneAt: null } : {}), // seen again by the registry: it is on the lists
  };
  await tx.storeMirror.upsert({ where: { id: s.id }, create: { id: s.id, ...data }, update: data });
}

const isSample = async (tx: Prisma.TransactionClient, source: string) =>
  !!(await tx.systemLink.findUnique({ where: { code: source }, select: { standIn: true } }))?.standIn;

/** Replace one row of a list inside the stored registry snapshot (the registry's list is the only copy of products and couriers in S03). */
async function patchSnapshot(tx: Prisma.TransactionClient, source: string, list: 'products' | 'couriers', idKey: string, row: Record<string, unknown>): Promise<void> {
  const snap = await tx.registrySnapshot.findUnique({ where: { source } });
  const data = (snap?.data ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(data[list]) ? (data[list] as Record<string, unknown>[]) : [];
  const next = [...rows.filter((r) => r[idKey] !== row[idKey]), row];
  const merged = { ...data, [list]: next } as Prisma.InputJsonValue;
  await tx.registrySnapshot.upsert({ where: { source }, create: { source, data: merged }, update: { data: merged } });
}

let registered = false;
export function registerLinkHandlers(): void {
  if (registered) return;
  registered = true;
  registerStockHandlers();
  registerStatementHandlers();
  registerHandler('order.facts', onOrderFacts);
  registerHandler('expense.recorded', onExpenseRecorded);
  registerHandler('expense.voided', onExpenseVoided);
  registerHandler('payout.requested', onPayout);
  registerHandler('ads.manual_spend', onManualSpend);
  registerHandler('store.changed', async (tx, ev) => {
    await upsertStore(tx, ev.source, store.parse(ev.data), await isSample(tx, ev.source));
  });
  registerHandler('product.changed', async (tx, ev) => {
    const p = product.parse(ev.data);
    await patchSnapshot(tx, ev.source, 'products', 'id', p);
    // a product the order system just made gets its item at once; a rename only changes the mirror
    await applyAutoLink(tx, null, p.id);
  });
  registerHandler('courier.changed', async (tx, ev) => {
    await patchSnapshot(tx, ev.source, 'couriers', 'code', courier.parse(ev.data));
  });
}

export const LINK_SOURCE = OMS;
