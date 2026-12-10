'use client';

import { useTransition } from 'react';
import { THEME_CHOICES, themeByKey, AUTO_THEME } from '@/styles/themes';

/** The 14 themes and «تلقائي»: each a small swatch drawn in its own colours. A tap saves it and the page repaints. */
export function ThemePicker({ current, onPick, clearLabel, onClear }: {
  current: string | null;
  onPick: (key: string) => Promise<void>;
  clearLabel?: string;
  onClear?: () => Promise<void>;
}) {
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="grid" role="radiogroup" aria-label="الثيم">
        {THEME_CHOICES.map((t) => {
          const v = t.key === AUTO_THEME ? null : themeByKey(t.key).vars;
          return (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={current === t.key}
              className="card"
              disabled={pending}
              onClick={() => start(async () => { await onPick(t.key); })}
              style={{ outline: current === t.key ? '2px solid var(--sys-primary)' : undefined }}
            >
              <span aria-hidden="true" style={{ display: 'flex', height: 44, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--sys-border)' }}>
                {v ? (
                  <>
                    <i style={{ flex: 2, background: v.background }} />
                    <i style={{ flex: 1, background: v.card }} />
                    <i style={{ flex: 1, background: v.primary }} />
                    <i style={{ flex: 1, background: v.success }} />
                  </>
                ) : (
                  <>
                    <i style={{ flex: 1, background: themeByKey('ops').vars.background }} />
                    <i style={{ flex: 1, background: themeByKey('day').vars.background }} />
                  </>
                )}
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
