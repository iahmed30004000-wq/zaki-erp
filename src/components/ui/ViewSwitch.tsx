'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { CoverFlow } from './CoverFlow';

export type View = 'wheel' | 'grid' | 'list';
export const VIEWS: { id: View; label: string }[] = [
  { id: 'wheel', label: 'عجلة' },
  { id: 'grid', label: 'شبكة' },
  { id: 'list', label: 'قائمة' },
];

export function isView(v: unknown): v is View {
  return v === 'wheel' || v === 'grid' || v === 'list';
}

/** The three views of a list, remembered per person per screen in `UserLayout` (surface `VIEW:<screen>`). */
export function ViewSwitch({ screen, initial, onChange }: { screen: string; initial: View; onChange?: (v: View) => void }) {
  const [view, setView] = useState<View>(initial);
  const pick = useCallback((v: View) => {
    setView(v);
    onChange?.(v);
    void fetch('/api/me/view', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ screen, view: v }) });
  }, [onChange, screen]);
  return (
    <div className="seg seg-view" role="group" aria-label="طريقة العرض">
      {VIEWS.map((v) => (
        <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => pick(v.id)}>{v.label}</button>
      ))}
    </div>
  );
}

/** A list shown in the person's chosen view: a wheel, a grid of cards, or plain rows. */
export function Viewable<T>({ screen, initial, items, id, card, row, title, label, tools }: {
  screen: string;
  initial: View;
  items: T[];
  id: (item: T) => string;
  card: (item: T) => ReactNode;
  row: (item: T) => ReactNode;
  title: (item: T) => string;
  label: string;
  /** The search and filters of the screen: they share one line with the view switch. Without them the line says how many there are. */
  tools?: ReactNode;
}) {
  const [view, setView] = useState<View>(initial);
  return (
    <div className="stack">
      <div className="tools">
        {tools ?? <span className="note">{label} · {items.length}</span>}
        <ViewSwitch screen={screen} initial={view} onChange={setView} />
      </div>
      {view === 'wheel' && <CoverFlow count={items.length} label={label} title={(i) => title(items[i])} card={(i) => card(items[i])} />}
      {view === 'grid' && <div className="grid">{items.map((it) => <div key={id(it)}>{card(it)}</div>)}</div>}
      {view === 'list' && <div className="card">{items.map((it) => <div key={id(it)} className="rowitem">{row(it)}</div>)}</div>}
    </div>
  );
}
