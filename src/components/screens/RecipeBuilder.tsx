'use client';

/**
 * The recipe builder (owner, 10/12): drag a component onto the product, type its quantity per piece, reorder by dragging a line,
 * remove by dragging it out (to the list, or onto «شيلها»). Real drag and drop by pointer and by touch (a short press starts the drag;
 * a swipe still scrolls). The keyboard path: focus a line, Space lifts it, ↑ ↓ move it, ↓ past the last line arms «شيلها», Space drops;
 * on a component Space puts it on the product. There are no arrow buttons.
 * The recipe is optional; saving writes a new version.
 */
import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type BuilderLine, type Origin, type Zone, dropResult, insertIndex, insertLine, moveLine, removeAt } from './recipe-dnd';

export interface BuilderComponent {
  id: string;
  name: string;
  unitName: string;
  packs: string[];
  /** «بيستعمل لـ» this product. */
  referenced: boolean;
}

export interface BuilderState { ok?: boolean; error?: string; version?: number }

interface Props {
  components: BuilderComponent[];
  initial: BuilderLine[];
  version: number | null;
  save: (lines: BuilderLine[]) => Promise<BuilderState>;
  addUse: (materialId: string) => Promise<void>;
  removeUse: (materialId: string) => Promise<void>;
}

const LONG_PRESS_MS = 250;
const MOVE_SLOP = 8;

interface DragView { origin: Origin; x: number; y: number; over: Zone | null; at: number }

