/**
 * The second hand of a count (02 §4.8). Someone who neither typed a figure nor submitted the sheet decides.
 *
 *   REGULAR  per line, counted − expected (expected frozen at submit):
 *            a shortage is an إتلاف with the outcome «خسارة» — asked in the submitter's name, approved by this person — at the units' own FIFO cost;
 *            a surplus enters as an ADJUSTMENT batch at the item's last unit cost (`STOCK_* ← INCOME_OTHER`); a surplus of an item that never had a price
 *            enters «بدون سعر», outside capital until it is priced.
 *   OPENING  each counted quantity becomes an OPENING batch at the unit cost the approver typed (a zero needs a written reason), age = the sheet's day:
 *            `STOCK_* ← EQUITY_OPENING`. Parcels that left before the sheet was submitted are not in the count, so nothing is taken from it for them.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { valueLine } from '../assembly/common';
import { audit } from '../audit/log';
import { approveDamage } from '../damage/approve';
import { requestDamage } from '../damage/request';
import { type LineInput, post } from '../ledger/post';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { baseCurrency, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { stockAccount } from '../stock/cost-lines';
import { StockError } from '../stock/errors';
import { settleEarlierLots } from '../stock/mirror/before-opening';
import { momentOf } from '../stock/receive';
import { gateIssue, withCounter, withoutGate } from '../links/push/stock-ops';
import { inTx } from '../tx';
import { createCountBatch } from './batch';
import { lastUnitCost, need } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export interface UnitCostInput { lineId: string; unitCost: string; costNote?: string }

/** The approver types (or corrects) the cost of one unit on an opening sheet while it waits. */
export function setUnitCosts(client: Client, input: { sheetId: string; costs: UnitCostInput[] }, userId: string) {
  return inTx(client, async (tx) => {
    const sheet = await tx.countSheet.findUnique({ where: { id: input.sheetId } });
    if (!sheet) throw new StockError('NOT_FOUND', 'ورقة الجرد مو موجودة');
    need(sheet.mode === 'OPENING', 'الأسعار بتنكتب بالجرد الافتتاحي بس', 'NOT_ALLOWED');
    if (sheet.status !== 'SUBMITTED') throw new StockError('NOT_ALLOWED', 'الأسعار بتنكتب والورقة مقدَّمة');
    if (sheet.writerIds.includes(userId) || sheet.submittedById === userId) throw new StockError('NOT_ALLOWED', 'اللي عدّ الجرد ما بيقدر يسعّره — لازم شخص ثاني');
    for (const c of input.costs) {
      const line = await tx.countLine.findUnique({ where: { id: c.lineId } });
      need(line && line.sheetId === sheet.id, 'بند مو موجود بالورقة', 'NOT_FOUND');
      const t = c.unitCost.trim().replace(/,/g, '');
      if (t === '') {
        await tx.countLine.update({ where: { id: line!.id }, data: { unitCost: null, costNote: null } });
        continue;
      }
      need(/^\d+(\.\d{1,6})?$/.test(t), 'سعر القطعة: اكتب رقم صحيح');
      await tx.countLine.update({ where: { id: line!.id }, data: { unitCost: fixed(D(t), 6), costNote: c.costNote?.trim().replace(/\s+/g, ' ') || null } });
    }
    return { saved: input.costs.length };
  });
}

export function approveSheet(client: Client, sheetId: string, userId: string) {
  return withCounter(client, { call: 'counts.approve', args: { sheetId, userId }, docType: 'COUNT', docId: sheetId }, () => approveIn(client, sheetId, userId));
}

