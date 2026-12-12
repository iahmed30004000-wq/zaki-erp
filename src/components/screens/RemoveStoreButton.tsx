'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { RemoveState } from '@/app/(app)/general/stores/actions';

type RemoveAction = (storeId: string, prev: RemoveState) => Promise<RemoveState>;

/** «احذف من القائمة» on a store row: asks first, says what it does, and says the reason when it is refused. */
export function RemoveStoreButton({ storeId, storeName, remove }: { storeId: string; storeName: string; remove: RemoveAction }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>احذف من القائمة</button>
      {open && <Ask storeId={storeId} storeName={storeName} remove={remove} onClose={() => setOpen(false)} />}
    </>
  );
}

function Ask({ storeId, storeName, remove, onClose }: { storeId: string; storeName: string; remove: RemoveAction; onClose: () => void }) {
  const [state, act, pending] = useActionState<RemoveState, FormData>(async (p) => {
    const r = await remove(storeId, p);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title={`احذف «${storeName}» من القائمة؟`} onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بنسأل مدير الطلبات أول. إذا المتجر لسا عنده ما بينحذف. وإذا مش عنده، بيضل محفوظ بالسجل القديم، وبينشال ربطه بالمخازن، وبيختفي من كل القوائم والاختيارات. وأي متجر تاني انحذف من مدير الطلبات بيطلع كمان من القوائم.</p>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-danger" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احذفه من القائمة'}</button>
        <button className="btn" type="button" onClick={onClose}>تراجع</button>
      </form>
    </Sheet>
  );
}
