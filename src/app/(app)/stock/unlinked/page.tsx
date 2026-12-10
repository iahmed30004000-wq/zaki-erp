import { UnlinkedList } from '@/components/screens/UnlinkedList';
import { EmptyState } from '@/components/ui/DataTable';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { unlinkedProducts } from '@/core/items/auto-link';
import { createForProductAction, linkProductAction } from '../items/actions';

// Clarity check. Seen first: each store product that has no item, with its proposal when there is one · Behind a tap: nothing — each line is one tap, either «ربطه بـ…» or «اعمل صنف جديد».
export default async function UnlinkedPage() {
  await requirePermission('items.manage');
  const rows = await unlinkedProducts(db);
  return (
    <div className="page">
      <div className="page-head">
        <h1>منتجات بلا ربط</h1>
        <p>منتجات من مدير الطلبات ما انربطت بصنف. كل سطر بضغطة وحدة.</p>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="كل المنتجات مربوطة" sentence="أي منتج جديد بينزل من مدير الطلبات بينربط لحاله، وإذا ما قدرنا بيطلع هون." />
      ) : (
        <UnlinkedList rows={rows} link={linkProductAction} make={createForProductAction} />
      )}
    </div>
  );
}
