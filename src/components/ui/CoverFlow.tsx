'use client';

/**
 * The wheel («عجلة»). Ported from zaki-pages › admin/src/PagesView.tsx (Coverflow; commit 48d89a36…) with the tested spring and
 * snap maths of zaki-workspace › src/lib/knowledge/cover-flow-math.ts. The ring itself is `src/lib/ring-pose.ts`.
 *
 * Drag, flick, arrow keys, dots. Positions are painted straight to the DOM each frame; React hears only which card is centred.
 * Only the nearest nine cards exist in the page. Under `prefers-reduced-motion` the ring is a plain snapping horizontal row
 * with the same cards and the same meaning.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clampIndex, settled, snapTarget, springStep, type SpringState } from '@/lib/cover-flow-math';
import { RING, ringOffset, ringPose, windowIndices } from '@/lib/ring-pose';
import { Icon } from './Icon';

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia('(prefers-reduced-motion: reduce)');
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );
}

export interface CoverFlowProps {
  count: number;
  card: (i: number) => ReactNode;
  title: (i: number) => string;
  label: string;
  onSelect?: (i: number) => void;
  onOpen?: (i: number) => void;
}

export function CoverFlow({ count, card, title, label, onSelect, onOpen }: CoverFlowProps) {
  const reduced = usePrefersReducedMotion();
  if (reduced) {
    return (
      <div className="cf" role="region" aria-roledescription="carousel" aria-label={label}>
        <div className="cf-flat" role="list">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} role="listitem" aria-label={`${title(i)}، ${i + 1} من ${count}`} onClick={() => onOpen?.(i)}>{card(i)}</div>
          ))}
        </div>
      </div>
    );
  }
  // A new count (a search, a filter) is a new ring: it starts again from the first card.
  return <Ring key={count} count={count} card={card} title={title} label={label} onSelect={onSelect} onOpen={onOpen} />;
}

function Ring({ count, card, title, label, onSelect, onOpen }: CoverFlowProps) {
  const loop = count > 2;
  const frameRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const pos = useRef(0);
  const target = useRef(0);
  const spring = useRef<SpringState>({ p: 0, v: 0 });
  const width = useRef(0);
  const raf = useRef<number | null>(null);
  const last = useRef(0);
  const drag = useRef<{ id: number; x: number; pos: number; v: number; t: number; moved: number } | null>(null);
  const [sel, setSelState] = useState(0);

  const setSel = useCallback((i: number) => { setSelState(i); onSelect?.(i); }, [onSelect]);
  const indexAt = useCallback((x: number) => ((Math.round(x) % count) + count) % count, [count]);
  const clamp = useCallback((x: number) => (loop ? x : Math.max(0, Math.min(count - 1, x))), [count, loop]);

  const paint = useCallback(() => {
    const w = width.current;
    if (!w) return;
    cardRefs.current.forEach((el, i) => {
      const pose = ringPose(ringOffset(i, pos.current, count, loop), w, count, loop);
      el.style.transform = `translateX(calc(-50% + ${pose.x}px)) translateZ(${pose.z}px) rotateY(${pose.rotateY}deg)`;
      el.style.opacity = String(pose.opacity);
      el.style.zIndex = String(pose.zIndex);
      el.style.pointerEvents = pose.interactive ? '' : 'none';
      el.classList.toggle('on', pose.active);
    });
  }, [count, loop]);

  const stop = () => { if (raf.current !== null) cancelAnimationFrame(raf.current); raf.current = null; };

  const settle = useCallback((to: number) => {
    stop();
    target.current = to;
    setSel(indexAt(to));
    spring.current = { p: pos.current, v: spring.current.v };
    last.current = performance.now();
    const step = (now: number) => {
      spring.current = springStep(spring.current, to, (now - last.current) / 1000);
      last.current = now;
      pos.current = spring.current.p;
      paint();
      if (settled(spring.current, to)) { pos.current = to; spring.current = { p: to, v: 0 }; paint(); raf.current = null; return; }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [indexAt, paint, setSel]);

  const goTo = useCallback((i: number) => settle(clamp(loop ? i + Math.round((target.current - i) / count) * count : i)), [clamp, count, loop, settle]);
  const nudge = useCallback((by: number) => settle(clamp(Math.round(target.current) + by)), [clamp, settle]);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => {
      const c = cardRefs.current.values().next().value as HTMLDivElement | undefined;
      if (c) { width.current = c.offsetWidth; paint(); }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(frame);
    return () => ro.disconnect();
  }, [paint, sel]);

  useEffect(() => () => stop(), []);

  const drawn = windowIndices(sel, count, loop);

  return (
    <div className="cf" role="region" aria-roledescription="carousel" aria-label={label}>
      <div className="cf-stage">
        <div
          ref={frameRef}
          className="cf-frame"
          tabIndex={0}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button,a')) return;
            stop();
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
            target.current = pos.current;
            drag.current = { id: e.pointerId, x: e.clientX, pos: pos.current, v: 0, t: performance.now(), moved: 0 };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.id !== e.pointerId) return;
            const pitch = width.current * (1 + RING.GAP);
            if (!pitch) return;
            const now = performance.now();
            const prev = pos.current;
            d.moved = Math.max(d.moved, Math.abs(e.clientX - d.x));
            // The cards follow the finger; with the ring running right to left that means moving with it, not against it.
            pos.current = clamp(d.pos + (e.clientX - d.x) / pitch);
            d.v = (pos.current - prev) / Math.max(now - d.t, 1); // cards per ms
            d.t = now;
            const i = indexAt(pos.current);
            if (i !== sel) setSel(i);
            paint();
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            if (!d || d.id !== e.pointerId) return;
            drag.current = null;
            if (d.moved < 6) {
              // A tap, not a drag: the centre card opens, a side card comes to the centre.
              const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-i]');
              const i = el ? parseInt(el.dataset.i ?? '-1', 10) : -1;
              if (i === indexAt(target.current)) { onOpen?.(i); settle(target.current); return; }
              if (i >= 0) { goTo(i); return; }
            }
            spring.current = { p: pos.current, v: d.v * 1000 };
            settle(loop ? Math.round(pos.current + Math.max(-2, Math.min(2, d.v * 220))) : snapTarget(pos.current, d.v, count));
          }}
          onPointerCancel={() => { drag.current = null; settle(clamp(Math.round(pos.current))); }}
          onKeyDown={(e) => {
            // Reading runs right to left: the left arrow is «next».
            if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(-1); }
            else if (e.key === 'Home') { e.preventDefault(); settle(clampIndex(0, count)); }
            else if (e.key === 'Enter') onOpen?.(sel);
          }}
        >
          <div className="cf-track">
            {drawn.map((i) => (
              <div
                key={i}
                data-i={i}
                ref={(n) => { if (n) cardRefs.current.set(i, n); else cardRefs.current.delete(i); }}
                className="cf-card"
                role="group"
                aria-roledescription="slide"
                aria-label={`${title(i)}، ${i + 1} من ${count}`}
              >
                {card(i)}
              </div>
            ))}
          </div>
        </div>
        {count > 1 && (
          <>
            <button type="button" className="cf-nav prev" aria-label="السابق" onClick={() => nudge(-1)}><Icon name="chevron-right" /></button>
            <button type="button" className="cf-nav next" aria-label="التالي" onClick={() => nudge(1)}><Icon name="chevron-left" /></button>
          </>
        )}
      </div>
      {count > 1 && (count <= 24 ? (
        <div className="cf-dots">
          {Array.from({ length: count }, (_, i) => (
            <button key={i} type="button" aria-label={`روح لـ ${title(i)}`} aria-current={i === sel} onClick={() => goTo(i)} />
          ))}
        </div>
      ) : (
        <p className="cf-count">{sel + 1} من {count}</p>
      ))}
    </div>
  );
}
