import { NewTransfer } from '@/components/screens/NewTransfer';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { createAction, previewAction, thingsAction } from '../actions';

// Clarity check. Seen first: «من مخزن» and «إلى مخزن», then the items with a quantity each (or «الكل المتاح») and the card «قبل / بعد»; «أرسل» is the one filled button · Behind a tap: the costs (type, amount, wallet, commission), the colours and sizes of an item, «احفظ مسودة».
export default async function NewTransferPage() {
  const me = await requirePermission('transfers.send');
  const canPay = me.permissions.has('batches.add_cost');
  const [warehouses, wallets] = await Promise.all([
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    canPay ? db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : Promise.resolve([]),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>نقل جديد</h1>
        <p>اختار المخزنين والأصناف. القطع بتطلع من أقدم دفعة وبتوصل بسعرها، والكلف بتنضاف عليها.</p>
      </div>
      <NewTransfer
        warehouses={warehouses.map((w) => ({ id: w.id, label: w.name }))}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        canPay={canPay}
        seeCost={me.permissions.has('costs.view') && canPay}
        things={thingsAction}
        preview={previewAction}
        action={createAction}
      />
    </div>
  );
}