function approveIn(client: Client, sheetId: string, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM count_sheet WHERE id = ${sheetId} FOR UPDATE`;
    const sheet = await tx.countSheet.findUnique({ where: { id: sheetId }, include: { lines: { orderBy: { createdAt: 'asc' } } } });
    if (!sheet) throw new StockError('NOT_FOUND', 'ورقة الجرد مو موجودة');
    if (sheet.status !== 'SUBMITTED') throw new StockError('NOT_ALLOWED', 'هالورقة مو بانتظار الموافقة');
    if (sheet.writerIds.includes(userId) || sheet.submittedById === userId || sheet.openedById === userId) throw new StockError('NOT_ALLOWED', 'اللي عدّ الجرد ما بيقدر يوافق عليه — لازم شخص ثاني');
    const cur = await baseCurrency(tx);
    const day = await todayOf(tx);
    const submitter = sheet.submittedById ?? sheet.openedById;
    const out: { applied: Dec; value: Dec; lineId: string; damageOrderId?: string; batchId?: string }[] = [];
    const entryLines: LineInput[] = [];
    let credit: Dec = ZERO;
    const shortages: { warehouseId: string; itemId: string; variantId: string | null; qty: Dec }[] = [];

    if (sheet.mode === 'OPENING') {
      const age = await momentOf(tx, sheet.ageDay ?? day);
      for (const itemId of new Set(sheet.lines.map((l) => l.itemId))) await settleEarlierLots(tx, { warehouseId: sheet.warehouseId, itemId, until: sheet.submittedAt ?? new Date() });
      for (const l of sheet.lines) {
        const qty = D(l.counted ?? ZERO);
        if (!qty.greaterThan(ZERO)) { out.push({ applied: ZERO, value: ZERO, lineId: l.id }); continue; }
        const item = await tx.item.findUniqueOrThrow({ where: { id: l.itemId } });
        if (l.unitCost === null) throw new StockError('BAD_INPUT', `اكتب سعر القطعة لـ«${item.name}»`);
        if (D(l.unitCost).isZero() && !(l.costNote ?? '').trim()) throw new StockError('BAD_INPUT', `سعر «${item.name}» صفر — اكتب ليش`);
        const value = round6(qty.times(D(l.unitCost)));
        const batch = await createCountBatch(tx, { kind: 'OPENING', itemId: l.itemId, itemVariantId: l.itemVariantId, warehouseId: sheet.warehouseId, qty, value, at: age, costPending: false, note: `جرد افتتاحي ${sheet.number}`, moveType: 'OPENING', docId: sheet.id, userId });
        // a batch worth nothing (a free sample) has no ledger line: the entry only carries value
        if (value.greaterThan(ZERO)) {
          const v = valueLine(value);
          entryLines.push({ account: stockAccount(item.kind), amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, warehouseId: sheet.warehouseId, itemId: l.itemId, batchId: batch.id });
          credit = credit.plus(value);
        }
        out.push({ applied: qty, value, lineId: l.id, batchId: batch.id });
      }
      if (credit.greaterThan(ZERO)) {
        const t = valueLine(credit);
        entryLines.push({ account: 'EQUITY_OPENING', amount: `-${t.amount}`, baseAmount: `-${t.baseAmount}`, currencyCode: cur });
      }
    } else {
      const reasonName = await getSetting(tx, 'counts.damageReason');
      const reason = (await tx.damageReason.findFirst({ where: { name: reasonName, isActive: true } })) ?? (await tx.damageReason.findFirst({ where: { isActive: true, defaultOutcome: 'LOSS', needsNote: false }, orderBy: { sortOrder: 'asc' } }));
      for (const l of sheet.lines) {
        const diff = D(l.counted ?? ZERO).minus(D(l.expected ?? ZERO));
        if (diff.isZero()) { out.push({ applied: ZERO, value: ZERO, lineId: l.id }); continue; }
        const item = await tx.item.findUniqueOrThrow({ where: { id: l.itemId } });
        if (diff.lessThan(ZERO)) {
          need(reason, 'ما في سبب إتلاف شغّال لفرق الجرد — ضيف واحد من «أسباب الإتلاف»');
          const qty = diff.negated();
          shortages.push({ warehouseId: sheet.warehouseId, itemId: l.itemId, variantId: l.itemVariantId, qty });
          let req;
          try {
            req = await requestDamage(tx, { targetKind: 'MATERIAL', warehouseId: sheet.warehouseId, itemId: l.itemId, itemVariantId: l.itemVariantId, qty: fixed(qty, 3), reasonId: reason!.id, note: `جرد ${sheet.number}` }, submitter);
          } catch (e) {
            if (e instanceof StockError && e.code === 'NOT_ENOUGH') throw new StockError('NOT_ENOUGH', `«${item.name}»: النقص ${fixed(qty, 3).replace(/\.?0+$/, '')} بس المتاح بالمخزن أقل — المخزون تحرّك بعد التقديم، افتح جرد جديد`);
            throw e;
          }
          const r = await withoutGate(() => approveDamage(tx, { orderId: req.id, outcome: 'LOSS', note: `فرق جرد ${sheet.number}` }, userId));
          out.push({ applied: diff, value: D(r.valueBase).negated(), lineId: l.id, damageOrderId: req.id });
        } else {
          const unit = await lastUnitCost(tx, l.itemId);
          const value = unit ? round6(diff.times(unit)) : ZERO;
          const at = await momentOf(tx, day);
          const batch = await createCountBatch(tx, { kind: 'ADJUSTMENT', itemId: l.itemId, itemVariantId: l.itemVariantId, warehouseId: sheet.warehouseId, qty: diff, value, at, costPending: !unit, note: `زيادة جرد ${sheet.number}`, moveType: 'COUNT', docId: sheet.id, userId });
          if (value.greaterThan(ZERO)) {
            const v = valueLine(value);
            entryLines.push({ account: stockAccount(item.kind), amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, warehouseId: sheet.warehouseId, itemId: l.itemId, batchId: batch.id });
            credit = credit.plus(value);
          }
          out.push({ applied: diff, value, lineId: l.id, batchId: batch.id });
        }
      }
      if (credit.greaterThan(ZERO)) {
        const t = valueLine(credit);
        entryLines.push({ account: 'INCOME_OTHER', amount: `-${t.amount}`, baseAmount: `-${t.baseAmount}`, currencyCode: cur, warehouseId: sheet.warehouseId });
      }
    }

    if (entryLines.length > 0) {
      await post(tx, { key: `count:${sheet.id}`, occurredOn: day, docType: 'COUNT', docId: sheet.id, memo: `${sheet.number} — ${sheet.mode === 'OPENING' ? 'جرد افتتاحي' : 'زيادة جرد'}`, createdById: userId, lines: entryLines });
    }
    for (const o of out) {
      await tx.countLine.update({ where: { id: o.lineId }, data: { applied: fixed(o.applied, 3), valueBase: fixed(o.value, 6), damageOrderId: o.damageOrderId ?? null, batchId: o.batchId ?? null } });
    }
    await gateIssue(tx, { ops: shortages, doc: { type: 'COUNT', id: sheet.id, number: sheet.number } });
    await tx.countSheet.update({ where: { id: sheet.id }, data: { status: 'APPROVED', decidedById: userId, decidedAt: new Date() } });
    const net = sum(out.map((o) => o.value));
    await audit(tx, { userId, action: 'count.approve', entity: 'CountSheet', entityId: sheet.id, after: { number: sheet.number, mode: sheet.mode, lines: out.length, net: fixed(net, 6) } });
    return { id: sheet.id, number: sheet.number, net: fixed(net, 6), applied: out.filter((o) => !o.applied.isZero()).length };
  });
}
