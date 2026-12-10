'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

/** A bottom sheet on a phone, a centred panel on a desktop. Esc and the scrim close it; focus moves in and returns. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [onClose]);
  // Drawn at the end of the page, not inside the form that opened it: a sheet holds forms of its own, and forms do not nest.
  return createPortal(
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}>
          <h2 className="grow" style={{ fontSize: 18, color: 'var(--sys-heading)' }}>{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="سكّر" onClick={onClose}><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
