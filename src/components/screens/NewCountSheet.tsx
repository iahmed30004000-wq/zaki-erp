'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { CountState } from '@/app/(app)/stock/counts/actions';

/** «ورقة جرد جديدة»: which warehouse, and whether it is the opening count. «ابدأ الجرد» is the one filled button of the sheet. */
export function NewCountSheet({ warehouses, today, action }: { warehouses: { id: string; label: string }[]; today: string; action: (prev: CountState, fd: FormData) => Promise<CountState> }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'REGULAR' | 'OPENING'>('REGULAR');
  const [state, act, busy] = useActionState<CountState, FormData>(action, {});
  return (
    <>
      <div className="btn-row"><button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>ورقة جرد جديدة</button></div>
      {open && (
        <Sheet title="ورقة جرد جديدة" onClose={() => setOpen(false)}>
          <form action={act} style={{ display: 'grid', gap: 14 }}>
            <div className="field">
              <label htmlFor="ns-wh">أي مخزن؟</label>
              <select id="ns-wh" name="warehouseId" className="select" defaultValue={warehouses.length === 1 ? warehouses[0]!.id : ''} required>
                <option value="">اختار المخزن</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
              </select>
            </div>
            <div className="chips" role="group" aria-label="نوع الجرد">
              <button type="button" className="chipbtn" aria-pressed={mode === 'REGULAR'} onClick={() => setMode('REGULAR')}>جرد عادي</button>
              <button type="button" className="chipbtn" aria-pressed={mode === 'OPENING'} onClick={() => setMode('OPENING')}>جرد افتتاحي</button>
            </div>
            <input type="hidden" name="mode" value={mode} />
            {mode === 'OPENING' && (
              <>
                <p className="note">الجرد الافتتاحي بيفتح أول دفعات المخزن. الكمية بتنعدّ، والسعر بيكتبه اللي بيوافق.</p>
                <div className="field"><label htmlFor="ns-age">عمر البضاعة من أي يوم؟</label><input id="ns-age" name="ageDay" type="date" className="input" dir="ltr" defaultValue={today} /></div>
              </>
            )}
            {state.error && <p className="err" role="alert">{state.error}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'ابدأ الجرد'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
