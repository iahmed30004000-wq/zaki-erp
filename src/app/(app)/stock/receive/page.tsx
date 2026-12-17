import { ReceiveScreen } from '@/components/screens/ReceiveScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { baseCurrency, todayOf } from '@/core/rates/rates';
import { getSetting } from '@/core/settings/settings';
import { previewReceiptAction, receiveAction } from './actions';

// Clarity check. Seen first: three blocks on one page — شو استلمنا · الألوان والمقاسات (only for an item that has them) · التكاليف — and «كلفة القطعة» under them, with «احفظ الدفعة» as the one filled button · Behind a tap: «كيف انحسب؟», «عمولة», the supplier and the note.
export default async function ReceivePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('batches.receive');
  const canPrice = me.permissions.has('batches.add_cost');
  const canOpening = canPrice && me.permissions.has('counts.approve');
  const sp = await searchParams;
  const draftId = typeof sp.draft === 'string' ? sp.draft : '';
  const draft = draftId ? await db.purchaseDraft.findFirst({ where: { id: draftId, status: 'DRAFT' } }) : null;
  const [items, wallets, today, minReason, base] = await Promise.all([
    db.item.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, include: { unit: true, variants: { where: { isActive: true }, orderBy: { createdAt: 'asc' } } } }),
    canPrice ? db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : Promise.resolve([]),
    todayOf(db),
    getSetting(db, 'stock.minProofNoteChars'),
    canOpening ? baseCurrency(db) : Promise.resolve(''),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>استلام دفعة</h1>
        <p>كل شراء دفعة لحاله: عدده وسعره وكلفه. ما بتنخلط مع اللي قبلها، وبتطلع بالدور الأقدم أول.</p>
      </div>
      <ReceiveScreen
        items={items.map((i) => ({ id: i.id, label: i.name, unit: i.unit.name, variants: i.hasVariants ? i.variants.map((v) => ({ id: v.id, label: v.label })) : null }))}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        today={today}
        canPrice={canPrice}
        canOpening={canOpening}
        baseCurrency={base}
        minReason={minReason}
        action={receiveAction}
        preview={previewReceiptAction}
        initial={draft ? { itemId: draft.itemId, warehouseId: draft.warehouseId, qty: draft.qty.toString().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''), draftId: draft.id } : undefined}
      />
    </div>
  );
}
