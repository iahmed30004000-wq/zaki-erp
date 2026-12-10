'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { EmptyState } from '@/components/ui/DataTable';
import { type View, Viewable } from '@/components/ui/ViewSwitch';
import type { ListState } from '@/app/(app)/general/[list]/actions';
import type { FieldDef, ListDef, Opt } from '@/core/registry/lists';
import type { RowView } from '@/core/registry/service';
import { ListPicker } from './ListPicker';

type Create = (prev: ListState, fd: FormData) => Promise<ListState>;
type Update = (id: string, prev: ListState, fd: FormData) => Promise<ListState>;
type Toggle = (id: string, active: boolean, prev: ListState, fd: FormData) => Promise<ListState>;

interface Shared {
  def: ListDef;
  users: Opt[];
  defaults: Record<string, string>;
}

/** The three views of one list; each row opens its sheet (a phone: a full sheet). Stopped rows stay, marked «موقوف». */
export function ListScreen({ def, rows, canEdit, initialView, users, defaults, create, update, toggle }: Shared & {
  rows: RowView[];
  canEdit: boolean;
  initialView: View;
  create: Create;
  update: Update;
  toggle: Toggle;
}) {
  const shared = { def, users, defaults };
  const card = (r: RowView) => (
    <div className="card" style={{ display: 'grid', gap: 8 }}>
      <h2>{r.title}</h2>
      {r.subtitle && <p className="note">{r.subtitle}</p>}
      <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}>
        <span className="grow">{r.active ? <span className="chip">{r.figure}</span> : <span className="chip chip-bad">موقوف</span>}</span>
        {canEdit && <EditRow {...shared} row={r} update={update} toggle={toggle} />}
      </div>
    </div>
  );
  const row = (r: RowView) => (
    <>
      <span className="grow">
        <b>{r.title}</b>
        {r.subtitle && <><br /><small className="note">{r.subtitle}</small></>}
      </span>
      {r.active ? <span className="chip">{r.figure}</span> : <span className="chip chip-bad">موقوف</span>}
      {canEdit && <EditRow {...shared} row={r} update={update} toggle={toggle} />}
    </>
  );
  return (
    <>
      {canEdit && <div className="btn-row"><NewRow {...shared} create={create} /></div>}
      {rows.length === 0 ? (
        <EmptyState title={def.emptyTitle} sentence={def.emptySentence} />
      ) : (
        <Viewable screen={`general/${def.key}`} initial={initialView} items={rows} id={(r) => r.id} card={card} row={row} title={(r) => r.title} label={def.label} />
      )}
    </>
  );
}

function NewRow({ def, users, defaults, create }: Shared & { create: Create }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>{def.newLabel}</button>
      {open && (
        <Sheet title={def.newLabel} onClose={() => setOpen(false)}>
          <RowForm def={def} users={users} values={defaults} action={create} submitLabel="أضف" done={() => setOpen(false)} />
        </Sheet>
      )}
    </>
  );
}

function EditRow({ def, users, defaults, row, update, toggle }: Shared & { row: RowView; update: Update; toggle: Toggle }) {
  const [open, setOpen] = useState(false);
  const [tState, tAction, tPending] = useActionState<ListState, FormData>(toggle.bind(null, row.id, !row.active), {});
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>عدّل</button>
      {open && (
        <Sheet title={row.title} onClose={() => setOpen(false)}>
          <RowForm def={def} users={users} values={{ ...defaults, ...row.values }} action={update.bind(null, row.id)} submitLabel="احفظ التعديل" done={() => setOpen(false)} />
          <form action={tAction} style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--sys-border)', paddingTop: 14 }}>
            <p className="note">{row.active ? 'التوقيف بيخبّيه من الاختيارات وبيضل بالسجل. ما في حذف.' : 'هذا موقوف. رجّعه إذا بدك ترجع تستعمله.'}</p>
            {tState.error && <p className="err" role="alert">{tState.error}</p>}
            <button className="btn" type="submit" disabled={tPending}>{row.active ? 'وقّفه' : 'رجّعه'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}

function RowForm({ def, users, values, action, submitLabel, done }: {
  def: ListDef;
  users: Opt[];
  values: Record<string, string>;
  action: Create;
  submitLabel: string;
  done: () => void;
}) {
  const [state, run, pending] = useActionState<ListState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) done();
    return r;
  }, {});
  const [refs, setRefs] = useState<Record<string, string | null>>(() => Object.fromEntries(def.fields.filter((f) => f.kind === 'ref').map((f) => [f.id, values[f.id] || null])));
  return (
    <form action={run} style={{ display: 'grid', gap: 14 }}>
      {def.fields.map((f) => (
        <Input key={f.id} f={f} def={def} value={values[f.id] ?? ''} users={users} ref_={refs[f.id] ?? null} setRef={(id) => setRefs((r) => ({ ...r, [f.id]: id }))} />
      ))}
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : submitLabel}</button>
    </form>
  );
}

function Input({ f, def, value, users, ref_, setRef }: { f: FieldDef; def: ListDef; value: string; users: Opt[]; ref_: string | null; setRef: (id: string | null) => void }) {
  const id = `f-${def.key}-${f.id}`;
  if (f.kind === 'ref' && f.ref) return <ListPicker list={f.ref} label={f.label} value={ref_} onChange={setRef} name={f.id} required={f.required} />;
  return (
    <div className="field">
      <label htmlFor={id}>{f.label}</label>
      {f.kind === 'select' ? (
        <select id={id} name={f.id} className="select" required={f.required} defaultValue={value || f.options?.[0]?.id}>
          {f.options?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      ) : f.kind === 'user' ? (
        <select id={id} name={f.id} className="select" defaultValue={value}>
          <option value="">بدون</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select>
      ) : (
        <input id={id} name={f.id} className="input" required={f.required} defaultValue={value} dir={f.ltr ? 'ltr' : undefined} inputMode={f.kind === 'int' ? 'numeric' : f.kind === 'decimal' ? 'decimal' : undefined} autoComplete="off" />
      )}
      {f.hint && <small className="note">{f.hint}</small>}
    </div>
  );
}
