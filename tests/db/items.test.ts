import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAutoLink, createItemForProduct, linkProduct, unlinkedProducts, type OmsProduct } from '@/core/items/auto-link';
import { ItemError, addComponentUse, addItemUnit, addVariant, baseToPack, createItem, listItems, packToBase, removeComponentUse, setComponentUses, setItemActive, updateItem } from '@/core/items/items';
import { addRecipeVersion, archiveRecipe, createRecipe, recipesOf } from '@/core/items/recipes';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const prod = (id: string, store: string, name: string, extra: Partial<OmsProduct> = {}): OmsProduct => ({ id, store_id: store, sku: null, name, source_type: 'MANUFACTURED', variants: [], ...extra });

describe.runIf(hasDb)('items, variants, packs, links and recipes (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const user = 'test-user'; // a person's id; nothing here needs the row itself
  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    await c().storeMirror.createMany({
      data: [
        { id: 'st-a', source: 'OMS', name: 'متجر أ', currencyCode: 'XAA', status: 'ACTIVE' },
        { id: 'st-b', source: 'OMS', name: 'متجر ب', currencyCode: 'XBB', status: 'ACTIVE' },
        { id: 'st-bench', source: 'OMS', name: 'متجر اختبار', currencyCode: 'XAA', status: 'ACTIVE', isTest: true },
      ],
    });
  }, 60_000);
  afterAll(async () => h?.drop());
  const setSnapshot = (products: OmsProduct[], pairs: { product_a_id: string; product_b_id: string }[] = []) =>
    c().registrySnapshot.upsert({ where: { source: 'OMS' }, create: { source: 'OMS', data: { products, pairs } as object }, update: { data: { products, pairs } as object } });
  const unitId = async (name = 'عدد') => (await c().unit.findFirstOrThrow({ where: { name } })).id;
  const refuse = (p: Promise<unknown>, part: string) => expect(p).rejects.toThrow(part);

  /* ── the link of products to items ── */

  it('twins named by pairs become one item; every product ends tied or waiting', async () => {
    await setSnapshot(
      [prod('p-1', 'st-a', 'كريم الأيدي'), prod('p-2', 'st-b', 'كريم الأيدي (ب)'), prod('p-3', 'st-a', 'عطر')],
      [{ product_a_id: 'p-1', product_b_id: 'p-2' }]
    );
    const r = await applyAutoLink(c(), null);
    expect(r).toMatchObject({ created: 2, linked: 1, proposed: 0 });
    const l1 = await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'p-1' } });
    const l2 = await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'p-2' } });
    expect(l2.itemId).toBe(l1.itemId);
    expect(l2.linkedBy).toBe('AUTO_PAIR');
    expect(await c().item.count({ where: { kind: 'PRODUCT' } })).toBe(2);
    expect((await applyAutoLink(c(), null))).toMatchObject({ created: 0, linked: 0 }); // and again changes nothing
  });

  it('the same SKU links to the item that has it; the source type decides the sourcing; a bench store makes a test item', async () => {
    const hand = await createItem(c(), { name: 'صابون', kind: 'PRODUCT', sourcing: 'READY', sku: 'SOAP-1' }, null);
    await setSnapshot([prod('q-1', 'st-b', 'صابون سائل', { sku: 'soap-1' }), prod('q-2', 'st-a', 'علبة جاهزة', { source_type: 'PURCHASED' }), prod('q-3', 'st-bench', 'منتج للتجربة')]);
    await applyAutoLink(c(), null);
    const l = await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'q-1' } });
    expect(l).toMatchObject({ itemId: hand.id, linkedBy: 'AUTO_SKU' });
    const bought = await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'q-2' }, include: { item: true } });
    expect(bought.item.sourcing).toBe('READY');
    const made = await c().item.findFirstOrThrow({ where: { name: 'منتج للتجربة' } });
    expect(made.isTest).toBe(true);
    const normal = await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'p-3' }, include: { item: true } });
    expect(normal.item).toMatchObject({ sourcing: 'IN_HOUSE', isTest: false, isSample: false });
  });

  it('the same name in another store is only proposed; one tap ties it, or makes a new item', async () => {
    await setSnapshot([prod('p-1', 'st-a', 'كريم الأيدي'), prod('n-1', 'st-b', 'كريم  الأيدي!'), prod('n-2', 'st-b', 'اسم مختلف تماماً')]);
    const r = await applyAutoLink(c(), null);
    expect(r).toMatchObject({ proposed: 1, created: 1 });
    expect(await c().productLink.findUnique({ where: { omsProductId: 'n-1' } })).toBeNull(); // not applied
    const rows = await unlinkedProducts(c());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId: 'n-1', storeName: 'متجر ب', proposal: { itemName: 'كريم الأيدي' } });
    await linkProduct(c(), 'n-1', rows[0]!.proposal!.itemId, user);
    expect(await unlinkedProducts(c())).toEqual([]);
    expect((await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'n-1' } })).linkedBy).toBe('MANUAL');
    await refuse(linkProduct(c(), 'n-1', rows[0]!.proposal!.itemId, user), 'مربوط من قبل');
  });

  it('a rename in the order system updates the mirror and leaves the item alone; a new product gets its item when its event arrives', async () => {
    const itemBefore = (await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'p-1' }, include: { item: true } })).item;
    await receive(c(), 'OMS', [
      { seq: 1, type: 'product.changed', key: 'pc:1', data: prod('p-1', 'st-a', 'كريم الأيدي — اسم جديد') },
      { seq: 2, type: 'product.changed', key: 'pc:2', data: prod('z-9', 'st-a', 'منتج جديد من الحدث', { variants: [{ id: 'v-1', label: 'أزرق', option_values: ['أزرق'] }] }) },
    ]);
    expect((await processInbox(c(), 'OMS')).processed).toBe(2);
    const snap = (await c().registrySnapshot.findUniqueOrThrow({ where: { source: 'OMS' } })).data as unknown as { products: OmsProduct[] };
    expect(snap.products.find((p) => p.id === 'p-1')!.name).toBe('كريم الأيدي — اسم جديد');
    expect((await c().item.findUniqueOrThrow({ where: { id: itemBefore.id } })).name).toBe(itemBefore.name);
    const added = await c().productLink.findUniqueOrThrow({ where: { omsProductId: 'z-9' }, include: { item: { include: { variants: true } } } });
    expect(added.item.name).toBe('منتج جديد من الحدث');
    expect(added.item.hasVariants).toBe(true);
    expect(added.item.variants.map((v) => v.label)).toEqual(['أزرق']);
  });

  it('variants map by the sorted option labels: the same colour and size in two stores is one variant', async () => {
    await setSnapshot([
      prod('m-1', 'st-a', 'قميص', { variants: [{ id: 'mv-1', label: 'أحمر / كبير', option_values: ['كبير', 'أحمر'] }] }),
      prod('m-2', 'st-b', 'قميص', { variants: [{ id: 'mv-2', label: 'كبير - أحمر', option_values: ['أحمر', 'كبير'] }, { id: 'mv-3', label: 'أزرق', option_values: ['أزرق'] }] }),
    ]);
    await applyAutoLink(c(), null);
    const item = await c().item.findFirstOrThrow({ where: { name: 'قميص' }, include: { variants: true } });
    expect(await c().productLink.count({ where: { itemId: item.id } })).toBe(1);
    await createItemForProduct(c(), 'm-2', null).catch((e) => expect(String(e)).toContain('مربوط')); // m-2 is only proposed/linked once
    const links = await c().variantLink.findMany({ where: { itemVariant: { itemId: item.id } } });
    expect(links.map((l) => l.omsVariantId).sort()).toEqual(['mv-1']);
  });

  /* ── pack units are exact ── */

  it('1 كرتونة = 24 علبة converts both ways with no remainder; bad packs are refused', async () => {
    const box = await createItem(c(), { name: 'علبة فاضية', kind: 'MATERIAL' }, user);
    const carton = await addItemUnit(c(), box.id, { label: 'كرتونة', num: '24' }, user);
    expect(packToBase('3', carton).toString()).toBe('72');
    expect(baseToPack('72', carton).toString()).toBe('3');
    expect(baseToPack('48', carton).toString()).toBe('2');
    expect(baseToPack(packToBase('7', carton), carton).toString()).toBe('7');
    await refuse(addItemUnit(c(), box.id, { label: 'كرتونة', num: '12' }, user), 'فيه وحدة بهالاسم');
    await refuse(addItemUnit(c(), box.id, { label: 'عدد', num: '12' }, user), 'الأساسية');
    await refuse(addItemUnit(c(), box.id, { label: 'نص', num: '1.5' }, user), 'رقم صحيح');
    await refuse(addItemUnit(c(), box.id, { label: 'صفر', num: '0' }, user), 'رقم صحيح');
  });

  /* ── components: «بيستعمل لـ» ── */

  it('a component referenced to two products shows on both and not on a third; the reference never blocks a recipe', async () => {
    const [a, b, third] = await Promise.all(['منتج أ', 'منتج ب', 'منتج ج'].map((name) => createItem(c(), { name, kind: 'PRODUCT' }, user)));
    const bottle = await createItem(c(), { name: 'عبوة 10 مل', kind: 'MATERIAL' }, user);
    await setComponentUses(c(), bottle.id, [a!.id, b!.id], user);
    const serving = async (id: string) => (await c().componentUse.findMany({ where: { productItemId: id } })).map((u) => u.materialItemId);
    expect(await serving(a!.id)).toEqual([bottle.id]);
    expect(await serving(b!.id)).toEqual([bottle.id]);
    expect(await serving(third!.id)).toEqual([]);
    // inline add / remove, and adding twice does nothing
    expect(await addComponentUse(c(), bottle.id, third!.id, user)).toBe(true);
    expect(await addComponentUse(c(), bottle.id, third!.id, user)).toBe(false);
    expect(await removeComponentUse(c(), bottle.id, third!.id, user)).toBe(true);
    // a component that is NOT referenced to the product can still go into its recipe: a suggestion, never a lock
    const sticker = await createItem(c(), { name: 'ستيكر', kind: 'MATERIAL' }, user);
    await createRecipe(c(), { itemId: a!.id, lines: [{ materialItemId: sticker.id, qty: '1' }, { materialItemId: bottle.id, qty: '1' }] }, user);
    await refuse(setComponentUses(c(), a!.id, [b!.id], user), 'مش مكوّن');
    await refuse(setComponentUses(c(), bottle.id, ['nope'], user), 'مو موجود');
  });

  /* ── recipes ── */

  it('a recipe is optional; quantities keep fractions exactly; an edit is a new version and version 1 never changes', async () => {
    const product = await createItem(c(), { name: 'كريم للوصفة', kind: 'PRODUCT' }, user);
    const gram = await c().unit.findFirstOrThrow({ where: { name: 'غرام' } });
    const powder = await createItem(c(), { name: 'بودرة', kind: 'MATERIAL', unitId: gram.id }, user);
    const bottle = await createItem(c(), { name: 'عبوة للوصفة', kind: 'MATERIAL' }, user);
    expect(await recipesOf(c(), product.id)).toEqual([]); // optional

    const made = await createRecipe(c(), { itemId: product.id, lines: [{ materialItemId: bottle.id, qty: '1/50' }, { materialItemId: powder.id, qty: '12.5' }] }, user);
    expect(made.version).toBe(1);
    const lines = await c().recipeLine.findMany({ where: { versionId: made.versionId }, orderBy: { position: 'asc' } });
    expect(lines.map((l) => String(l.qtyPerUnit))).toEqual(['0.02', '12.5']); // 0.020000
    expect(lines[0]!.enteredText).toBe('1/50');

    const v2 = await addRecipeVersion(c(), made.recipeId, { lines: [{ materialItemId: bottle.id, qty: '1' }], note: 'بدون بودرة' }, user);
    expect(v2.version).toBe(2);
    const v1Lines = await c().recipeLine.findMany({ where: { versionId: made.versionId } });
    expect(v1Lines).toHaveLength(2); // version 1 is exactly as it was
    const view = (await recipesOf(c(), product.id))[0]!;
    expect(view).toMatchObject({ version: 2, versions: 2, note: 'بدون بودرة', isDefault: true });
    expect(view.lines.map((l) => l.materialName)).toEqual(['عبوة للوصفة']);

    // the database itself refuses to rewrite or remove a written version
    await expect(c().recipeVersion.update({ where: { id: made.versionId }, data: { note: 'تعديل' } })).rejects.toThrow();
    await expect(c().recipeLine.update({ where: { id: v1Lines[0]!.id }, data: { position: 9 } })).rejects.toThrow();
    await expect(c().recipeLine.deleteMany({ where: { versionId: made.versionId } })).rejects.toThrow();
    await expect(c().recipeVersion.deleteMany({ where: { recipeId: made.recipeId } })).rejects.toThrow();

    // archive, never delete
    await archiveRecipe(c(), made.recipeId, user);
    await refuse(addRecipeVersion(c(), made.recipeId, { lines: [{ materialItemId: bottle.id, qty: '1' }] }, user), 'مؤرشفة');
    expect((await recipesOf(c(), product.id))[0]).toMatchObject({ archived: true });
  });

  it('a line typed in a pack unit is kept in the component\'s own unit; what makes no sense writes nothing', async () => {
    const product = await createItem(c(), { name: 'منتج الوصفة 2', kind: 'PRODUCT' }, user);
    const box = await createItem(c(), { name: 'علبة بالكرتونة', kind: 'MATERIAL' }, user);
    await addItemUnit(c(), box.id, { label: 'كرتونة', num: '24' }, user);
    const made = await createRecipe(c(), { itemId: product.id, lines: [{ materialItemId: box.id, qty: '1/48', unitLabel: 'كرتونة' }] }, user);
    const l = await c().recipeLine.findFirstOrThrow({ where: { versionId: made.versionId } });
    expect([String(l.qtyPerUnit), l.enteredText, l.enteredUnitLabel]).toEqual(['0.5', '1/48', 'كرتونة']); // half a box per piece

    const bad = (lines: Parameters<typeof createRecipe>[1]['lines'], part: string) => refuse(createRecipe(c(), { itemId: product.id, lines }, user), part);
    await bad([], 'سطر واحد');
    await bad([{ materialItemId: box.id, qty: '1' }, { materialItemId: box.id, qty: '2' }], 'مرتين');
    await bad([{ materialItemId: box.id, qty: '0' }], 'أكبر من صفر');
    await bad([{ materialItemId: box.id, qty: 'abc' }], 'أرقام بس');
    await bad([{ materialItemId: box.id, qty: '1/3' }], 'أكتر من 6 خانات');
    await bad([{ materialItemId: box.id, qty: '1', unitLabel: 'جوال' }], 'مو موجودة');
    await bad([{ materialItemId: 'ghost', qty: '1' }], 'مو موجود');
    await bad([{ materialItemId: product.id, qty: '1' }], 'مو موجود'); // a product is not a component
    await refuse(createRecipe(c(), { itemId: box.id, lines: [{ materialItemId: box.id, qty: '1' }] }, user), 'لمنتج');
    expect(await c().recipe.count({ where: { itemId: product.id } })).toBe(1); // the refused ones wrote nothing
  });

  /* ── items themselves ── */

  it('an item needs a name; its code is the owner\'s prefix and a running number; a category must fit its kind; nothing is deleted', async () => {
    await refuse(createItem(c(), { name: '  ', kind: 'PRODUCT' }, user), 'اسم');
    const a = await createItem(c(), { name: 'صنف أول', kind: 'PRODUCT' }, user);
    const b = await createItem(c(), { name: 'صنف ثاني', kind: 'PRODUCT', sku: a.sku }, user); // a taken code falls back to the next free one
    expect(a.sku).toMatch(/^ITM-\d{6}$/);
    expect(b.sku).not.toBe(a.sku);
    const cat = await c().category.create({ data: { name: 'عطور', kind: 'PRODUCT' } });
    await refuse(createItem(c(), { name: 'مكوّن', kind: 'MATERIAL', categoryId: cat.id }, user), 'مش لهالنوع');
    await updateItem(c(), a.id, { name: 'صنف معدّل', categoryId: cat.id, sourcing: 'FACTORY' }, user);
    expect(await c().item.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ name: 'صنف معدّل', categoryId: cat.id, sourcing: 'FACTORY' });
    await addVariant(c(), a.id, 'أخضر', ['أخضر'], user);
    await refuse(addVariant(c(), a.id, 'أخضر', ['أخضر'], user), 'موجود');
    await setItemActive(c(), a.id, false, user);
    expect((await listItems(c(), { tab: 'PRODUCT', q: 'معدّل' })).map((r) => r.name)).toEqual([]);
    expect((await listItems(c(), { tab: 'PRODUCT', q: 'معدّل', includeStopped: true })).map((r) => r.name)).toEqual(['صنف معدّل']);
    await expect(c().item.deleteMany({ where: { id: a.id } })).rejects.toThrow(); // referenced rows keep it; and the app never offers delete
    await refuse(updateItem(c(), 'nope', { name: 'x' }, user), 'مو موجود');
    void ItemError;
  });

  it('the list filters: tab, name or code, sourcing, needs-a-link, test', async () => {
    const needs = await listItems(c(), { tab: 'PRODUCT', needsLink: true });
    expect(needs.every((r) => r.links === 0)).toBe(true);
    expect(needs.length).toBeGreaterThan(0);
    expect((await listItems(c(), { tab: 'MATERIAL' })).every((r) => r.kind === 'MATERIAL')).toBe(true);
    expect((await listItems(c(), { tab: 'PRODUCT', test: true })).map((r) => r.name)).toEqual(['منتج للتجربة']);
    expect((await listItems(c(), { tab: 'PRODUCT', test: false })).some((r) => r.isTest)).toBe(false);
    expect((await listItems(c(), { tab: 'PRODUCT', sourcing: 'READY' })).every((r) => r.sourcing === 'READY')).toBe(true);
    expect((await listItems(c(), { tab: 'PRODUCT', q: 'soap' })).map((r) => r.sku)).toEqual(['SOAP-1']);
    void unitId;
  });
});
