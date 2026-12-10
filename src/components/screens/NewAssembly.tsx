'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { ProductTile } from '@/components/ui/ProductTile';
import { Viewable, type View } from '@/components/ui/ViewSwitch';
import { formatDecimalString } from '@/core/money/format';
import type { ComponentLine, ComponentsAnswer, PullPreview } from '@/core/assembly/suggest';
import type { AssemblyState } from '@/app/(app)/stock/assembly/actions';

export interface ProductChoice { id: string; name: string; sku: string }
export interface WarehouseChoice { id: string; label: string }
const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr">{s}</bdi>;

/** The product choice: the same three views and cards as the stock screen, one choice; the centre card's action is «اختار هالمنتج». */
export function ProductPicker({ products, initialView, onPick }: { products: ProductChoice[]; initialView: View; onPick: (id: string) => void }) {
  const card = (p: ProductChoice) => (
    <button type="button" className="card item-card" style={{ display: 'grid', gap: 8, textAlign: 'start', width: '100%' }} onClick={() => onPick(p.id)}>
      <ProductTile name={p.name} size="lg" />
      <h2>{p.name}</h2>
      <p className="note">{ltr(p.sku)}</p>
      <span className="chip chip-ok">اختار هالمنتج</span>
    </button>
  );
  const row = (p: ProductChoice) => (
    <button type="button" className="grow btn btn-ghost" style={{ justifyContent: 'flex-start' }} onClick={() => onPick(p.id)}><ProductTile name={p.name} size="sm" /><b>{p.name}</b> <small className="note">{ltr(p.sku)}</small></button>
  );
  if (products.length === 0) return <div className="empty"><h2>ما في منتجات</h2><p>اربط مدير الطلبات أو أضف منتج من «الأصناف».</p></div>;
  return <Viewable screen="stock/assembly-new" initial={initialView} items={products} id={(p) => p.id} card={card} row={row} title={(p) => p.name} label="المنتجات" />;
}

/** The component lines of a pull: a tick, the name, a quantity, and under the name «متاح · من دفعة · السعر» (the price only with the cost key). */
export function ComponentLines({ lines, qty, ticked, problems, canLink, productName, onQty, onTick, onLink, idPrefix }: {
  lines: ComponentLine[];
  qty: Record<string, string>;
  ticked: Record<string, boolean>;
  problems: Record<string, string>;
  canLink: boolean;
  productName: string;
  onQty: (id: string, v: string) => void;
  onTick: (id: string, on: boolean) => void;
  onLink?: (id: string) => void;
  idPrefix: string;
}) {
  return (
    <div className="card" role="list" aria-label="المكوّنات">
      {lines.map((l) => {
        const out = D0(l.available);
        const bad = problems[l.itemId];
        return (
          <div key={l.itemId} className="mv-row" role="listitem" aria-label={l.name}>
            <div className="mv-main">
              <label className="check grow" style={{ opacity: out ? 0.5 : 1 }}>
                <input type="checkbox" checked={!!ticked[l.itemId]} disabled={out} onChange={(e) => onTick(l.itemId, e.target.checked)} aria-label={`علّم ${l.name}`} />
                <ProductTile name={l.name} size="sm" />
                <span><b>{l.name}</b></span>
              </label>
              {out ? <span className="chip chip-bad">خالص</span> : (
                <input id={`${idPrefix}-q-${l.itemId}`} className="input" style={{ width: 110 }} inputMode="decimal" dir="ltr" autoComplete="off" aria-label={`كمية ${l.name}`} value={qty[l.itemId] ?? ''} onChange={(e) => onQty(l.itemId, e.target.value)} />
              )}
            </div>
            <div className="lot-lines note">
              <span>متاح {ltr(fig(l.available))} {l.unitName}</span>
              {l.next && <span>من دفعة <span className="nw">{ltr(l.next.number)}</span> <span className="nw">{ltr(l.next.day)}</span></span>}
              {l.next && (l.next.pending ? <span>بدون سعر</span> : l.next.unitCost ? <span>السعر {ltr(fig(l.next.unitCost, 4))}</span> : null)}
              {l.after && <span>+ دفعة تانية{l.after.unitCost ? <> {ltr(fig(l.after.unitCost, 4))}</> : null}</span>}
            </div>
            {bad && <p className="err" role="alert">{bad}</p>}
            <details>
              <summary>الدفعات</summary>
              <div style={{ display: 'grid', gap: 6, paddingTop: 8 }}>
                {l.lots.map((x) => <p key={x.number} className="note lot-lines"><span className="nw">{ltr(x.number)}</span><span className="nw">{ltr(x.day)}</span><span>{ltr(fig(x.qty))}</span>{x.pending ? <span>بدون سعر</span> : x.unitCost ? <span>{ltr(fig(x.unitCost, 4))}</span> : null}</p>)}
                {!l.referenced && canLink && onLink && <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => onLink(l.itemId)}>اربطه بـ{productName}</button></div>}
              </div>
            </details>
          </div>
        );
      })}
    </div>
  );
}
const D0 = (v: string) => /^0(\.0+)?$/.test(v);

/** The linesJson a form sends: only the ticked ones with a quantity. */
export const pullJson = (ticked: Record<string, boolean>, qty: Record<string, string>) =>
  JSON.stringify(Object.keys(ticked).filter((id) => ticked[id] && (qty[id] ?? '').trim()).map((id) => ({ materialItemId: id, qty: qty[id] })));

