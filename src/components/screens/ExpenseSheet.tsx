'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { ListPicker } from '@/components/screens/ListPicker';
import { Sheet } from '@/components/ui/Sheet';
import { type Tree, firstChildren } from '@/core/expenses/allocate';
import type { Preview, TreeRow } from '@/core/expenses/expenses';
import { formatDecimalString } from '@/core/money/format';
import type { ExpenseState } from '@/app/(app)/money/expenses/actions';

export interface Choice { id: string; label: string }
export interface WalletChoice extends Choice { currencyCode: string }
export interface TypeDefaults { id: string; defaultLevel: string; defaultSplit: string }
type FormAction = (prev: ExpenseState, fd: FormData) => Promise<ExpenseState>;
type PreviewAction = (fd: FormData) => Promise<{ preview?: Preview; hint?: string }>;

const LEVELS: { id: string; label: string }[] = [
  { id: 'GENERAL', label: 'عام' },
  { id: 'COUNTRY', label: 'بلد' },
  { id: 'WAREHOUSE', label: 'مخزن' },
  { id: 'STORE', label: 'متجر' },
];
const METHODS: { id: string; label: string }[] = [
  { id: 'EQUAL', label: 'بالتساوي' },
  { id: 'BY_ORDERS', label: 'على عدد الطلبات' },
  { id: 'BY_SALES', label: 'على المبيعات' },
  { id: 'PERCENT', label: 'نسب بإيدك' },
];
const LEVEL_WORD: Record<string, string> = { COUNTRY: 'بلد', WAREHOUSE: 'مخزن', STORE: 'متجر', ITEM: 'منتج' };
const fig = (v: string) => formatDecimalString(v, 2);

interface Form {
  typeId: string | null;
  amount: string;
  walletId: string;
  commission: string;
  level: string;
  countryId: string;
  warehouseId: string;
  storeId: string;
  itemId: string;
  method: string;
  pct: Record<string, string>;
  day: string;
  note: string;
}

function toFd(f: Form): FormData {
  const fd = new FormData();
  const put = (k: string, v: string | null) => fd.set(k, v ?? '');
  put('expenseTypeId', f.typeId); put('amount', f.amount); put('walletId', f.walletId); put('commission', f.commission);
  put('level', f.level); put('countryId', f.level === 'COUNTRY' ? f.countryId : ''); put('warehouseId', f.level === 'WAREHOUSE' ? f.warehouseId : '');
  put('storeId', f.level === 'STORE' ? f.storeId : ''); put('itemId', f.level === 'STORE' ? f.itemId : '');
  put('method', f.method); put('day', f.day); put('note', f.note);
  if (f.method === 'PERCENT') for (const [k, v] of Object.entries(f.pct)) fd.set(`pct:${k}`, v);
  return fd;
}

