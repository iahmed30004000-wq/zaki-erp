'use client';

import { useActionState, useState } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import type { StoreLinkRow } from '@/core/expenses/store-links';
import type { LinksState } from '@/app/(app)/general/links/actions';
import type { RemoveState } from '@/app/(app)/general/stores/actions';
import { RemoveStoreButton } from './RemoveStoreButton';

interface Warehouse { id: string; name: string }
type SaveAction = (storeId: string, prev: LinksState, fd: FormData) => Promise<LinksState>;

/** Which warehouses serve each store, in order: the first is tried first. A change only moves this month's shares. */
export function StoreLinks({ rows, warehouses, canEdit, save, canRemove = false, remove }: { rows: StoreLinkRow[]; warehouses: Warehouse[]; canEdit: boolean; save: SaveAction; canRemove?: boolean; remove?: (storeId: string, prev: RemoveState) => Promise<RemoveState> }) {
  const [editing, setEditing] = useState<StoreLinkRow | null>(null);
  if (rows.length === 0) return <EmptyState title="ما في متاجر" sentence="اربط مدير الطلبات من «الربط» وبتنجاب المتاجر لحالها." />;
  return (
    <>
      <div className="card" role="list" aria-label="المتاجر والمخازن">
        {rows.map((r) => (
          <div key={r.storeId} className="mv-row" role="listitem">
            <div className="mv-main">
              <span className="grow"><b>{r.storeName}</b><br />
                <small className="note">{r.links.length ? r.links.map((l, i) => `${i + 1}. ${l.warehouseName}`).join(' · ') : 'مو مربوط بأي مخزن'}</small>
              </span>
              {canEdit && <button type="button" className="btn" onClick={() => setEditing(r)}>عدّل</button>}
              {canRemove && remove && <RemoveStoreButton storeId={r.storeId} storeName={r.storeName} remove={remove} />}
            </div>
          </div>
        ))}
      </div>
      {editing && <EditLinks row={editing} warehouses={warehouses} save={save} onClose={() => setEditing(null)} />}
    </>
  );
}

function EditLinks({ row, warehouses, save, onClose }: { row: StoreLinkRow; warehouses: Warehouse[]; save: SaveAction; onClose: () => void }) {
  const [state, act, pending] = useActionState<LinksState, FormData>(async (p, fd) => {
    const r = await save(row.storeId, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  const [ids, setIds] = useState(row.links.map((l) => l.warehouseId));
  const name = (id: string) => warehouses.find((w) => w.id === id)?.name ?? '—';
  const move = (i: number, d: number) => setIds((a) => {
    const b = a.slice();
    const [x] = b.splice(i, 1);
    b.splice(i + d, 0, x!);
    return b;
  });
  const free = warehouses.filter((w) => !ids.includes(w.id));
  return (
    <Sheet title={row.storeName} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">المخزن الأول بالقائمة هو الأول بالأولوية. المصاريف اللي بتنزل على المخزن بتنقسم على متاجره حسب هالربط.</p>
        {ids.length === 0 ? <p className="note">المتجر مو مربوط بأي مخزن.</p> : (
          <div className="card" role="list">
            {ids.map((id, i) => (
              <div key={id} className="mv-main" role="listitem">
                <input type="hidden" name="warehouseIds" value={id} />
                <span className="grow">{i + 1}. {name(id)}</span>
                <button type="button" className="btn btn-ghost btn-icon" aria-label="لفوق" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="arrow-up" /></button>
                <button type="button" className="btn btn-ghost btn-icon" aria-label="لتحت" disabled={i === ids.length - 1} onClick={() => move(i, 1)}><Icon name="arrow-down" /></button>
                <button type="button" className="btn btn-ghost btn-icon" aria-label="شيله" onClick={() => setIds((a) => a.filter((x) => x !== id))}><Icon name="close" /></button>
              </div>
            ))}
          </div>
        )}
        {free.length > 0 && (
          <div className="field">
            <label htmlFor="sl-add">أضف مخزن</label>
            <select id="sl-add" className="select" value="" onChange={(e) => e.target.value && setIds((a) => [...a, e.target.value])}>
              <option value="">اختار مخزن</option>
              {free.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
        {warehouses.length === 0 && <p className="note">ما في مخازن شغّالة. أضف مخزن من «المخازن» وارجع.</p>}
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احفظ'}</button>
      </form>
    </Sheet>
  );
}
