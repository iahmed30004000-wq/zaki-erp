/**
 * The second hand (02 §4.7): a person other than the one who asked decides. «وافق» takes the held units out of their own batches, each at its own
 * price, and posts ONE balanced entry whose debit side is the outcome:
 *
 *     LOSS          LOSS_DAMAGE ← STOCK_*            capital goes down, profit shows it as waste, one debit line per batch (product and batch carried)
 *     COMPENSATED   RECEIVABLE_COMPENSATION ← STOCK_* capital does not change; a receivable is opened against a courier, a supplier or someone else
 *     EXPENSE       EXPENSE (its type) ← STOCK_*      free samples and gifts at cost: waste like a loss (per product and batch, owner 26/12), never split as an expense
 *     SOLD_OUTSIDE  COGS ← STOCK_*  and  WALLET ← INCOME_OTHER for what was received
 *     PARTNER       EQUITY_PARTNER ← STOCK_*          a draw in kind at cost, which counts in his statement
 *
 * One component inside a finished batch: the batch keeps its units, its value drops by `qty × (component value ÷ pieces made)` (that part is the loss
 * or the claim), and the `qty` units leave «متاح» into a REWORK assembly order carrying their remaining value; they come back when «جاهز» is pressed
 * after a new pull of the component, with its cost. Units a transfer lost on the road leave `TRANSIT` instead of a warehouse.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { valueLine } from '../assembly/common';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round3, round6 } from '../money/round';
import { baseCurrency, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { takeValue } from '../stock/fifo';
import { StockError } from '../stock/errors';
import { gateIssue, withCounter } from '../links/push/stock-ops';
import { stockAccount } from '../stock/cost-lines';
import { writeMove } from '../stock/moves';
import { inTx } from '../tx';
import { assertAmount } from '../wallets/dates';
import { DEBTOR_LABEL, isOutcome, need, nextNumber } from './common';
import { freeQty, heldIn } from './holds';
import { shortfallValue } from './shortfall';
import { planPieces } from './order-component';

type Client = PrismaClient | Prisma.TransactionClient;

export interface Decision {
  orderId: string;
  outcome: string;
  debtorKind?: string;
  debtorRef?: string;
  partnerId?: string;
  walletId?: string;
  soldAmount?: string;
  expenseTypeId?: string;
  note?: string;
}

type Account = 'STOCK_MATERIALS' | 'STOCK_FINISHED' | 'TRANSIT' | 'SHIPPED_OUT' | 'WIP';
interface Source { account: Account; value: Dec; itemId: string; batchId?: string; warehouseId?: string; transferId?: string; assemblyOrderId?: string }

export function approveDamage(client: Client, d: Decision, userId: string) {
  return withCounter(client, { call: 'damage.approve', args: { d, userId }, docType: 'DAMAGE', docId: d.orderId }, () => approveIn(client, d, userId));
}

function approveIn(client: Client, d: Decision, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM damage_order WHERE id = ${d.orderId} FOR UPDATE`;
    const o = await tx.damageOrder.findUnique({ where: { id: d.orderId }, include: { lots: { orderBy: { id: 'asc' } } } });
    need(o, 'طلب الإتلاف مو موجود');
    if (o!.status !== 'PENDING') throw new StockError('NOT_ALLOWED', 'هالطلب انحسم من قبل');
    if (o!.requestedById === userId) throw new StockError('NOT_ALLOWED', 'اللي طلب الإتلاف ما بيقدر يوافق عليه — لازم شخص ثاني');
    need(isOutcome(d.outcome), 'اختار شو صار بالبضاعة');
    const reason = await tx.damageReason.findUniqueOrThrow({ where: { id: o!.reasonId } });
    const item = await tx.item.findUniqueOrThrow({ where: { id: o!.itemId } });
    const cur = await baseCurrency(tx);
    const day = await todayOf(tx);
    const at = new Date();

    // what the outcome needs, checked before anything moves
    let expenseTypeId: string | null = null;
    let partnerId: string | null = null;
    let wallet: { id: string; currencyCode: string } | null = null;
    let sold: string | null = null;
    const debtorRef = (d.debtorRef ?? '').trim().replace(/\s+/g, ' ');
    if (d.outcome === 'COMPENSATED') {
      need(d.debtorKind && DEBTOR_LABEL[d.debtorKind], 'على مين التعويض؟ اختار شركة شحن أو مورّد أو غيره');
      need(debtorRef, 'اكتب اسم اللي بيعوّض');
    }
    if (d.outcome === 'EXPENSE') {
      expenseTypeId = d.expenseTypeId?.trim() || reason.expenseTypeId;
      const t = expenseTypeId ? await tx.expenseType.findUnique({ where: { id: expenseTypeId } }) : null;
      need(t && t.isActive, 'اختار نوع المصروف');
    }
    if (d.outcome === 'PARTNER') {
      const p = d.partnerId ? await tx.partner.findUnique({ where: { id: d.partnerId } }) : null;
      need(p && p.isActive, 'اختار الشريك');
      partnerId = p!.id;
    }
    if (d.outcome === 'SOLD_OUTSIDE') {
      const w = d.walletId ? await tx.wallet.findUnique({ where: { id: d.walletId } }) : null;
      need(w, 'اختار المحفظة اللي نزل فيها المبلغ');
      if (!w!.isActive) throw new StockError('NOT_ALLOWED', `المحفظة «${w!.name}» موقوفة`);
      wallet = { id: w!.id, currencyCode: w!.currencyCode };
      sold = assertAmount(d.soldAmount ?? '', 'المبلغ اللي انقبض', { positive: true });
    }

    // the units come out, each at its own price
    const sources: Source[] = [];
    const issued: { warehouseId: string; itemId: string; variantId: string | null; qty: Dec }[] = [];
    let rework: { lotId: string; batchId: string; variantId: string | null; qty: Dec; value: Dec }[] = [];
    let lossValue: Dec = ZERO;
    const takeLot = async (lot: { id: string; batchId: string; itemVariantId: string | null; qty: Prisma.Decimal }, type: string) => {
      await tx.$executeRaw`SELECT id FROM batch WHERE id = ${lot.batchId} FOR UPDATE`;
      const b = await tx.batch.findUniqueOrThrow({ where: { id: lot.batchId }, include: { variants: true } });
      if (b.costPending) throw new StockError('NOT_ALLOWED', `الدفعة ${b.number} بدون سعر — سعّرها أول وبعدين اعتمد`);
      const held = await heldIn(tx, [b.id], o!.id);
      if (D(lot.qty).greaterThan(freeQty(b, lot.itemVariantId, held))) throw new StockError('NOT_ENOUGH', `الدفعة ${b.number} تغيّرت وما عاد فيها هالكمية`);
      const value = takeValue(b.valueBase, b.qtyOnHand, lot.qty);
      const left = D(b.qtyOnHand).minus(D(lot.qty));
      await tx.batch.update({ where: { id: b.id }, data: { qtyOnHand: fixed(left, 3), valueBase: fixed(D(b.valueBase).minus(value), 6), status: left.isZero() ? 'CLOSED' : b.status } });
      if (lot.itemVariantId) {
        const v = b.variants.find((x) => x.itemVariantId === lot.itemVariantId)!;
        await tx.batchVariantQty.update({ where: { id: v.id }, data: { qtyOnHand: fixed(D(v.qtyOnHand).minus(D(lot.qty)), 3) } });
      }
      issued.push({ warehouseId: b.warehouseId, itemId: b.itemId, variantId: lot.itemVariantId, qty: D(lot.qty) });
      await writeMove(tx, { at, warehouseId: b.warehouseId, itemId: b.itemId, itemVariantId: lot.itemVariantId, batchId: b.id, type, qty: D(lot.qty).negated(), valueBase: value.negated(), docType: 'DAMAGE', docId: o!.id, key: `damage-out:${o!.id}:${lot.id}`, userId });
      return { value, warehouseId: b.warehouseId };
    };

    if (o!.targetKind === 'TRANSFER_SHORTFALL') {
      const line = await tx.transferLine.findUniqueOrThrow({ where: { id: o!.transferLineId! } });
      const value = await shortfallValue(tx, line.id);
      sources.push({ account: 'TRANSIT', value, itemId: o!.itemId, transferId: line.transferId });
      lossValue = value;
    } else if (o!.targetKind === 'BATCH_COMPONENT') {
      await tx.$executeRaw`SELECT id FROM batch WHERE id = ${o!.batchId!} FOR UPDATE`;
      const b = await tx.batch.findUniqueOrThrow({ where: { id: o!.batchId! } });
      const comp = await tx.batchComponent.findFirstOrThrow({ where: { batchId: b.id, materialItemId: o!.componentItemId! } });
      const share = round6(D(comp.valueBase).times(D(o!.qty)).dividedBy(D(b.qtyIn)));
      if (share.greaterThan(D(b.valueBase))) throw new StockError('NOT_ALLOWED', 'قيمة المكوّن أكبر من اللي ضل بالدفعة');
      await tx.batch.update({ where: { id: b.id }, data: { valueBase: fixed(D(b.valueBase).minus(share), 6) } });
      await writeMove(tx, { at, warehouseId: b.warehouseId, itemId: b.itemId, batchId: b.id, type: 'DAMAGE', qty: ZERO, valueBase: share.negated(), docType: 'DAMAGE', docId: o!.id, key: `damage-component:${o!.id}`, userId });
      sources.push({ account: stockAccount(item.kind), value: share, itemId: b.itemId, batchId: b.id, warehouseId: b.warehouseId });
      lossValue = share;
      for (const lot of o!.lots) {
        const r = await takeLot(lot, 'REWORK_OUT');
        rework.push({ lotId: lot.id, batchId: lot.batchId, variantId: lot.itemVariantId, qty: D(lot.qty), value: r.value });
      }
    } else if (o!.targetKind === 'ORDER_COMPONENT') {
      // a component broke inside an open assembly order (decision 1 of 26/12): only it leaves the order's WIP, each piece at its own lot's cost
      await tx.$executeRaw`SELECT id FROM assembly_order WHERE id = ${o!.assemblyOrderId!} FOR UPDATE`;
      const order = await tx.assemblyOrder.findUniqueOrThrow({ where: { id: o!.assemblyOrderId! } });
      if (order.status !== 'OPEN') throw new StockError('NOT_ALLOWED', 'أمر التجميع ما عاد مفتوح — ارفض الطلب');
      for (const piece of await planPieces(tx, order.id, o!.componentItemId!, D(o!.qty))) {
        const p = piece.pull;
        await tx.assemblyPull.create({ data: { assemblyOrderId: order.id, pullNo: p.pullNo, materialItemId: p.materialItemId, batchId: p.batchId, qty: fixed(D(p.qty).negated(), 3), valueBase: fixed(piece.total.negated(), 6), unpriced: p.unpriced, reversalOfId: p.id, createdById: userId } });
        if (piece.take.lessThan(D(p.qty))) {
          // the part that did not break stays in the order: same lot, the rest of the quantity and of the value
          await tx.assemblyPull.create({ data: { assemblyOrderId: order.id, pullNo: p.pullNo, materialItemId: p.materialItemId, batchId: p.batchId, qty: fixed(D(p.qty).minus(piece.take), 3), valueBase: fixed(piece.total.minus(piece.share), 6), unpriced: false, createdById: userId } });
        }
        sources.push({ account: 'WIP', value: piece.share, itemId: p.materialItemId, batchId: p.batchId, warehouseId: order.warehouseId, assemblyOrderId: order.id });
        lossValue = lossValue.plus(piece.share);
      }
    } else if (o!.targetKind === 'RETURNED_LOTS') {
      // goods that came back damaged or missing were already outside the shelf, in «مشحون»: that is what leaves
      const lots = await tx.shipLot.findMany({ where: { damageOrderId: o!.id, state: 'DAMAGED' } });
      const value = sum(lots.map((l) => D(l.valueBase)));
      sources.push({ account: 'SHIPPED_OUT', value, itemId: o!.itemId, warehouseId: o!.warehouseId });
      lossValue = value;
      await tx.shipLot.updateMany({ where: { damageOrderId: o!.id, state: 'DAMAGED' }, data: { state: 'LOST' } });
    } else {
      for (const lot of o!.lots) {
        const r = await takeLot(lot, 'DAMAGE');
        sources.push({ account: stockAccount(item.kind), value: r.value, itemId: o!.itemId, batchId: lot.batchId, warehouseId: r.warehouseId });
        lossValue = lossValue.plus(r.value);
      }
    }

    // the claim, when it is one
    let receivableId: string | null = null;
    if (d.outcome === 'COMPENSATED' && lossValue.greaterThan(ZERO)) {
      const r = await tx.receivable.create({
        data: {
          number: await nextNumber(tx, 'receivable_number_seq', await getSetting(tx, 'receivables.numberPrefix')), kind: 'COMPENSATION', debtorKind: d.debtorKind!, debtorRef, currencyCode: cur, amount: fixed(round3(lossValue), 3), amountBase: fixed(lossValue, 6),
          docType: 'DAMAGE', docId: o!.id, openedOn: new Date(`${day}T00:00:00Z`),
        },
      });
      receivableId = r.id;
    }

    // one balanced entry: the units leave, the outcome receives
    let entryId: string | null = null;
    if (lossValue.greaterThan(ZERO) || sources.some((s) => s.value.greaterThan(ZERO))) {
      const lines: LineInput[] = [];
      for (const s of sources) {
        if (!s.value.greaterThan(ZERO)) continue;
        const v = valueLine(s.value);
        lines.push({ account: s.account, amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, itemId: s.itemId, ...(s.batchId ? { batchId: s.batchId } : {}), ...(s.warehouseId ? { warehouseId: s.warehouseId } : {}), ...(s.transferId ? { transferId: s.transferId } : {}), ...(s.assemblyOrderId ? { assemblyOrderId: s.assemblyOrderId } : {}) });
      }
      const total = sum(sources.map((s) => s.value));
      const t = valueLine(total);
      const dims = { itemId: o!.itemId, warehouseId: o!.warehouseId };
      // a loss and an expense are waste at cost (owner, 26/12): one debit line per batch taken, carrying the product and the batch, so the waste is read
      // at the level of the product and the batch and never goes through the expenses split
      const waste = (account: 'LOSS_DAMAGE' | 'EXPENSE') => {
        for (const s of sources) {
          if (!s.value.greaterThan(ZERO)) continue;
          const v = valueLine(s.value);
          lines.push({ account, amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, itemId: s.itemId, warehouseId: s.warehouseId ?? o!.warehouseId, ...(s.batchId ? { batchId: s.batchId } : {}), ...(account === 'EXPENSE' ? { expenseTypeId: expenseTypeId! } : {}) });
        }
      };
      if (d.outcome === 'LOSS') waste('LOSS_DAMAGE');
      if (d.outcome === 'COMPENSATED') lines.push({ account: 'RECEIVABLE_COMPENSATION', amount: t.amount, baseAmount: t.baseAmount, currencyCode: cur, receivableId: receivableId!, ...dims });
      if (d.outcome === 'EXPENSE') waste('EXPENSE');
      if (d.outcome === 'PARTNER') lines.push({ account: 'EQUITY_PARTNER', amount: t.amount, baseAmount: t.baseAmount, currencyCode: cur, partnerId: partnerId!, ...dims });
      if (d.outcome === 'SOLD_OUTSIDE') {
        lines.push(
          { account: 'COGS', amount: t.amount, baseAmount: t.baseAmount, currencyCode: cur, ...dims },
          { account: 'WALLET', amount: sold!, currencyCode: wallet!.currencyCode, walletId: wallet!.id },
          { account: 'INCOME_OTHER', amount: `-${sold!}`, currencyCode: wallet!.currencyCode, ...dims }
        );
      }
      entryId = (await post(tx, { key: `damage:${o!.id}`, occurredOn: day, docType: 'DAMAGE', docId: o!.id, memo: `${o!.number} — ${reason.name}`, createdById: userId, lines, allowUnrated: true })).entry.id;
    }

    // the units that go to be re-made
    let reworkOrderId: string | null = null;
    if (rework.length > 0) {
      const wh = o!.warehouseId;
      const order = await tx.assemblyOrder.create({
        data: { number: await nextNumber(tx, 'assembly_number_seq', await getSetting(tx, 'assembly.numberPrefix')), kind: 'REWORK', productItemId: o!.itemId, warehouseId: wh, openedById: userId, recipeOffer: 'DISMISSED' },
      });
      reworkOrderId = order.id;
      const lines: LineInput[] = [];
      for (const r of rework) {
        await tx.assemblyPull.create({ data: { assemblyOrderId: order.id, pullNo: 1, materialItemId: o!.itemId, batchId: r.batchId, qty: fixed(r.qty, 3), valueBase: fixed(r.value, 6), unpriced: false, createdById: userId } });
        if (r.value.greaterThan(ZERO)) {
          const v = valueLine(r.value);
          lines.push(
            { account: 'WIP', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, warehouseId: wh, itemId: o!.itemId, batchId: r.batchId, assemblyOrderId: order.id },
            { account: stockAccount(item.kind), amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, warehouseId: wh, itemId: o!.itemId, batchId: r.batchId }
          );
        }
      }
      if (lines.length > 0) await post(tx, { key: `damage-rework:${o!.id}`, occurredOn: day, docType: 'ASSEMBLY', docId: order.id, memo: `${order.number} — إعادة تجميع (${o!.number})`, createdById: userId, lines });
      rework = [];
    }

    await gateIssue(tx, { ops: issued, doc: { type: 'DAMAGE', id: o!.id, number: o!.number } });
    await tx.damageOrder.update({
      where: { id: o!.id },
      data: {
        status: 'APPROVED', outcome: d.outcome, valueBase: fixed(lossValue, 6), decidedById: userId, decidedAt: at, decisionNote: d.note?.trim() || null, debtorKind: d.outcome === 'COMPENSATED' ? d.debtorKind : null,
        debtorRef: d.outcome === 'COMPENSATED' ? debtorRef : null, receivableId, partnerId, walletId: wallet?.id ?? null, soldAmount: sold, expenseTypeId, reworkOrderId, journalEntryId: entryId,
      },
    });
    await audit(tx, { userId, action: 'damage.approve', entity: 'DamageOrder', entityId: o!.id, after: { number: o!.number, outcome: d.outcome, value: fixed(lossValue, 6), reworkOrderId } });
    const waits = entryId ? (await tx.journalLine.count({ where: { entryId, amountBase: null } })) > 0 : false;
    const pendingRate = waits ? 'ما في سعر صرف لعملة المحفظة بهاليوم: المبلغ انحفظ بعملتها، وبينحسب بعملة الحساب لما تكتب السعر من «أسعار الصرف».' : null;
    // a broken component is pulled again in its place: the caller presses that pull right after (it may find too little in the warehouse)
    const replace = o!.targetKind === 'ORDER_COMPONENT' ? { orderId: o!.assemblyOrderId!, materialItemId: o!.componentItemId!, qty: fixed(D(o!.qty), 3) } : null;
    return { id: o!.id, number: o!.number, outcome: d.outcome, valueBase: fixed(lossValue, 6), receivableId, reworkOrderId, pendingRate, replace };
  });
}
