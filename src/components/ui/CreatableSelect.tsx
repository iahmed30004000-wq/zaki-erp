'use client';

import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Sheet } from './Sheet';

export interface Option {
  id: string;
  label: string;
}

/**
 * Pick from a list, or type a name that does not exist and add it on the spot: «+ جديد: <الاسم>» opens a small sheet
 * (the caller's `createForm`, or just the name) and the new row comes back selected. Used by every form that names a
 * country, a unit, a supplier, a cost type… — no one leaves a form to fill a list.
 */
export function CreatableSelect({ label, options, value, onChange, onCreate, createForm, placeholder = 'اكتب أو اختار' }: {
  label: string;
  options: Option[];
  value: string | null;
  onChange: (id: string | null) => void;
  onCreate: (name: string, extra?: Record<string, string>) => Promise<Option>;
  createForm?: (ctx: { name: string; submit: (extra: Record<string, string>) => void; busy: boolean }) => ReactNode;
  placeholder?: string;
}) {
  const listId = useId();
  const current = options.find((o) => o.id === value) ?? null;
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // closing the sheet hands focus back to the box; that must not reopen the list over the row just chosen
  const quiet = useRef(false);
  const q = text.trim();
  const matches = useMemo(() => options.filter((o) => o.label.includes(q)), [options, q]);
  const exact = options.some((o) => o.label === q);

  async function create(name: string, extra?: Record<string, string>) {
    setBusy(true);
    try {
      const row = await onCreate(name, extra);
      onChange(row.id);
      quiet.current = true;
      setTimeout(() => { quiet.current = false; }, 100);
      setCreating(null);
      setText('');
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="field combo">
      <label htmlFor={listId}>{label}</label>
      <input
        id={listId}
        className="input"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${listId}-list`}
        autoComplete="off"
        placeholder={placeholder}
        value={open ? text : current?.label ?? text}
        onFocus={() => { if (quiet.current) return; setOpen(true); setText(''); }}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
      />
      {open && (
        <ul id={`${listId}-list`} role="listbox">
          {matches.map((o) => (
            <li key={o.id}>
              <button type="button" role="option" aria-selected={o.id === value} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(o.id); setOpen(false); }}>
                {o.label}
              </button>
            </li>
          ))}
          {q !== '' && !exact && (
            <li>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (createForm ? setCreating(q) : create(q))}>
                + جديد: {q}
              </button>
            </li>
          )}
          {matches.length === 0 && q === '' && <li className="note" style={{ padding: 12 }}>ما في شي بعد — اكتب اسم وبنضيفه</li>}
        </ul>
      )}
      {creating !== null && createForm && (
        <Sheet title={`جديد: ${creating}`} onClose={() => setCreating(null)}>
          {createForm({ name: creating, busy, submit: (extra) => create(creating, extra) })}
        </Sheet>
      )}
    </div>
  );
}
