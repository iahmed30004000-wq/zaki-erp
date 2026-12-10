'use client';

import { useEffect, useState } from 'react';
import { CreatableSelect } from '@/components/ui/CreatableSelect';
import { type FieldDef, type ListKey, LISTS, type Opt } from '@/core/registry/lists';

async function load(list: ListKey): Promise<Opt[]> {
  const res = await fetch(`/api/general/${list}`, { cache: 'no-store' });
  if (!res.ok) return [];
  return ((await res.json()) as { rows: Opt[] }).rows;
}

async function create(list: ListKey, name: string, extra?: Record<string, string>): Promise<Opt> {
  const res = await fetch(`/api/general/${list}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, ...extra }) });
  const body = (await res.json().catch(() => ({}))) as Partial<Opt> & { error?: string };
  if (!res.ok || !body.id) throw new Error(body.error ?? 'ما انضاف');
  return { id: body.id, label: body.label ?? name };
}

/**
 * Any form that names a country, a warehouse, a unit, a supplier, a category or a cost type picks it here — and adds a new one on the spot
 * («+ جديد: <الاسم>»): a small sheet asks only for what the list needs besides the name, and the new row comes back selected.
 * With `name`, the chosen id is also written as a hidden form field.
 */
export function ListPicker({ list, label, value, onChange, name, required, placeholder }: {
  list: ListKey;
  label: string;
  value: string | null;
  onChange: (id: string | null) => void;
  name?: string;
  required?: boolean;
  placeholder?: string;
}) {
  const [options, setOptions] = useState<Opt[]>([]);
  useEffect(() => {
    let live = true;
    void load(list).then((o) => live && setOptions(o));
    return () => {
      live = false;
    };
  }, [list]);

  const def = LISTS[list];
  const extras = def.fields.filter((f) => f.id !== 'name' && f.required);

  return (
    <>
      <CreatableSelect
        label={label}
        options={options}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        onCreate={async (n, extra) => {
          const row = await create(list, n, extra);
          setOptions((o) => [...o, row]);
          return row;
        }}
        createForm={extras.length === 0 ? undefined : ({ submit, busy }) => <ExtraFields fields={extras} submit={submit} busy={busy} />}
      />
      {name && <input type="hidden" name={name} value={value ?? ''} required={required} />}
    </>
  );
}

/** The few other things a new row of this list must have, asked in the small sheet (at most three). */
function ExtraFields({ fields, submit, busy }: { fields: FieldDef[]; submit: (extra: Record<string, string>) => void; busy: boolean }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.id, f.kind === 'select' ? f.options?.[0]?.id ?? '' : ''])));
  const [refs, setRefs] = useState<Record<string, Opt[]>>({});
  useEffect(() => {
    for (const f of fields) if (f.kind === 'ref' && f.ref) void load(f.ref).then((o) => setRefs((r) => ({ ...r, [f.id]: o })));
  }, [fields]);
  return (
    <form
      style={{ display: 'grid', gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        submit(values);
      }}
    >
      {fields.slice(0, 3).map((f) => (
        <div className="field" key={f.id}>
          <label htmlFor={`x-${f.id}`}>{f.label}</label>
          {f.kind === 'select' || f.kind === 'ref' ? (
            <select id={`x-${f.id}`} className="select" required value={values[f.id]} onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}>
              {f.kind === 'ref' && <option value="" disabled>اختار</option>}
              {(f.kind === 'select' ? f.options ?? [] : refs[f.id] ?? []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          ) : (
            <input id={`x-${f.id}`} className="input" required dir={f.ltr ? 'ltr' : undefined} value={values[f.id]} onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))} />
          )}
        </div>
      ))}
      <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'أضف'}</button>
    </form>
  );
}
