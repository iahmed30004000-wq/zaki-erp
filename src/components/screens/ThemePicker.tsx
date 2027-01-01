'use client';

import { useTransition } from 'react';
import { THEME_CHOICES } from '@/styles/themes';

/** The light themes (day only, 1/1/2027): each a small swatch drawn in its own colours. A tap saves it and the page repaints. */
export function ThemePicker({ current, onPick, clearLabel, onClear }: {
  current: string | null;
  onPick: (key: string) => Promise<void>;
  clearLabel?: string;
  onClear?: () => Promise<void>;
}) {
  const [pending, start] = useTransition();
  return (
    <div className="stack">
      <div className="grid" role="radiogroup" aria-label="الثيم">
        {THEME_CHOICES.map((t) => {
          const v = t.vars;
          return (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={current === t.key}
              className="card"
              disabled={pending}
              onClick={() => start(async () => { await onPick(t.key); })}
            >
              <span aria-hidden="true" className="swatch">
                <i style={{ flex: 2, background: v.background }} />
                <i style={{ flex: 1, background: v.card }} />
                <i style={{ flex: 1, background: v.primary }} />
                <i style={{ flex: 1, background: v.success }} />
              </span>
              <b>{t.ar}</b>
              <small className="muted">{t.note}</small>
            </button>
          );
        })}
      </div>
      {onClear && <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { await onClear(); })}>{clearLabel ?? 'بلا ثيم'}</button>}
    </div>
  );
}
