import { StoreLinks } from '@/components/screens/StoreLinks';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { listStoreLinks } from '@/core/expenses/store-links';
import { removeStoreAction } from '../stores/actions';
import { setStoreWarehousesAction } from './actions';

// Clarity check. Seen first: each store of the order system with the warehouses that serve it, in order · Behind a tap: «عدّل» (add, remove and move the warehouses of one store) and «احذف من القائمة» (asks first).
export default async function StoreLinksPage() {
  const me = await requirePermission('admin.warehouses');
  const [rows, warehouses] = await Promise.all([listStoreLinks(db), db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } })]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>ربط المتاجر بالمخازن</h1>
        <p>كل متجر بيطلع من مخزن أو أكتر. من هون بينعرف على أي متاجر بتنقسم مصاريف المخزن.</p>
      </div>
      <StoreLinks rows={rows} warehouses={warehouses} canEdit={me.permissions.has('admin.warehouses')} save={setStoreWarehousesAction} canRemove={me.permissions.has('links.manage')} remove={removeStoreAction} />
    </div>
  );
}
