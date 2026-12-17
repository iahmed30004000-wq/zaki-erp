'use client';

import { useActionState, useState, useTransition } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { ItemState } from '@/app/(app)/stock/items/actions';
import { SOURCING, SOURCING_LABEL, type Kind, type Sourcing } from '@/core/items/labels';

export interface Opt { id: string; label: string }
type FormAction = (prev: ItemState, fd: FormData) => Promise<ItemState>;

/** Edit the item's few facts in a sheet; «وقّفه» sits there too, never beside the main action. */
export function EditItem({ item, categories, update, setActive }: {
  item: { id: string; alertLevel?: string; name: string; kind: Kind; sourcing: Sourcing; categoryId: string | null; isTest: boolean; isActive: boolean };
  categories: Opt[];
  update: FormAction;
  setActive: (active: boolean) => Promise<ItemState>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [state, act, busy] = useActionState<ItemState, FormData>(async (p, fd) => {
    const r = await update(p, fd);
    if (r.ok) setOpen(false);
    return r;
  }, {});
  const [stopErr, setStopErr] = useState('');
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>عدّل</button>
      {open && (
        <Sheet title="عدّل الصنف" onClose={() => setOpen(false)}>
          <form action={act} style={{ display: 'grid', gap: 14 }}>
            <div className="field"><label htmlFor="ei-name">الاسم</label><input id="ei-name" name="name" className="input" required defaultValue={item.name} autoComplete="off" /></div>
            {item.kind === 'PRODUCT' && (
              <div className="field">
                <label htmlFor="ei-src">كيف بيجي المنتج</label>
                <select id="ei-src" name="sourcing" className="select" defaultValue={item.sourcing}>
                  {SOURCING.map((s) => <option key={s} value={s}>{SOURCING_LABEL[s]}</option>)}
                </select>
              </div>
            )}
            <div className="field">
              <label htmlFor="ei-cat">التصنيف</label>
              <select id="ei-cat" name="categoryId" className="select" defaultValue={item.categoryId ?? ''}>
                <option value="">بدون</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            {item.alertLevel !== undefined && <div className="field"><label htmlFor="ei-alert">حد التنبيه «قرّبت تخلص» (فاضي = بلا حد)</label><input id="ei-alert" name="alertLevel" className="input" inputMode="decimal" dir="ltr" autoComplete="off" defaultValue={item.alertLevel} /></div>}
            <label className="rowitem" style={{ borderBottom: 0 }}><input type="checkbox" name="isTest" defaultChecked={item.isTest} /> <span>صنف تجريبي (بيختفي من يومك العادي)</span></label>
            {state.error && <p className="err" role="alert">{state.error}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'احفظ'}</button>
          </form>
          <div className="btn-row">
            <button type="button" className={item.isActive ? 'btn btn-danger' : 'btn'} disabled={pending} onClick={() => start(async () => {
              const r = await setActive(!item.isActive);
              if (r.error) setStopErr(r.error); else setOpen(false);
            })}>{item.isActive ? 'وقّفه' : 'رجّعه'}</button>
          </div>
          {stopErr && <p className="err" role="alert">{stopErr}</p>}
        </Sheet>
      )}
    </>
  );
}

/** Variants: one per colour or size; the same one in two stores is one line here. */
export function VariantsPanel({ variants, add, setActive }: {
  variants: { id: string; label: string; isActive: boolean }[];
  add: FormAction;
  setActive: (id: string, active: boolean) => Promise<ItemState>;
}) {
  const [state, act, busy] = useActionState<ItemState, FormData>(add, {});
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {variants.length === 0 ? <p className="note">ما في ألوان أو مقاسات. الصنف بيتباع كما هو.</p> : (
        <div>
          {variants.map((v) => (
            <div key={v.id} className="rowitem">
              <span className="grow">{v.label}</span>
              {!v.isActive && <span className="chip chip-bad">موقوف</span>}
              <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => start(async () => { await setActive(v.id, !v.isActive); })}>{v.isActive ? 'وقّفه' : 'رجّعه'}</button>
            </div>
          ))}
        </div>
      )}
      <form action={act} style={{ display: 'grid', gap: 10 }}>
        <div className="field"><label htmlFor="vp-label">لون أو مقاس جديد</label><input id="vp-label" name="label" className="input" required autoComplete="off" /></div>
        <div className="field"><label htmlFor="vp-opts">خياراته (اختياري، افصلهم بفاصلة)</label><input id="vp-opts" name="options" className="input" autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <div className="btn-row"><button className="btn" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'أضف'}</button></div>
      </form>
    </div>
  );
}

/** Pack units: «1 كرتونة = 24 علبة». Whole numbers only, so a conversion is exact. */
export function UnitsPanel({ baseUnit, units, add, archive }: {
  baseUnit: string;
  units: { id: string; label: string; num: number; den: number }[];
  add: FormAction;
  archive: (id: string) => Promise<ItemState>;
}) {
  const [state, act, busy] = useActionState<ItemState, FormData>(add, {});
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {units.length === 0 ? <p className="note">ما في وحدات تعبئة. الوحدة الأساسية: {baseUnit}.</p> : (
        <div>
          {units.map((u) => (
            <div key={u.id} className="rowitem">
              <span className="grow">1 {u.label} = {u.den === 1 ? u.num : `${u.num}/${u.den}`} {baseUnit}</span>
              <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => start(async () => { await archive(u.id); })}>شيلها</button>
            </div>
          ))}
        </div>
      )}
      <form action={act} style={{ display: 'grid', gap: 10 }}>
        <div className="field"><label htmlFor="up-label">اسم الوحدة</label><input id="up-label" name="label" className="input" required autoComplete="off" placeholder="مثلاً كرتونة" /></div>
        <div className="field"><label htmlFor="up-num">كم {baseUnit} بالواحدة؟</label><input id="up-num" name="num" className="input" inputMode="numeric" required autoComplete="off" dir="ltr" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <div className="btn-row"><button className="btn" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'أضف'}</button></div>
      </form>
    </div>
  );
}

/** «بيستعمل لـ»: the products this component can serve. A hint that orders the assembly screen, never a lock. */
export function UsesChecklist({ products, toggle }: { products: { id: string; name: string; on: boolean }[]; toggle: (productId: string, on: boolean) => Promise<ItemState> }) {
  const [on, setOn] = useState<Set<string>>(new Set(products.filter((p) => p.on).map((p) => p.id)));
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  if (products.length === 0) return <p className="note">ما في منتجات لسا.</p>;
  return (
    <div>
      {products.map((p) => (
        <label key={p.id} className="rowitem" style={{ minHeight: 48 }}>
          <input
            type="checkbox"
            checked={on.has(p.id)}
            disabled={pending}
            onChange={(e) => {
              const next = new Set(on);
              if (e.target.checked) next.add(p.id); else next.delete(p.id);
              setOn(next);
              start(async () => {
                const r = await toggle(p.id, e.target.checked);
                if (r.error) { setError(r.error); setOn(on); }
              });
            }}
          />
          <span className="grow">{p.name}</span>
        </label>
      ))}
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}
