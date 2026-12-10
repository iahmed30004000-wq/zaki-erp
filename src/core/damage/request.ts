/**
 * «شو صار بالبضاعة؟» — the request (02 §4.7). It names the units (a material from the stock, a whole batch, part of a batch, one component inside a
 * finished batch), a quantity and a reason, and HOLDS those exact units: they stay in their batch, nothing else may take them, until a second person decides.
 * Nothing is posted and no batch changes at the request.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { allocate } from '../stock/fifo';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { assertAmount } from '../wallets/dates';
import { freeQty, heldIn } from './holds';
import { nextNumber, need } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export interface DamageRequest {
  targetKind: 'MATERIAL' | 'BATCH_WHOLE' | 'BATCH_PART' | 'BATCH_COMPONENT';
  warehouseId?: string;
  itemId?: string;
  itemVariantId?: string | null;
  batchId?: string | null;
  componentItemId?: string | null;
  qty?: string;
  reasonId: string;
  note?: string;
}

const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export function requestDamage(client: Client, input: DamageRequest, userId: string) {
  return inTx(client, async (tx) => {
    const reason = await tx.damageReason.findUnique({ where: { id: input.reasonId } });
    need(reason && reason.isActive, 'اختار السبب');
    const note = clean(input.note);
    if (reason!.needsNote) need([...note].length >= (await getSetting(tx, 'damage.minNoteChars')), 'اكتب جملة تشرح شو صار');

    let warehouseId = input.warehouseId ?? '';
    let itemId = input.itemId ?? '';
    let batchId: string | null = null;
    let componentItemId: string | null = null;
    let variantId = input.itemVariantId?.trim() || null;
    let lots: { batchId: string; itemVariantId: string | null; qty: Dec }[] = [];
    let qty: Dec = ZERO;

    if (input.targetKind === 'MATERIAL') {
      need(warehouseId && itemId, 'اختار المخزن والصنف');
      const item = await tx.item.findUnique({ where: { id: itemId } });
      need(item && item.isActive, 'اختار الصنف');
      if (item!.hasVariants) need(variantId, `اختار اللون أو المقاس لـ«${item!.name}»`);
      else variantId = null;
      qty = D(assertAmount(input.qty ?? '', 'الكمية', { positive: true }));
      const batches = await tx.batch.findMany({ where: { warehouseId, itemId, qtyOnHand: { gt: 0 } }, include: { variants: true } });
      const held = await heldIn(tx, batches.map((b) => b.id));
      const facts = batches.map((b) => ({ id: b.id, fifoAt: b.fifoAt, receivedAt: b.receivedAt, qtyOnHand: b.qtyOnHand.toString(), valueBase: b.valueBase.toString(), costPending: b.costPending, avail: freeQty(b, variantId, held).toString() }));
      const { pieces, shortfall } = allocate(facts, qty);
      if (shortfall.greaterThan(ZERO)) throw new StockError('NOT_ENOUGH', `المتاح ${fixed(sum(facts.map((f) => D(f.avail))), 3).replace(/\.?0+$/, '')} بس`);
      lots = pieces.map((p) => ({ batchId: p.batchId, itemVariantId: variantId, qty: p.qty }));
    } else {
      need(input.batchId, 'اختار الدفعة');
      const b = await tx.batch.findUnique({ where: { id: input.batchId! }, include: { variants: true } });
      need(b, 'الدفعة مو موجودة');
      batchId = b!.id;
      warehouseId = b!.warehouseId;
      itemId = b!.itemId;
      const held = await heldIn(tx, [b!.id]);
      if (input.targetKind === 'BATCH_WHOLE') {
        const parts = b!.variants.length ? b!.variants.map((v) => ({ id: v.itemVariantId as string | null, free: freeQty(b!, v.itemVariantId, held) })) : [{ id: null as string | null, free: freeQty(b!, null, held) }];
        lots = parts.filter((p) => p.free.greaterThan(ZERO)).map((p) => ({ batchId: b!.id, itemVariantId: p.id, qty: p.free }));
        need(lots.length > 0, 'ما في شي متاح بهالدفعة — يا خالصة يا محجوزة لإتلاف تاني');
        qty = sum(lots.map((l) => l.qty));
      } else {
        const item = await tx.item.findUniqueOrThrow({ where: { id: itemId } });
        if (item.hasVariants) need(variantId, `اختار اللون أو المقاس لـ«${item.name}»`);
        else variantId = null;
        qty = D(assertAmount(input.qty ?? '', 'الكمية', { positive: true }));
        const free = freeQty(b!, variantId, held);
        if (qty.greaterThan(free)) throw new StockError('NOT_ENOUGH', `المتاح ${fixed(free, 3).replace(/\.?0+$/, '')} بس`);
        lots = [{ batchId: b!.id, itemVariantId: variantId, qty }];
        if (input.targetKind === 'BATCH_COMPONENT') {
          need(b!.kind === 'ASSEMBLY', 'المكوّن بينحسب بدفعة طلعت من تجميع');
          need(input.componentItemId, 'اختار المكوّن');
          const comp = await tx.batchComponent.findFirst({ where: { batchId: b!.id, materialItemId: input.componentItemId! } });
          need(comp, 'هالمكوّن مو من اللي دخل بهالدفعة');
          componentItemId = comp!.materialItemId;
          need(qty.lessThanOrEqualTo(D(b!.qtyIn)), 'الكمية أكتر من قطع الدفعة');
        }
      }
    }

    const number = await nextNumber(tx, 'damage_number_seq', await getSetting(tx, 'damage.numberPrefix'));
    const order = await tx.damageOrder.create({
      data: {
        number, targetKind: input.targetKind, warehouseId, itemId, itemVariantId: lots.length === 1 ? lots[0]!.itemVariantId : variantId, batchId, componentItemId, qty: fixed(qty, 3), reasonId: reason!.id, note: note || null,
        requestedById: userId, lots: { create: lots.map((l) => ({ batchId: l.batchId, itemVariantId: l.itemVariantId, qty: fixed(l.qty, 3) })) },
      },
    });
    await audit(tx, { userId, action: 'damage.request', entity: 'DamageOrder', entityId: order.id, after: { number, targetKind: input.targetKind, itemId, qty: fixed(qty, 3), reason: reason!.name } });
    return { id: order.id, number };
  });
}
