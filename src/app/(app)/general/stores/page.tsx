import { DataTable, EmptyState } from '@/components/ui/DataTable';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { RemoveStoreButton } from '@/components/screens/RemoveStoreButton';
import { removeStoreAction } from './actions';

// Clarity check. Seen first: the stores of the order system, one per line, with their country and currency · Behind a tap: «احذف من القائمة» (asks first; refused while the order system still has the store) — the stores themselves are made and changed in the order system.
export default async function StoresPage() {
  const me = await requirePermission('links.manage');
  const [stores, countries] = await Promise.all([db.storeMirror.findMany({ where: { goneAt: null }, orderBy: { name: 'asc' } }), db.country.findMany({ select: { id: true, name: true } })]);
  const countryName = new Map(countries.map((c) => [c.id, c.name]));
  return (
    <div className="page">
      <div className="page-head">
        <h1>المتاجر</h1>
        <p>هاي متاجر مدير الطلبات. بتنقرا هون بس، وبتنضاف وبتتعدّل من عنده.</p>
      </div>
      <section aria-label="المتاجر">
        <DataTable
          columns={[
            { id: 'name', label: 'المتجر', phone: 'title', render: (s) => <b>{s.name}</b> },
            { id: 'country', label: 'البلد', render: (s) => (s.countryId ? countryName.get(s.countryId) ?? <span className="note">مو عندنا</span> : <span className="note">—</span>) },
            { id: 'currency', label: 'العملة', render: (s) => <bdi dir="ltr">{s.currencyCode}</bdi> },
            {
              id: 'state',
              label: 'الحالة',
              render: (s) => (
                <span className="btn-row">
                  {s.isSample && <span className="chip chip-warn">عيّنة تجريبية</span>}
                  {s.isTest && <span className="chip">تجريبي</span>}
                  {!s.isSample && !s.isTest && <span className="chip chip-ok">شغّال</span>}
                </span>
              ),
            },
            { id: 'remove', label: '', render: (s) => (me.permissions.has('links.manage') ? <RemoveStoreButton storeId={s.id} storeName={s.name} remove={removeStoreAction} /> : null) },
          ]}
          rows={stores}
          rowKey={(s) => s.id}
          empty={<EmptyState title="ما في متاجر" sentence="اربط مدير الطلبات من «الربط» وبتنجاب المتاجر لحالها." />}
        />
      </section>
    </div>
  );
}