export function RecipeBuilder({ components, initial, version, save, addUse, removeUse }: Props) {
  const [lines, setLines] = useState<BuilderLine[]>(initial);
  const [showAll, setShowAll] = useState(false);
  const [drag, setDrag] = useState<DragView | null>(null);
  const [lifted, setLifted] = useState<{ id: string; armedRemove: boolean; before: BuilderLine[] } | null>(null);
  const [said, setSaid] = useState('');
  const [linkedNow, setLinkedNow] = useState<string[]>([]);
  const linesRef = useRef(lines);
  useEffect(() => { linesRef.current = lines; }, [lines]);
  const productRef = useRef<HTMLDivElement>(null);
  const focusId = useRef<string | null>(null);
  const byId = useMemo(() => new Map(components.map((c) => [c.id, c])), [components]);

  const [state, action, pending] = useActionState<BuilderState, FormData>(async () => save(linesRef.current), {});

  useEffect(() => {
    if (!focusId.current) return;
    const row = [...(productRef.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])].find((n) => n.dataset.line === focusId.current);
    row?.querySelector<HTMLInputElement>('input')?.focus();
    focusId.current = null;
  });

  const nameOf = (id: string) => byId.get(id)?.name ?? '—';

  const applyDrop = useCallback((origin: Origin, zone: Zone | null, at: number) => {
    const r = dropResult(origin, zone, at, linesRef.current);
    if (r.type === 'add') {
      setLines((ls) => insertLine(ls, { materialItemId: r.id, qty: '', unitLabel: '' }, r.at));
      focusId.current = r.id;
      setSaid(`انضاف ${nameOf(r.id)}`);
      const c = byId.get(r.id);
      if (c && !c.referenced && !linkedNow.includes(r.id)) {
        setLinkedNow((x) => [...x, r.id]);
        void addUse(r.id);
      }
    } else if (r.type === 'move') {
      setLines((ls) => moveLine(ls, ls.findIndex((l) => l.materialItemId === r.id), r.to));
      setSaid(`اتحرك ${nameOf(r.id)}`);
    } else if (r.type === 'remove') {
      setLines((ls) => removeAt(ls, ls.findIndex((l) => l.materialItemId === r.id)));
      setSaid(`انشال ${nameOf(r.id)}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addUse, byId, linkedNow]);

  /** Where is the pointer: which zone, and which slot among the product's lines. */
  const hit = (x: number, y: number): { zone: Zone | null; at: number } => {
    const el = document.elementFromPoint?.(x, y) as HTMLElement | null | undefined;
    const zone = (el?.closest?.('[data-zone]') as HTMLElement | null)?.dataset.zone as Zone | undefined;
    if (!zone) return { zone: null, at: 0 };
    const rects = [...(productRef.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])].map((n) => n.getBoundingClientRect());
    return { zone, at: insertIndex(rects, y) };
  };

  function startPointer(e: React.PointerEvent, origin: Origin) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('input, select, button, a')) return;
    const touch = e.pointerType !== 'mouse';
    const sx = e.clientX;
    const sy = e.clientY;
    let active = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stopScroll = (ev: TouchEvent) => { if (active) ev.preventDefault(); };
    const begin = (x: number, y: number) => {
      active = true;
      setDrag({ origin, x, y, over: null, at: 0 });
    };
    const finish = () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('touchmove', stopScroll);
    };
    const move = (ev: PointerEvent) => {
      const far = Math.hypot(ev.clientX - sx, ev.clientY - sy);
      if (!active) {
        if (touch) { if (far > MOVE_SLOP) finish(); } // a swipe before the press is long enough: the page scrolls
        else if (far > 4) begin(ev.clientX, ev.clientY);
        return;
      }
      const h = hit(ev.clientX, ev.clientY);
      setDrag({ origin, x: ev.clientX, y: ev.clientY, over: h.zone, at: h.at });
    };
    const up = (ev: PointerEvent) => {
      const was = active;
      finish();
      if (!was) return;
      const h = hit(ev.clientX, ev.clientY);
      setDrag(null);
      applyDrop(origin, h.zone, h.at);
    };
    const cancel = () => { finish(); setDrag(null); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('touchmove', stopScroll, { passive: false });
    if (touch) timer = setTimeout(() => begin(sx, sy), LONG_PRESS_MS);
  }

  function lineKey(e: React.KeyboardEvent, id: string) {
    if ((e.target as HTMLElement).closest('input, select')) return;
    const idx = lines.findIndex((l) => l.materialItemId === id);
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!lifted) { setLifted({ id, armedRemove: false, before: lines }); setSaid(`رفعت ${nameOf(id)}، حرّكها بالأسهم وانزلها بالمسطرة`); return; }
      if (lifted.id !== id) return;
      if (lifted.armedRemove) { setLines((ls) => removeAt(ls, idx)); setSaid(`انشال ${nameOf(id)}`); }
      else setSaid(`نزلت ${nameOf(id)} بالمكان ${idx + 1}`);
      setLifted(null);
    } else if (lifted?.id === id && e.key === 'ArrowUp') {
      e.preventDefault();
      if (lifted.armedRemove) setLifted({ ...lifted, armedRemove: false });
      else if (idx > 0) { setLines((ls) => moveLine(ls, idx, idx - 1)); focusId.current = null; }
    } else if (lifted?.id === id && e.key === 'ArrowDown') {
      e.preventDefault();
      if (idx < lines.length - 1) setLines((ls) => moveLine(ls, idx, idx + 2));
      else if (!lifted.armedRemove) { setLifted({ ...lifted, armedRemove: true }); setSaid('جاهز للشيل، انزلها بالمسطرة'); }
    } else if (lifted?.id === id && e.key === 'Escape') {
      e.preventDefault();
      setLines(lifted.before);
      setLifted(null);
      setSaid('رجعت مكانها');
    }
  }

  function componentKey(e: React.KeyboardEvent, id: string) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    applyDrop({ kind: 'component', id }, 'product', linesRef.current.length);
  }

  const setLine = (id: string, patch: Partial<BuilderLine>) => setLines((ls) => ls.map((l) => (l.materialItemId === id ? { ...l, ...patch } : l)));

  const ordered = [...components].sort((a, b) => Number(b.referenced) - Number(a.referenced));
  const shown = ordered.filter((c) => c.referenced || showAll);
  const onProduct = new Set(lines.map((l) => l.materialItemId));
  const hiddenCount = ordered.filter((c) => !c.referenced).length;

  return (
    <form action={action} className="rb" style={{ display: 'grid', gap: 14 }}>
      <div className="rb-zone rb-product" data-zone="product" data-over={drag?.over === 'product' || undefined} ref={productRef}>
        <h3 className="rb-title">المنتج</h3>
        {lines.length === 0 && <p className="note">اسحب المكوّنات من تحت لهون، أو انقر مطوّلاً وسحب. الوصفة اختيارية.</p>}
        <div role="list" aria-label="سطور الوصفة" style={{ display: 'grid', gap: 8 }}>
          {lines.map((l) => {
            const c = byId.get(l.materialItemId);
            const isLifted = lifted?.id === l.materialItemId;
            return (
              <div
                key={l.materialItemId}
                role="listitem"
                tabIndex={0}
                data-line={l.materialItemId}
                data-lifted={isLifted || undefined}
                data-armed={(isLifted && lifted?.armedRemove) || undefined}
                aria-label={`${nameOf(l.materialItemId)}، سطر ${lines.indexOf(l) + 1} من ${lines.length}`}
                aria-roledescription="سطر قابل للسحب"
                className="rb-line"
                onPointerDown={(e) => startPointer(e, { kind: 'line', id: l.materialItemId })}
                onKeyDown={(e) => lineKey(e, l.materialItemId)}
              >
                <b className="rb-name">{nameOf(l.materialItemId)}</b>
                <input
                  className="input rb-qty"
                  inputMode="decimal"
                  dir="ltr"
                  autoComplete="off"
                  aria-label={`كم ${nameOf(l.materialItemId)} لكل قطعة`}
                  placeholder="1/50"
                  value={l.qty}
                  onChange={(e) => setLine(l.materialItemId, { qty: e.target.value })}
                />
                {c && c.packs.length > 0 ? (
                  <select className="select rb-unit" aria-label={`وحدة ${c.name}`} value={l.unitLabel} onChange={(e) => setLine(l.materialItemId, { unitLabel: e.target.value })}>
                    <option value="">{c.unitName}</option>
                    {c.packs.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                ) : (
                  <span className="note rb-unit">{c?.unitName}</span>
                )}
              </div>
            );
          })}
        </div>
        {linkedNow.map((id) => (
          <p key={id} className="note" role="status">
            {nameOf(id)}: انربط بالمنتج.{' '}
            <button type="button" className="btn btn-ghost" onClick={() => { setLinkedNow((x) => x.filter((i) => i !== id)); void removeUse(id); }}>تراجع</button>
          </p>
        ))}
      </div>

      {drag?.origin.kind === 'line' && (
        <div className="rb-zone rb-remove" data-zone="remove" data-over={drag.over === 'remove' || undefined}>شيلها</div>
      )}

      <div className="rb-zone rb-list" data-zone="list" data-over={drag?.over === 'list' || undefined}>
        <h3 className="rb-title">المكوّنات</h3>
        {shown.length === 0 && <p className="note">ما في مكوّنات مربوطة بهالمنتج. افتح «كل المكوّنات».</p>}
        <div role="list" aria-label="المكوّنات" style={{ display: 'grid', gap: 8 }}>
          {shown.map((c) => (
            <div
              key={c.id}
              role="listitem"
              tabIndex={0}
              data-component={c.id}
              aria-label={`${c.name}${onProduct.has(c.id) ? '، موجود بالوصفة' : ''}`}
              className="rb-comp"
              data-used={onProduct.has(c.id) || undefined}
              onPointerDown={(e) => startPointer(e, { kind: 'component', id: c.id })}
              onKeyDown={(e) => componentKey(e, c.id)}
            >
              <b className="grow">{c.name}</b>
              <span className="note">{c.unitName}</span>
              {!c.referenced && <span className="chip">مو مربوط</span>}
            </div>
          ))}
        </div>
        {hiddenCount > 0 && (
          <button type="button" className="btn" aria-pressed={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'بس المربوطة بالمنتج' : `كل المكوّنات (${hiddenCount})`}
          </button>
        )}
      </div>

      {drag && (
        <div className="rb-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">{nameOf(drag.origin.id)}</div>
      )}
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      {state.ok && <p className="note" role="status">انحفظت الوصفة (النسخة {state.version}).</p>}
      <div className="btn-row">
        <button className="btn btn-primary" type="submit" disabled={pending || lines.length === 0}>{pending ? 'لحظة…' : version ? 'احفظ نسخة جديدة' : 'احفظ الوصفة'}</button>
        {version && <span className="note">النسخة الحالية {version}</span>}
      </div>
    </form>
  );
}
