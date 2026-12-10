import { NewAssembly } from '@/components/screens/NewAssembly';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { viewOf } from '@/core/layout/store';
import { componentsAction, linkUseAction, newOrderAction, previewPullAction } from '../actions';

// Clarity check. Seen first: the product picker (عجلة · شبكة · قائمة), then the chosen product with its components as lines (name, a quantity, one small line «متاح · الدفعة · السعر») and the one filled button «اسحب» pinned at the bottom beside «قيمة اللي بتسحبه» · Behind a tap: «كل المكوّنات», a component's batches and «اربطه بالمنتج», the warehouse, the pieces field (only with a recipe).
export default async function NewAssemblyPage() {
  const me = await requirePermission('assembly.open');
  const [products, warehouses, view] = await Promise.all([
    db.item.findMany({ where: { kind: 'PRODUCT', isActive: true, isTest: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, sku: true } }),
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    viewOf(db, me.id, 'stock/assembly-new'),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>أمر تجميع جديد</h1>
        <p>اختار المنتج، علّم المكوّنات واكتب الكميات، وبعدين اسحب. ما بينحفظ شي قبل ما تسحب.</p>
      </div>
      <NewAssembly
        products={products}
        warehouses={warehouses.map((w) => ({ id: w.id, label: w.name }))}
        initialView={view}
        canLink={me.permissions.has('items.manage')}
        components={componentsAction}
        preview={previewPullAction}
        link={linkUseAction}
        action={newOrderAction}
      />
    </div>
  );
}
