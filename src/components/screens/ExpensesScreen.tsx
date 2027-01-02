'use client';

import { useActionState, useState, useTransition } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { Sheet } from '@/components/ui/Sheet';
import type { Tree } from '@/core/expenses/allocate';
import type { ExpenseListRow, NodeCostRow, Preview, TreeRow } from '@/core/expenses/expenses';
import { formatDecimalString } from '@/core/money/format';
import type { ExpenseState } from '@/app/(app)/money/expenses/actions';
import { type Choice, ExpenseSheet, SplitLines, type TypeDefaults, type WalletChoice } from './ExpenseSheet';

type FormAction = (prev: ExpenseState, fd: FormData) => Promise<ExpenseState>;
const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const LEVEL_WORD: Record<string, string> = { COUNTRY: 'البلدان', WAREHOUSE: 'المخازن', STORE: 'المتاجر', ITEM: 'المنتجات' };

export interface ExpenseFilters { typeId: string; level: string; walletId: string; from: string; to: string }

/** The expenses: one line each (type, where, the amount), «مصروف جديد», and under a tap «كيف انقسم؟» and «ألغِ». The month's cost per place is one tap away. */
export function ExpensesScreen({ rows, more, monthLabel, costs, waiting, wallets, types, typeChoices, tree, today, baseCurrency, filters, canMake, canVoid, create, preview, explain, voidIt }: {
  rows: ExpenseListRow[];
  more: boolean;
  monthLabel: string;
  costs: NodeCostRow[];
  waiting: number;
  wallets: WalletChoice[];
  types: TypeDefaults[];
  typeChoices: Choice[];
  tree: Tree;
  today: string;
  baseCurrency: string;
  filters: ExpenseFilters;
  canMake: boolean;
  canVoid: boolean;
  create: FormAction;
  preview: (fd: FormData) => Promise<{ preview?: Preview; hint?: string }>;
  explain: (id: string) => Promise<{ rows: TreeRow[]; baseAmount: string | null } | { error: string }>;
  voidIt: (id: string, prev: ExpenseState, fd: FormData) => Promise<ExpenseState>;
}) {
  const [sheet, setSheet] = useState<'new' | 'filters' | null>(null);
  const [why, setWhy] = useState<{ row: ExpenseListRow; rows?: TreeRow[]; base?: string | null; error?: string } | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [, start] = useTransition();
  const active = Object.values(filters).filter(Boolean).length;
  const open = (row: ExpenseListRow) => {
    setWhy({ row });
    start(async () => {
      const r = await explain(row.id);
      setWhy({ row, ...('error' in r ? { error: r.error } : { rows: r.rows, base: r.baseAmount }) });
    });
  };
  return (
    <>
      <div className="page-act">
        {canMake && <button type="button" className="btn btn-primary" onClick={() => setSheet('new')}>مصروف جديد</button>}
        <button type="button" className="btn" onClick={() => setSheet('filters')}>فلاتر{active ? ` (${active})` : ''}</button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="ما في مصاريف" sentence="أول مصروف بيتسجّل من «مصروف جديد»: بتختار نوعه والمبلغ والمحفظة ووين بينزل." />
      ) : (
        <div className="card" role="list" aria-label="المصاريف">
          {rows.map((r) => (
            <div key={r.id} className="mv-row" role="listitem" data-reversed={r.voided || undefined}>
              <div className="mv-main">
                <span className="grow"><b>{r.typeName}</b> · {r.levelLabel === 'عام' ? 'كل البلدان' : r.where}<br /><small className="note">{r.day} · {r.walletName}</small></span>
                <b><bdi dir="ltr">{fig(r.amount)} {r.currencyCode}</bdi></b>
              </div>
              {r.voided && <span className="chip chip-warn">ملغي</span>}
              {r.ratePending && !r.voided && <span className="chip chip-warn">بينتظر سعر الصرف</span>}
              <details>
                <summary>تفاصيل</summary>
                <div className="stack-xs pt">
                  <p className="note">المستوى: {r.levelLabel} · الطريقة: {r.methodLabel}</p>
                  {r.commission !== '0.000' && <p className="note">عمولة: <bdi dir="ltr">{fig(r.commission)} {r.currencyCode}</bdi></p>}
                  {r.note && <p className="note">{r.note}</p>}
                  {r.proofFileId && <p className="note"><a href={`/api/money/expense-proof/${r.id}`} target="_blank" rel="noreferrer">صورة الإيصال</a></p>}
                  {r.voided && r.voidReason && <p className="note">سبب الإلغاء: {r.voidReason}</p>}
                  <div className="btn-row">
                    {!r.voided && <button type="button" className="btn" onClick={() => open(r)}>كيف انقسم؟</button>}
                    {canVoid && !r.voided && <button type="button" className="btn" onClick={() => setVoiding(r.id)}>ألغِ</button>}
                  </div>
                </div>
              </details>
            </div>
          ))}
        </div>
      )}
      {more && <p className="note">في مصاريف أقدم: ضيّق الفلاتر على الفترة اللي بدك ياها.</p>}
      <details className="card">
        <summary>كلفة كل مكان — {monthLabel}</summary>
        {waiting > 0 && <p className="note pt">⚠️ فيه {waiting} مصروف بينتظر سعر الصرف وما إلو حصة هون لسا. 🔧 اكتب سعر الصرف من «أسعار الصرف».</p>}
        {costs.length === 0 ? (
          <p className="note pt">ما في مصاريف هالشهر بعد.</p>
        ) : (
          <div className="stack-sm pt">
            {(['COUNTRY', 'WAREHOUSE', 'STORE', 'ITEM'] as const).map((l) => {
              const list = costs.filter((c) => c.level === l);
              if (!list.length) return null;
              return (
                <div key={l}>
                  <p className="note">{LEVEL_WORD[l]}</p>
                  {list.map((c) => (
                    <div key={`${l}:${c.nodeId}`} className="mv-main">
                      <span className="grow">{c.name}<br /><small className="note">كتبته هون <bdi dir="ltr">{c.own}</bdi> · وصله من فوق <bdi dir="ltr">{c.fromAbove}</bdi></small></span>
                      <b><bdi dir="ltr">{c.total}</bdi></b>
                    </div>
                  ))}
                </div>
              );
            })}
            <p className="note">بعملة الحساب (<bdi dir="ltr">{baseCurrency}</bdi>). كل مصروف بينعدّ مرة وحدة: «كتبته هون» للمستوى اللي انكتب عنده، و«وصله من فوق» لما نزل من مستوى أعلى.</p>
          </div>
        )}
      </details>
      {sheet === 'new' && (
        <ExpenseSheet wallets={wallets} tree={tree} types={types} today={today} baseCurrency={baseCurrency} action={create} preview={preview} onClose={() => setSheet(null)} />
      )}
      {sheet === 'filters' && (
        <Sheet title="فلاتر المصاريف" onClose={() => setSheet(null)}>
          <form method="get" className="stack">
            <div className="field">
              <label htmlFor="ef-type">النوع</label>
              <select id="ef-type" name="type" className="select" defaultValue={filters.typeId}>
                <option value="">كل الأنواع</option>
                {typeChoices.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ef-level">المستوى</label>
              <select id="ef-level" name="level" className="select" defaultValue={filters.level}>
                <option value="">كل المستويات</option>
                <option value="GENERAL">عام</option><option value="COUNTRY">بلد</option><option value="WAREHOUSE">مخزن</option><option value="STORE">متجر</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="ef-wallet">المحفظة</label>
              <select id="ef-wallet" name="wallet" className="select" defaultValue={filters.walletId}>
                <option value="">كل المحافظ</option>
                {wallets.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="ef-from">من يوم</label><input id="ef-from" name="from" type="date" className="input" defaultValue={filters.from} /></div>
            <div className="field"><label htmlFor="ef-to">لحد يوم</label><input id="ef-to" name="to" type="date" className="input" defaultValue={filters.to} /></div>
            <div className="btn-row"><button type="submit" className="btn">طبّق</button><a className="btn btn-ghost" href="?">امسح الفلاتر</a></div>
          </form>
        </Sheet>
      )}
      {why && (
        <Sheet title="كيف انقسم؟" onClose={() => setWhy(null)}>
          <div className="stack">
            <p><b>{why.row.typeName}</b> · <bdi dir="ltr">{fig(why.row.amount)} {why.row.currencyCode}</bdi><br /><small className="note">انكتب على: {why.row.levelLabel === 'عام' ? 'كل البلدان' : why.row.where}</small></p>
            {why.error ? <p className="err" role="alert">{why.error}</p> : why.rows ? (
              <>
                {why.row.ratePending && !why.row.voided && !why.error && <p className="note">⚠️ بينتظر سعر الصرف: بينقسم على المتاجر لما تكتب السعر. 🔧 اكتب سعر الصرف من «أسعار الصرف».</p>}
                {why.base && <p className="note">بعملة الحساب (<bdi dir="ltr">{baseCurrency}</bdi>): <b><bdi dir="ltr">{fig(why.base)}</bdi></b></p>}
                <SplitLines rows={why.rows} />
              </>
            ) : <p className="note" role="status">لحظة…</p>}
          </div>
        </Sheet>
      )}
      {voiding && <VoidSheet id={voiding} voidIt={voidIt} onClose={() => setVoiding(null)} />}
    </>
  );
}

function VoidSheet({ id, voidIt, onClose }: { id: string; voidIt: (id: string, prev: ExpenseState, fd: FormData) => Promise<ExpenseState>; onClose: () => void }) {
  const [state, act, pending] = useActionState<ExpenseState, FormData>(async (p, fd) => {
    const r = await voidIt(id, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="ألغِ المصروف" onClose={onClose}>
      <form action={act} className="stack">
        <p className="note">المصروف بيضل بالقائمة بعلامة «ملغي»، والمبلغ بيرجع للمحفظة، وبيطلع من كل الحسابات.</p>
        <div className="field"><label htmlFor="vx-reason">السبب</label><input id="vx-reason" name="reason" className="input" required autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'ألغِ المصروف'}</button>
      </form>
    </Sheet>
  );
}
