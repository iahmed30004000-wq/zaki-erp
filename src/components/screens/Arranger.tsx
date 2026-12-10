'use client';

import { useState, useTransition } from 'react';
import { BOTTOM_SLOTS, type Layout } from '@/core/layout/arrangement';
import { Icon } from '@/components/ui/Icon';

export interface ArrangeEntry {
  id: string;
  label: string;
}

/**
 * Arrange a list: move up/down, hide, pin to the top; and for the menu, choose the four screens of the phone's bottom bar.
 * Arranging is cosmetic — a hidden line is still guarded by its own door.
 */
export function Arranger({ entries, initial, save, reset, withSlots = false, resetLabel }: {
  entries: ArrangeEntry[];
  initial: Layout;
  save: (layout: Layout) => Promise<void>;
  reset?: () => Promise<void>;
  withSlots?: boolean;
  resetLabel?: string;
}) {
  const known = new Set(entries.map((e) => e.id));
  const rank = (id: string) => (initial.order.indexOf(id) === -1 ? 999 : initial.order.indexOf(id));
  const [order, setOrder] = useState<string[]>(() => [...entries].sort((a, b) => rank(a.id) - rank(b.id)).map((e) => e.id));
  const [hidden, setHidden] = useState<string[]>(initial.hidden.filter((id) => known.has(id)));
  const [pinned, setPinned] = useState<string[]>(initial.pinned.filter((id) => known.has(id)));
  const [slots, setSlots] = useState<string[]>((initial.slots ?? []).filter((id) => known.has(id)));
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const label = (id: string) => entries.find((e) => e.id === id)?.label ?? id;

  const move = (id: string, by: -1 | 1) => {
    const i = order.indexOf(id);
    const j = i + by;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    setSaved(false);
  };
  const toggle = (list: string[], set: (v: string[]) => void, id: string, cap?: number) => {
    set(list.includes(id) ? list.filter((x) => x !== id) : cap && list.length >= cap ? list : [...list, id]);
    setSaved(false);
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <ul className="arr">
        {order.map((id, i) => (
          <li key={id} data-hidden={hidden.includes(id)}>
            <span className="grow">{label(id)}</span>
            {withSlots && (
              <button type="button" aria-pressed={slots.includes(id)} aria-label={`شريط الموبايل: ${label(id)}`} onClick={() => toggle(slots, setSlots, id, BOTTOM_SLOTS)}>
                <Icon name="menu" />
              </button>
            )}
            <button type="button" aria-pressed={pinned.includes(id)} aria-label={`ثبّت ${label(id)} فوق`} onClick={() => toggle(pinned, setPinned, id)}><Icon name="arrow-up" /></button>
            <button type="button" aria-pressed={hidden.includes(id)} aria-label={hidden.includes(id) ? `رجّع ${label(id)}` : `خبّي ${label(id)}`} onClick={() => toggle(hidden, setHidden, id)}>
              <Icon name={hidden.includes(id) ? 'eye-off' : 'eye'} />
            </button>
            <button type="button" aria-label={`نزّل ${label(id)}`} disabled={i === order.length - 1} onClick={() => move(id, 1)}><Icon name="chevron-down" /></button>
            <button type="button" aria-label={`طلّع ${label(id)}`} disabled={i === 0} onClick={() => move(id, -1)}><Icon name="chevron-up" /></button>
          </li>
        ))}
      </ul>
      {withSlots && <p className="note">الأيقونة الأولى بكل سطر بتختار الشاشة لشريط الموبايل السفلي (لحد {BOTTOM_SLOTS}).</p>}
      <div className="btn-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() => start(async () => { await save({ order, hidden, pinned, ...(slots.length ? { slots } : {}) }); setSaved(true); })}
        >
          {pending ? 'لحظة…' : 'احفظ'}
        </button>
        {reset && (
          <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { await reset(); setSaved(false); location.reload(); })}>
            {resetLabel ?? 'ارجع لترتيب المالك'}
          </button>
        )}
      </div>
      {saved && <p className="note" role="status">انحفظ</p>}
    </div>
  );
}
