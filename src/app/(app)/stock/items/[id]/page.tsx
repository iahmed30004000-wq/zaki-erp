import { notFound } from 'next/navigation';
import { Decimal } from '@/core/money/decimal';
import { BatchesPanel } from '@/components/screens/BatchesPanel';
import { EditItem, UnitsPanel, UsesChecklist, VariantsPanel } from '@/components/screens/ItemPanels';
import { RecipeBuilder, type BuilderComponent } from '@/components/screens/RecipeBuilder';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { KIND_LABEL, LINK_LABEL, SOURCING_LABEL, type Kind, type Sourcing } from '@/core/items/labels';
import { recipesOf } from '@/core/items/recipes';
import { baseCurrency, todayOf } from '@/core/rates/rates';
import { batchesOfItem, stockFigures } from '@/core/stock/figures';
import { addCostAction, correctPriceAction, priceBatchAction } from '../../receive/actions';
import { addUnitAction, addUseAction, addVariantAction, archiveUnitAction, removeUseAction, saveRecipeAction, setItemActiveAction, setVariantActiveAction, toggleUseAction, updateItemAction } from '../actions';

// Clarity check. Seen first: the item's name, its kind and a line of chips, then — for a product — its recipe builder (the one filled button), for a material — the products it serves · Behind a tap: «عدّل», and the folded sections (the store products tied to it, colours and sizes, pack units).
export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission('items.view');
  const { id } = await params;
  const item = await db.item.findUnique({
    where: { id },
    include: { unit: true, category: true, variants: { orderBy: { createdAt: 'asc' } }, units: { where: { archivedAt: null }, orderBy: { createdAt: 'asc' } }, links: true },
  });
  if (!item) notFound();
  const canEdit = me.permissions.has('items.manage');
  const kind = item.kind as Kind;
  const [categories, snap, stores] = await Promise.all([
    db.category.findMany({ where: { isActive: true, kind: { in: [kind, 'BOTH'] } }, orderBy: { name: 'asc' } }),
    db.registrySnapshot.findUnique({ where: { source: 'OMS' } }),
    db.storeMirror.findMany({ select: { id: true, name: true } }),
  ]);
  const withCost = me.permissions.has('costs.view');
  const canAddCost = me.permissions.has('batches.add_cost');
  const [batches, figures, wallets, today, base] = await Promise.all([
    batchesOfItem(db, id, { withCost }),
    stockFigures(db, { itemId: id, withCost }),
    canAddCost ? db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : Promise.resolve([]),
    todayOf(db),
    baseCurrency(db),
  ]);
  const onHand = figures.reduce((a, f) => a.plus(f.onHand), new Decimal(0));
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  const omsProducts = new Map(((snap?.data as { products?: { id: string; name: string }[] } | null)?.products ?? []).map((p) => [p.id, p.name]));

  let builder: React.ReactNode = null;
  let uses: React.ReactNode = null;
  if (kind === 'PRODUCT') {
    const [mats, used, recipes] = await Promise.all([
      db.item.findMany({ where: { kind: 'MATERIAL', isActive: true }, include: { unit: true, units: { where: { archivedAt: null } } }, orderBy: { name: 'asc' } }),
      db.componentUse.findMany({ where: { productItemId: id }, select: { materialItemId: true } }),
      recipesOf(db, id),
    ]);
    const usedIds = new Set(used.map((u) => u.materialItemId));
    const current = recipes.find((r) => !r.archived);
    const components: BuilderComponent[] = mats.map((m) => ({ id: m.id, name: m.name, unitName: m.unit.name, packs: m.units.map((u) => u.label), referenced: usedIds.has(m.id) }));
    builder = (
      <section className="card" aria-label="الوصفة" style={{ display: 'grid', gap: 12 }}>
        <h2>الوصفة</h2>
        <p className="note">اسحب المكوّن على المنتج واكتب كميته للقطعة الواحدة. الوصفة اختيارية، وكل حفظ بيعمل نسخة جديدة بدون ما ينمسح القديم.</p>
        {mats.length === 0 && <p className="note">ما في مواد لسا. أضفها من تبويب «مواد وإكسسوارات».</p>}
        {canEdit ? (
          <RecipeBuilder
            components={components}
            initial={(current?.lines ?? []).map((l) => ({ materialItemId: l.materialItemId, qty: l.enteredText, unitLabel: l.enteredUnitLabel }))}
            version={current?.version ?? null}
            save={saveRecipeAction.bind(null, id)}
            addUse={addUseAction.bind(null, id)}
            removeUse={removeUseAction.bind(null, id)}
          />
        ) : (
          <div>{(current?.lines ?? []).map((l) => <div key={l.materialItemId} className="rowitem"><span className="grow">{l.materialName}</span><bdi dir="ltr">{l.enteredText}</bdi></div>)}{!current && <p className="note">ما في وصفة.</p>}</div>
        )}
      </section>
    );
  } else {
    const [products, used] = await Promise.all([
      db.item.findMany({ where: { kind: 'PRODUCT', isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      db.componentUse.findMany({ where: { materialItemId: id }, select: { productItemId: true } }),
    ]);
    const usedIds = new Set(used.map((u) => u.productItemId));
    uses = (
      <section className="card" aria-label="بيستعمل لـ" style={{ display: 'grid', gap: 8 }}>
        <h2>بيستعمل لـ</h2>
        <p className="note">المنتجات اللي بتحتاج هالمادة. هاد ترتيب بس، مو قفل: تقدر تستعملها بأي منتج.</p>
        {canEdit ? <UsesChecklist products={products.map((p) => ({ ...p, on: usedIds.has(p.id) }))} toggle={toggleUseAction.bind(null, id)} /> : <p className="note">{products.filter((p) => usedIds.has(p.id)).map((p) => p.name).join('، ') || '—'}</p>}
      </section>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>{item.name}</h1>
        <p><bdi dir="ltr">{item.sku}</bdi> · {KIND_LABEL[kind]} · {item.unit.name}{item.category ? ` · ${item.category.name}` : ''}</p>
      </div>
      <div className="btn-row">
        {kind === 'PRODUCT' && <span className="chip">{SOURCING_LABEL[item.sourcing as Sourcing]}</span>}
        {item.isSample && <span className="chip chip-warn">عيّنة تجريبية</span>}
        {item.isTest && <span className="chip">تجريبي</span>}
        {!item.isActive && <span className="chip chip-bad">موقوف</span>}
        <span className="chip">الكل <bdi dir="ltr">{onHand.toString()}</bdi> · متاح <bdi dir="ltr">{onHand.toString()}</bdi></span>
        {canEdit && <EditItem item={{ id, name: item.name, kind, sourcing: item.sourcing as Sourcing, categoryId: item.categoryId, isTest: item.isTest, isActive: item.isActive, alertLevel: (await db.itemAlert.findUnique({ where: { itemId: id } }))?.level.toString().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') ?? '' }} categories={categories.map((c) => ({ id: c.id, label: c.name }))} update={updateItemAction.bind(null, id)} setActive={setItemActiveAction.bind(null, id)} />}
      </div>
      {builder}
      {uses}
      <section className="card" aria-label="الدفعات" style={{ display: 'grid', gap: 10 }}>
        <h2>الدفعات</h2>
        <p className="note">كل دفعة بعددها وسعرها. اللي أقدم بيطلع أول.</p>
        <BatchesPanel rows={batches} baseCurrency={base} wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))} today={today} canAddCost={canAddCost} addCost={addCostAction} priceIt={priceBatchAction} correct={correctPriceAction} />
      </section>
      {kind === 'PRODUCT' && (
        <details className="card">
          <summary>منتجات المتاجر المربوطة ({item.links.length})</summary>
          {item.links.length === 0 ? <p className="note">ما في منتج مربوط. من «منتجات بلا ربط» بتربطه.</p> : item.links.map((l) => (
            <div key={l.id} className="rowitem">
              <span className="grow"><b>{omsProducts.get(l.omsProductId) ?? '—'}</b><br /><small className="note">{storeName.get(l.omsStoreId) ?? '—'}</small></span>
              <span className="chip">{LINK_LABEL[l.linkedBy] ?? l.linkedBy}</span>
            </div>
          ))}
        </details>
      )}
      <details className="card">
        <summary>ألوان ومقاسات ({item.variants.length})</summary>
        {canEdit ? <VariantsPanel variants={item.variants.map((v) => ({ id: v.id, label: v.label, isActive: v.isActive }))} add={addVariantAction.bind(null, id)} setActive={setVariantActiveAction.bind(null, id)} /> : <p className="note">{item.variants.map((v) => v.label).join('، ') || '—'}</p>}
      </details>
      <details className="card">
        <summary>وحدات التعبئة ({item.units.length})</summary>
        {canEdit ? <UnitsPanel baseUnit={item.unit.name} units={item.units.map((u) => ({ id: u.id, label: u.label, num: u.num, den: u.den }))} add={addUnitAction.bind(null, id)} archive={archiveUnitAction.bind(null, id)} /> : <p className="note">{item.units.map((u) => `1 ${u.label} = ${u.num} ${item.unit.name}`).join('، ') || '—'}</p>}
      </details>
    </div>
  );
}