/** The tree of a split as lines: each place with what it gets, the levels one under the other. */
export function SplitLines({ rows, deep = false }: { rows: TreeRow[]; deep?: boolean }) {
  const order: TreeRow['level'][] = ['COUNTRY', 'WAREHOUSE', 'STORE', 'ITEM'];
  const groups = order.map((l) => ({ level: l, rows: rows.filter((r) => r.level === l) })).filter((g) => g.rows.length);
  if (groups.length === 0) return <p className="note">ما في شي تحت هالمستوى ينقسم عليه: المبلغ بيضل هون.</p>;
  return (
    <div className="stack-sm">
      {groups.map((g, i) => (
        <details key={g.level} open={deep || i < 2}>
          <summary>{LEVEL_WORD[g.level]} ({g.rows.length})</summary>
          <div className="card mt" role="list">
            {g.rows.map((r) => (
              <div key={`${r.level}:${r.nodeId}:${r.parentId ?? ''}`} className="mv-row" role="listitem">
                <div className="mv-main">
                  <span className="grow">{r.name}<br /><small className="note">{r.why}</small></span>
                  <b><bdi dir="ltr">{fig(r.amountBase)}</bdi></b>
                </div>
              </div>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

/** «مصروف جديد»: what, how much, from which wallet, where it lands and how it splits — with the split drawn live under the form. */
export function ExpenseSheet({ wallets, tree, types, today, baseCurrency, action, preview, onClose, initial, title = 'مصروف جديد' }: {
  wallets: WalletChoice[];
  tree: Tree;
  types: TypeDefaults[];
  today: string;
  baseCurrency: string;
  action: FormAction;
  preview: PreviewAction;
  onClose: () => void;
  /** A draft opens the form with what is already known (an approved request). */
  initial?: { amount?: string; walletId?: string; note?: string };
  title?: string;
}) {
  const [state, act, pending] = useActionState<ExpenseState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  const [f, setF] = useState<Form>({ typeId: null, amount: initial?.amount ?? '', walletId: initial?.walletId ?? wallets[0]?.id ?? '', commission: '', level: 'GENERAL', countryId: tree.countries[0]?.id ?? '', warehouseId: tree.warehouses[0]?.id ?? '', storeId: '', itemId: '', method: 'EQUAL', pct: {}, day: today, note: initial?.note ?? '' });
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const stores = useMemo(() => {
    const seen = new Map<string, string>();
    for (const l of [...Object.values(tree.storesOfCountry), ...Object.values(tree.storesOfWarehouse)]) for (const s of l) seen.set(s.id, s.name);
    return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => (a.label < b.label ? -1 : 1));
  }, [tree]);
  const wallet = wallets.find((w) => w.id === f.walletId);
  const kids = useMemo(
    () => firstChildren(tree, { level: f.level as 'GENERAL', countryId: f.level === 'COUNTRY' ? f.countryId : null, warehouseId: f.level === 'WAREHOUSE' ? f.warehouseId : null, storeId: f.level === 'STORE' ? f.storeId : null }),
    [tree, f.level, f.countryId, f.warehouseId, f.storeId]
  );
  const pctTotal = kids.reduce((a, k) => a + (Number.parseFloat(f.pct[k.node.id] || '0') || 0), 0);

  // The split, drawn from what is typed so far (a short pause after the last key). A half-typed form just says what is missing.
  const [shown, setShown] = useState<{ preview?: Preview; hint?: string }>({});
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (!f.amount.trim()) return;
    const t = setTimeout(() => {
      void preview(toFd(f)).then((r) => mine === seq.current && setShown(r));
    }, 350);
    return () => clearTimeout(t);
  }, [f, preview]);

  const pickType = (id: string | null) => {
    const d = types.find((t) => t.id === id);
    set({ typeId: id, ...(d ? { level: d.defaultLevel, method: d.defaultSplit } : {}) });
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <form action={act} className="stack">
        <ListPicker list="expense-types" label="نوع المصروف" value={f.typeId} onChange={pickType} name="expenseTypeId" required />
        <div className="field">
          <label htmlFor="ne-amount">المبلغ {wallet ? <>(<bdi dir="ltr">{wallet.currencyCode}</bdi>)</> : null}</label>
          <input id="ne-amount" name="amount" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="ne-wallet">انحسب من محفظة</label>
          <select id="ne-wallet" name="walletId" className="select" value={f.walletId} onChange={(e) => set({ walletId: e.target.value })} required>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.currencyCode})</option>)}
          </select>
        </div>
        <div className="field">
          <span id="ne-level-l">وين بينزل</span>
          <div className="chips" role="group" aria-labelledby="ne-level-l">
            {LEVELS.map((l) => (
              <button key={l.id} type="button" className="chipbtn" aria-pressed={f.level === l.id} onClick={() => set({ level: l.id, pct: {} })}>{l.label}</button>
            ))}
          </div>
          <input type="hidden" name="level" value={f.level} />
        </div>
        {f.level === 'COUNTRY' && (
          <div className="field">
            <label htmlFor="ne-country">البلد</label>
            <select id="ne-country" name="countryId" className="select" value={f.countryId} onChange={(e) => set({ countryId: e.target.value, pct: {} })}>
              {tree.countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
        {f.level === 'WAREHOUSE' && (
          <div className="field">
            <label htmlFor="ne-wh">المخزن</label>
            <select id="ne-wh" name="warehouseId" className="select" value={f.warehouseId} onChange={(e) => set({ warehouseId: e.target.value, pct: {} })}>
              {tree.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
        {f.level === 'STORE' && (
          <>
            <div className="field">
              <label htmlFor="ne-store">المتجر</label>
              <select id="ne-store" name="storeId" className="select" value={f.storeId} onChange={(e) => set({ storeId: e.target.value, itemId: '', pct: {} })}>
                <option value="">اختار المتجر</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            {f.storeId && (
              <div className="field">
                <label htmlFor="ne-item">لمنتج واحد بس (اختياري)</label>
                <select id="ne-item" name="itemId" className="select" value={f.itemId} onChange={(e) => set({ itemId: e.target.value })}>
                  <option value="">لكل منتجات المتجر</option>
                  {(tree.itemsOfStore[f.storeId] ?? []).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
            )}
          </>
        )}
        {!(f.level === 'STORE' && f.itemId) && (
          <div className="field">
            <label htmlFor="ne-method">كيف ينقسم</label>
            <select id="ne-method" name="method" className="select" value={f.method} onChange={(e) => set({ method: e.target.value })}>
              {METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
        )}
        {f.method === 'PERCENT' && !(f.level === 'STORE' && f.itemId) && (
          kids.length === 0 ? (
            <p className="note">ما في تحت هالمستوى شي ينقسم عليه، اختار طريقة غير النسب.</p>
          ) : (
            <div className="card stack-sm">
              {kids.map((k) => (
                <div key={k.node.id} className="field">
                  <label htmlFor={`ne-p-${k.node.id}`}>{k.node.name} (٪)</label>
                  <input id={`ne-p-${k.node.id}`} name={`pct:${k.node.id}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={f.pct[k.node.id] ?? ''} onChange={(e) => set({ pct: { ...f.pct, [k.node.id]: e.target.value } })} />
                </div>
              ))}
              <p className={pctTotal === 100 ? 'note' : 'err'} role="status">المجموع: <bdi dir="ltr">{pctTotal}</bdi> من <bdi dir="ltr">100</bdi></p>
            </div>
          )
        )}
        <div className="field"><label htmlFor="ne-day">اليوم</label><input id="ne-day" name="day" type="date" className="input" value={f.day} max={today} required onChange={(e) => set({ day: e.target.value })} /></div>
        <details>
          <summary>عمولة وملاحظة وصورة الإيصال</summary>
          <div className="stack mt">
            <div className="field"><label htmlFor="ne-comm">عمولة المحفظة (اختياري)</label><input id="ne-comm" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={f.commission} onChange={(e) => set({ commission: e.target.value })} /></div>
            <div className="field"><label htmlFor="ne-note">ملاحظة</label><input id="ne-note" name="note" className="input" autoComplete="off" value={f.note} onChange={(e) => set({ note: e.target.value })} /></div>
            <div className="field"><label htmlFor="ne-proof">صورة الإيصال (اختياري)</label><input id="ne-proof" name="proof" type="file" className="input" accept="image/*" capture="environment" /></div>
          </div>
        </details>
        <section aria-label="وين بينزل هالمصروف" className="stack-sm">
          <h3 className="t16 heading">وين بينزل هالمصروف</h3>
          {shown.preview && f.amount.trim() ? (
            shown.preview.baseAmount === null ? (
              <p className="note" role="status">⚠️ {shown.preview.pendingRate}</p>
            ) : (
              <>
                <p className="note">بعملة الحساب (<bdi dir="ltr">{baseCurrency}</bdi>): <b><bdi dir="ltr">{fig(shown.preview.baseAmount)}</bdi></b></p>
                <SplitLines rows={shown.preview.rows} />
              </>
            )
          ) : (
            <p className="note" role="status">{!f.amount.trim() ? 'اكتب المبلغ وبتشوف وين بينزل' : shown.hint ?? 'لحظة…'}</p>
          )}
        </section>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || wallets.length === 0}>{pending ? 'لحظة…' : 'سجّل المصروف'}</button>
      </form>
    </Sheet>
  );
}
