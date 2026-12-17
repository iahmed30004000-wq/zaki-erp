'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ProductTile } from '@/components/ui/ProductTile';
import type { CounterSheet } from '@/core/counts/view';
import type { CountState } from '@/app/(app)/stock/counts/actions';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

/**
 * «ورقة جرد» for the one who counts: one item at a time, a number pad, nothing else. She sees names and the figure she types — never what the books expect.
 * «التالي» saves the figure; at the end the list of what she typed, and «قدّم الجرد» is the one filled button.
 */
export function CountPad({ sheet, items, save, add, remove, submit }: {
  sheet: CounterSheet;
  items: { id: string; label: string }[];
  save: (sheetId: string, entries: { lineId: string; counted: string }[]) => Promise<CountState>;
  add: (sheetId: string, itemId: string) => Promise<CountState>;
  /** «شيل»: an item found by mistake comes off (only a line added by hand). */
  remove: (sheetId: string, lineId: string) => Promise<CountState>;
  submit: (sheetId: string) => Promise<CountState>;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(sheet.lines.map((l) => [l.id, l.counted === null ? '' : l.counted.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')])));
  const firstOpen = sheet.lines.findIndex((l) => l.counted === null);
  const [at, setAt] = useState(sheet.lines.length === 0 ? -1 : firstOpen === -1 ? sheet.lines.length : firstOpen);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const total = sheet.lines.length;
  const line = sheet.lines[at];
  // an item just added (the sheet grew): go straight to it
  const [seen, setSeen] = useState(total);
  if (total !== seen) {
    setSeen(total);
    const next = total > seen ? sheet.lines.findIndex((l) => (values[l.id] ?? '') === '') : -1;
    if (next !== -1) setAt(next);
  }
  const left = useMemo(() => sheet.lines.filter((l) => (values[l.id] ?? '') === '').length, [sheet.lines, values]);

  const press = (k: string) => {
    if (!line) return;
    setValues((v) => {
      const cur = v[line.id] ?? '';
      if (k === '⌫') return { ...v, [line.id]: cur.slice(0, -1) };
      if (k === '.' && (cur.includes('.') || cur === '')) return { ...v, [line.id]: cur === '' ? '0.' : cur };
      if (cur.includes('.') && cur.split('.')[1]!.length >= 3) return v;
      if (cur === '0' && k !== '.') return { ...v, [line.id]: k };
      return { ...v, [line.id]: cur + k };
    });
    setDirty((d) => new Set(d).add(line.id));
  };
  const flush = async (): Promise<boolean> => {
    if (dirty.size === 0) return true;
    const r = await save(sheet.id, [...dirty].map((id) => ({ lineId: id, counted: values[id] ?? '' })));
    if (r.error) {
      setError(r.error);
      return false;
    }
    setDirty(new Set());
    setError('');
    return true;
  };
  const go = (to: number) => start(async () => {
    if (await flush()) setAt(Math.max(0, Math.min(total, to)));
  });
  const send = () => start(async () => {
    if (!(await flush())) return;
    const r = await submit(sheet.id);
    if (r.error) setError(r.error);
    else router.refresh();
  });
  const drop = (lineId: string) => start(async () => {
    const r = await remove(sheet.id, lineId);
    if (r.error) setError(r.error);
    else router.refresh();
  });
  const found = (itemId: string) => start(async () => {
    if (!(await flush())) return;
    const r = await add(sheet.id, itemId);
    if (r.error) setError(r.error);
    else router.refresh();
  });

  if (total === 0 || at === total || at === -1) {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        {total === 0 && <div className="empty"><h2>الورقة فاضية</h2><p>ضيف الأصناف اللي بتعدّها.</p></div>}
        {total > 0 && (
          <section className="card" aria-label="اللي كتبته" style={{ display: 'grid', gap: 4 }}>
            <h2 style={{ fontSize: 17 }}>راجع اللي كتبته</h2>
            {sheet.lines.map((l, i) => (
              <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" className="rowitem grow" style={{ textAlign: 'start', background: 'none', border: 0, minHeight: 48 }} onClick={() => setAt(i)}>
                  <span className="grow"><b>{l.name}</b>{l.variantLabel ? <small className="note"> · {l.variantLabel}</small> : null}</span>
                  <b><bdi dir="ltr" className="nw">{(values[l.id] ?? '') === '' ? '—' : values[l.id]}</bdi></b>
                </button>
                {l.removable && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => drop(l.id)}>شيل</button>}
              </div>
            ))}
          </section>
        )}
        <AddItem items={items} onPick={found} busy={busy} />
        {error && <p className="err" role="alert">{error}</p>}
        <button type="button" className="btn btn-primary" disabled={busy || left > 0 || total === 0} onClick={send}>{busy ? 'لحظة…' : left > 0 ? `لسا ${left} بدون عدد` : 'قدّم الجرد'}</button>
      </div>
    );
  }

  const cur = values[line!.id] ?? '';
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="steps" aria-label={`البند ${at + 1} من ${total}`}>
        <small className="note">{at + 1} من {total}</small>
      </div>
      <section className="card hero" aria-label="البند" style={{ display: 'grid', gap: 10, justifyItems: 'center', textAlign: 'center' }}>
        <ProductTile name={line!.name} size="lg" />
        <h2 style={{ fontSize: 20 }}>{line!.name}</h2>
        {line!.variantLabel && <span className="chip chip-big">{line!.variantLabel}</span>}
        <small className="note">كم {line!.unitName || 'قطعة'} عندك؟</small>
        <output className="hero-fig" dir="ltr" aria-live="polite" aria-label="العدد" style={{ minHeight: 56 }}>{cur === '' ? '—' : cur}</output>
      </section>
      <div className="pad" role="group" aria-label="لوحة الأرقام">
        {KEYS.map((k) => <button key={k} type="button" className="pad-key" aria-label={k === '⌫' ? 'امسح' : k === '.' ? 'فاصلة' : k} onClick={() => press(k)}>{k}</button>)}
      </div>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="btn-row">
        <button type="button" className="btn" disabled={busy || at === 0} onClick={() => go(at - 1)}>السابق</button>
        <button type="button" className="btn" disabled={busy || cur === ''} onClick={() => go(at + 1)}>{at === total - 1 ? 'راجع' : 'التالي'}</button>
      </div>
    </div>
  );
}

function AddItem({ items, onPick, busy }: { items: { id: string; label: string }[]; onPick: (id: string) => void; busy: boolean }) {
  return (
    <details>
      <summary>صنف لقيته وما كان بالورقة</summary>
      <div className="field" style={{ paddingTop: 10 }}>
        <label htmlFor="cp-add">اختار الصنف</label>
        <select id="cp-add" className="select" defaultValue="" disabled={busy} onChange={(e) => e.target.value && onPick(e.target.value)}>
          <option value="">اختار</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
      </div>
    </details>
  );
}
