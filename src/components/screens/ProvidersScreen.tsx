'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ProviderState } from '@/app/(app)/ai/providers/actions';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';

export interface ProviderRow { id: string; name: string; kind: string; model: string; isLocal: boolean; enabled: boolean; budgetK: number; usedK: number; hasKey: boolean; keyHint: string | null; hasUrl: boolean; state: 'READY' | 'OFF' | 'NO_KEY' | 'BUDGET' }
const STATE: Record<ProviderRow['state'], { word: string; cls: string }> = {
  READY: { word: 'شغّال', cls: 'chip-ok' }, OFF: { word: 'مطفي', cls: '' }, NO_KEY: { word: 'ما إله مفتاح', cls: 'chip-warn' }, BUDGET: { word: 'الميزانية خلصت', cls: 'chip-bad' },
};

export function ProvidersScreen({ rows, kinds, save, move, test }: {
  rows: ProviderRow[];
  kinds: { kind: string; label: string }[];
  save: (prev: ProviderState, fd: FormData) => Promise<ProviderState>;
  move: (id: string, dir: -1 | 1) => Promise<ProviderState>;
  test: (id: string) => Promise<ProviderState>;
}) {
  const [edit, setEdit] = useState<ProviderRow | 'new' | null>(null);
  return (
    <>
      {rows.length === 0 ? (
        <div className="empty"><b>ما في مزوّد مربوط</b><p>الأرقام والشرح شغّالين عادي. اربط مزوّد إذا بدك تسأل بكلامك.</p></div>
      ) : (
        <div className="card" role="list">
          {rows.map((r, i) => <Row key={r.id} r={r} first={i === 0} last={i === rows.length - 1} move={move} test={test} onEdit={() => setEdit(r)} />)}
        </div>
      )}
      <div className="btn-row"><button type="button" className="btn btn-primary" onClick={() => setEdit('new')}>مزوّد جديد</button></div>
      {edit && (
        <Sheet title={edit === 'new' ? 'مزوّد جديد' : 'عدّل المزوّد'} onClose={() => setEdit(null)}>
          <Form row={edit === 'new' ? null : edit} kinds={kinds} save={save} onDone={() => setEdit(null)} />
        </Sheet>
      )}
    </>
  );
}

function Row({ r, first, last, move, test, onEdit }: { r: ProviderRow; first: boolean; last: boolean; move: (id: string, dir: -1 | 1) => Promise<ProviderState>; test: (id: string) => Promise<ProviderState>; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<ProviderState>({});
  const s = STATE[r.state];
  return (
    <div className="rowitem" role="listitem" style={{ display: 'grid', gap: 6 }}>
      <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="لفوق" disabled={busy || first} onClick={() => start(async () => { await move(r.id, -1); })}><Icon name="arrow-up" /></button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="لتحت" disabled={busy || last} onClick={() => start(async () => { await move(r.id, 1); })}><Icon name="arrow-down" /></button>
        <b className="grow"><bdi dir="ltr" className="nw">{r.name}</bdi></b>
        <span className={`chip ${s.cls}`}>{s.word}</span>
      </div>
      <button type="button" className="btn btn-ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'خبّي التفاصيل' : 'التفاصيل'}</button>
      {open && (
        <div style={{ display: 'grid', gap: 8 }}>
          <dl className="kv">
            <div><dt>الموديل</dt><dd><bdi dir="ltr" className="nw">{r.model}</bdi></dd></div>
            <div><dt>المفتاح</dt><dd>{r.hasKey ? <>محفوظ <bdi dir="ltr" className="nw">…{r.keyHint}</bdi></> : 'مو مكتوب'}</dd></div>
            <div><dt>ميزانية الشهر</dt><dd>{r.budgetK === 0 ? 'بلا حد' : `${r.budgetK} ألف توكن`} · انصرف {r.usedK} ألف</dd></div>
            {r.isLocal && <div><dt>النوع</dt><dd>محلّي</dd></div>}
          </dl>
          <div className="btn-row">
            <button type="button" className="btn" onClick={onEdit}>عدّل</button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => start(async () => setMsg(await test(r.id)))}>{busy ? 'لحظة…' : 'جرّب'}</button>
          </div>
          {msg.error && <p className="err" role="alert">{msg.error}</p>}
          {msg.message && <p className="note" role="status">{msg.message}</p>}
        </div>
      )}
    </div>
  );
}

function Form({ row, kinds, save, onDone }: { row: ProviderRow | null; kinds: { kind: string; label: string }[]; save: (prev: ProviderState, fd: FormData) => Promise<ProviderState>; onDone: () => void }) {
  const [state, act, pending] = useActionState<ProviderState, FormData>(async (p, fd) => { const r = await save(p, fd); if (r.ok) onDone(); return r; }, {});
  return (
    <form action={act} style={{ display: 'grid', gap: 14 }}>
      {row && <input type="hidden" name="id" value={row.id} />}
      <div className="field"><label htmlFor="pv-name">الاسم</label><input id="pv-name" name="name" className="input" defaultValue={row?.name ?? ''} autoComplete="off" required /></div>
      <div className="field"><label htmlFor="pv-kind">النوع</label>
        <select id="pv-kind" name="kind" className="select" defaultValue={row?.kind ?? kinds[0]?.kind}>{kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select>
      </div>
      <div className="field"><label htmlFor="pv-model">اسم الموديل</label><input id="pv-model" name="model" className="input" dir="ltr" defaultValue={row?.model ?? ''} autoComplete="off" required /></div>
      <div className="field"><label htmlFor="pv-url">العنوان (للأنواع اللي بتحتاجه)</label><input id="pv-url" name="url" className="input" dir="ltr" placeholder={row?.hasUrl ? 'محفوظ — اتركه فاضي لتبقيه' : 'https://…'} autoComplete="off" /></div>
      <div className="field"><label htmlFor="pv-key">المفتاح</label><input id="pv-key" name="key" type="password" className="input" dir="ltr" placeholder={row?.hasKey ? `محفوظ …${row.keyHint ?? ''} — اتركه فاضي لتبقيه` : ''} autoComplete="off" /></div>
      <div className="field"><label htmlFor="pv-budget">ميزانية الشهر (بآلاف التوكن؛ صفر = بلا حد)</label><input id="pv-budget" name="budget" className="input" inputMode="numeric" defaultValue={row?.budgetK ?? 0} /></div>
      <label className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44 }}><input type="checkbox" name="isLocal" defaultChecked={row?.isLocal ?? false} style={{ width: 22, height: 22 }} /><span className="grow">محلّي (على جهازك أو شبكتك)</span></label>
      <label className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44 }}><input type="checkbox" name="enabled" defaultChecked={row?.enabled ?? true} style={{ width: 22, height: 22 }} /><span className="grow">شغّال</span></label>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احفظ'}</button>
    </form>
  );
}
