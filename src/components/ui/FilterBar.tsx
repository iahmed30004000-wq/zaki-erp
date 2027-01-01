'use client';

import { useState, type ReactNode } from 'react';
import { LIMITS } from './limits';
import { Sheet } from './Sheet';

export interface FilterChip {
  id: string;
  /** A word, or a node when part of it must stay left-to-right (a currency code). */
  label: ReactNode;
  active: boolean;
}

/**
 * The level chip and at most two chips of the screen are drawn; every other filter sits under «فلاتر (n)» (04-ui.md §2).
 * The first chip is the level («الكل / متاح / …»): it is always drawn, the rest follow up to the limit.
 */
export function FilterBar({ level, levelValue, chips, onLevel, onToggle }: {
  level: { id: string; label: string }[];
  levelValue?: string;
  chips: FilterChip[];
  onLevel?: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const shown = chips.slice(0, LIMITS.filterChips);
  const rest = chips.slice(LIMITS.filterChips);
  const activeRest = rest.filter((c) => c.active).length;
  return (
    <div className="filterbar">
      <div className="chips" role="group" aria-label="مستوى العرض">
        {level.map((l) => (
          <button key={l.id} type="button" className="chipbtn" aria-pressed={levelValue === undefined ? undefined : l.id === levelValue} onClick={() => onLevel?.(l.id)}>{l.label}</button>
        ))}
        {shown.map((c) => (
          <button key={c.id} type="button" className="chipbtn" aria-pressed={c.active} onClick={() => onToggle(c.id)}>{c.label}</button>
        ))}
        {rest.length > 0 && (
          <button type="button" className="chipbtn" onClick={() => setOpen(true)}>فلاتر{activeRest ? ` (${activeRest})` : ''}</button>
        )}
      </div>
      {open && (
        <Sheet title="فلاتر" onClose={() => setOpen(false)}>
          <div className="chips">
            {rest.map((c) => (
              <button key={c.id} type="button" className="chipbtn" aria-pressed={c.active} onClick={() => onToggle(c.id)}>{c.label}</button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
