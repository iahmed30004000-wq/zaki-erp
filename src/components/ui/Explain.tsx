'use client';

import { useState, type ReactNode } from 'react';
import { Sheet } from './Sheet';

/**
 * «كيف انحسب؟» — every computed figure on the ERP explains itself one tap away (04-ui.md §7).
 * `steps` are plain sentences, in the words the team says; nothing here computes anything.
 */
export function Explain({ title = 'كيف انحسب؟', steps, children }: { title?: string; steps: string[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="explain-btn" onClick={() => setOpen(true)} aria-haspopup="dialog">
        كيف انحسب؟
      </button>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <div className="explain-body">
            <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            {children}
          </div>
        </Sheet>
      )}
    </>
  );
}