/** Shared state of a component list: what is ticked, what is typed, what the server says about it as it is typed. */
export function usePull(warehouseId: string, preview: (w: string, lines: { materialItemId: string; qty: string }[]) => Promise<PullPreview>) {
  const [qty, setQty] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<PullPreview | null>(null);
  const seq = useRef(0);
  const json = pullJson(ticked, qty);
  useEffect(() => {
    const mine = ++seq.current;
    const lines = JSON.parse(json) as { materialItemId: string; qty: string }[];
    if (lines.length === 0) return;
    const t = setTimeout(() => void preview(warehouseId, lines).then((r) => mine === seq.current && setShown(r)), 350);
    return () => clearTimeout(t);
  }, [json, warehouseId, preview]);
  const lines = JSON.parse(json) as unknown[];
  return {
    qty, ticked, json, count: lines.length, preview: lines.length === 0 ? null : shown,
    setQty: (id: string, v: string) => { setQty((x) => ({ ...x, [id]: v })); setTicked((x) => ({ ...x, [id]: v.trim() ? true : x[id] ?? false })); },
    setTick: (id: string, on: boolean) => setTicked((x) => ({ ...x, [id]: on })),
    fill: (answerLines: ComponentLine[]) => {
      const q: Record<string, string> = {};
      const t: Record<string, boolean> = {};
      for (const l of answerLines) if (l.prefill && !D0(l.available)) { q[l.itemId] = l.prefill; t[l.itemId] = true; }
      setQty(q);
      setTicked(t);
    },
  };
}

/** «أمر تجميع جديد»: ① the product ② its components ③ tick and type ④ «اسحب». Nothing is saved until the press. */
export function NewAssembly({ products, warehouses, initialView, canLink, components, preview, link, action }: {
  products: ProductChoice[];
  warehouses: WarehouseChoice[];
  initialView: View;
  canLink: boolean;
  components: (productId: string, warehouseId: string, all: boolean, pieces: string) => Promise<ComponentsAnswer>;
  preview: (w: string, lines: { materialItemId: string; qty: string }[]) => Promise<PullPreview>;
  link: (materialId: string, productId: string) => Promise<{ error?: string }>;
  action: (prev: AssemblyState, fd: FormData) => Promise<AssemblyState>;
}) {
  const [state, act, pending] = useActionState<AssemblyState, FormData>(action, {});
  const [productId, setProductId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const [all, setAll] = useState(false);
  const [pieces, setPieces] = useState('');
  const [answer, setAnswer] = useState<ComponentsAnswer | null>(null);
  const [, start] = useTransition();
  const pull = usePull(warehouseId, preview);
  const product = products.find((p) => p.id === productId);

  const load = (pid: string, wid: string, a: boolean, n: string, refill: boolean) =>
    start(async () => {
      const r = await components(pid, wid, a, n);
      setAnswer(r);
      if (refill) pull.fill(r.lines);
    });
  const pick = (id: string) => { setProductId(id); setAll(false); setPieces(''); setAnswer(null); load(id, warehouseId, false, '', true); };

  if (!product) return <ProductPicker products={products} initialView={initialView} onPick={pick} />;
  const problems = pull.preview?.problems ?? {};
  const blocked = Object.keys(problems).length > 0;
  return (
    <form action={act} style={{ display: 'grid', gap: 14 }}>
      <div className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="mv-main"><span className="grow"><small className="note">المنتج</small><br /><b>{product.name}</b></span><button type="button" className="btn btn-ghost" onClick={() => { setProductId(null); setAnswer(null); }}>غيّر</button></div>
        <details>
          <summary>المخزن</summary>
          <div className="field" style={{ marginTop: 8 }}>
            <label htmlFor="na-wh">اسحب من</label>
            <select id="na-wh" className="select" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); load(product.id, e.target.value, all, pieces, true); }}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </select>
          </div>
        </details>
        {answer?.recipe && (
          <div className="field">
            <label htmlFor="na-pieces">كم قطعة؟ (عندك وصفة، بتعبّي الكميات)</label>
            <input id="na-pieces" className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={pieces} onChange={(e) => setPieces(e.target.value)} onBlur={() => load(product.id, warehouseId, all, pieces, true)} />
          </div>
        )}
      </div>

      {!answer ? <p className="note" role="status">لحظة…</p> : (
        <>
          {answer.lines.length === 0 && <p className="note">ما في مكوّن مربوط بهالمنتج. افتح «كل المكوّنات» واختار.</p>}
          <ComponentLines
            lines={answer.lines} qty={pull.qty} ticked={pull.ticked} problems={problems} canLink={canLink} productName={product.name} idPrefix="na"
            onQty={pull.setQty} onTick={pull.setTick}
            onLink={(mid) => void link(mid, product.id).then(() => load(product.id, warehouseId, all, pieces, false))}
          />
          {!all && answer.extra > 0 && <div className="btn-row"><button type="button" className="btn" onClick={() => { setAll(true); load(product.id, warehouseId, true, pieces, false); }}>كل المكوّنات</button></div>}
        </>
      )}
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="warehouseId" value={warehouseId} />
      <input type="hidden" name="planned" value={answer?.recipe ? pieces : ''} />
      <input type="hidden" name="lines" value={pull.json} />
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <div className="card" style={{ position: 'sticky', bottom: 76, display: 'grid', gap: 8 }}>
        {pull.preview?.value != null && <p role="status">قيمة اللي بتسحبه: {ltr(fig(pull.preview.value, 3))}{pull.preview.unpriced ? ' (في دفعة بدون سعر)' : ''}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || pull.count === 0 || blocked}>{pending ? 'لحظة…' : 'اسحب'}</button>
      </div>
    </form>
  );
}
