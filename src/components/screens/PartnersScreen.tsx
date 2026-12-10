'use client';

import { useActionState, useState } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { Sheet } from '@/components/ui/Sheet';
import { formatDecimalString } from '@/core/money/format';
import type { MoveRow, Statement } from '@/core/partners/partners';
import type { AfterPreview, PartnerState } from '@/app/(app)/money/partners/actions';
import { type Choice, MoveSheet, SharesSheet, type WalletChoice } from './PartnerSheets';

type FormAction = (prev: PartnerState, fd: FormData) => Promise<PartnerState>;
const fig = (v: string, places: number) => formatDecimalString(v, places);

/** The partners: one card each (share, entitlement, draws, balance; red «مكسور عليه» when over), «سحب جديد», and under a tap the draws list with «عكس». */
export function PartnersScreen({ statement, moves, wallets, stores, today, canManage, canDraw, save, record, reverse, preview }: {
  statement: Statement;
  moves: MoveRow[];
  wallets: WalletChoice[];
  stores: Choice[];
  today: string;
  canManage: boolean;
  canDraw: boolean;
  save: FormAction;
  record: FormAction;
  reverse: (id: string, prev: PartnerState, fd: FormData) => Promise<PartnerState>;
  preview: (fd: FormData) => Promise<{ preview?: AfterPreview; hint?: string }>;
}) {
  const [sheet, setSheet] = useState<'move' | 'shares' | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const places = statement.places;
  const active = statement.lines.filter((l) => l.isActive);
  const brokenAll = statement.totals.broken;
  const hasBroken = brokenAll !== null && !/^-?0(\.0+)?$/.test(brokenAll);
  return (
    <>
      <div className="btn-row">
        {canDraw && active.length > 0 && <button type="button" className="btn btn-primary" onClick={() => setSheet('move')}>سحب جديد</button>}
        {canManage && <button type="button" className="btn" onClick={() => setSheet('shares')}>{statement.lines.length === 0 ? 'أضف الشركاء' : 'عدّل الشركاء'}</button>}
      </div>
      {statement.state === 'SHARES_NOT_100' && <p className="err" role="alert">مجموع نسب الشركاء الشغّالين <bdi dir="ltr">{statement.sharesTotal}</bdi> مو 100: ما في تقسيم للربح لحد ما تتصلّح.</p>}
      {statement.lines.length === 0 ? (
        <EmptyState title="ما في شركاء" sentence="اكتب أسماء الشركاء ونسبهم من «أضف الشركاء». مجموع النسب لازم يكون 100." />
      ) : (
        <>
          {!statement.profitKnown && <p className="note">نصيب كل شريك بيظهر لما يتحسب الربح الحقيقي. السحوبات بتنحسب من هلق.</p>}
          {hasBroken && <section className="card" aria-label="المكسور عليهم"><span className="chip chip-bad">مكسور عليهم</span><p className="bigfig"><bdi dir="ltr">{fig(brokenAll!, places)}</bdi> <small><bdi dir="ltr">{statement.baseCurrency}</bdi></small></p></section>}
          <div role="list" aria-label="الشركاء" style={{ display: 'grid', gap: 12 }}>
            {statement.lines.map((l) => (
              <article key={l.id} className="card" role="listitem" aria-label={l.name} style={{ display: 'grid', gap: 10 }}>
                <div className="mv-main">
                  <b className="grow">{l.name}</b>
                  <span className="chip"><bdi dir="ltr">{l.sharePercent}</bdi>٪</span>
                  {!l.isActive && <span className="chip chip-warn">موقوف</span>}
                </div>
                <dl style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: 0 }}>
                  <div><dt className="note">نصيبه</dt><dd className="bigfig" style={{ margin: 0 }}>{l.entitlement === null ? '—' : <bdi dir="ltr">{fig(l.entitlement, places)}</bdi>}</dd></div>
                  <div><dt className="note">سحوباته</dt><dd className="bigfig" style={{ margin: 0 }}><bdi dir="ltr">{fig(l.draws, places)}</bdi></dd></div>
                </dl>
                {l.balance === null ? <p className="note">الرصيد: —</p> : l.broken && !/^0(\.0+)?$/.test(l.broken)
                  ? <p><span className="chip chip-bad">مكسور عليه <bdi dir="ltr">{fig(l.broken, places)}</bdi></span></p>
                  : <p className="note">الرصيد: <b><bdi dir="ltr">{fig(l.balance, places)}</bdi></b> <bdi dir="ltr">{statement.baseCurrency}</bdi></p>}
              </article>
            ))}
          </div>
        </>
      )}
      {moves.length > 0 && (
        <details className="card">
          <summary>السحوبات والإيداعات ({moves.length})</summary>
          <div role="list" aria-label="حركات الشركاء" style={{ display: 'grid', gap: 4, paddingTop: 8 }}>
            {moves.map((m) => (
              <div key={m.id} className="mv-row" role="listitem" data-reversed={m.reversed || undefined}>
                <div className="mv-main">
                  <span className="grow"><b>{m.partnerName}</b> · {m.kindLabel}<br /><small className="note">{m.day} · {m.walletName}</small></span>
                  <b><bdi dir="ltr">{fig(m.amount, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')} {m.currencyCode}</bdi></b>
                </div>
                {m.reversed && <span className="chip chip-warn">معكوس</span>}
                {m.note && <p className="note">{m.note}</p>}
                {m.reversed && m.reverseReason && <p className="note">سبب العكس: {m.reverseReason}</p>}
                {canDraw && !m.reversed && <div className="btn-row"><button type="button" className="btn" onClick={() => setUndoing(m.id)}>عكس</button></div>}
              </div>
            ))}
          </div>
        </details>
      )}
      {sheet === 'move' && <MoveSheet partners={active.map((l) => ({ id: l.id, label: l.name }))} wallets={wallets} stores={stores} today={today} action={record} preview={preview} onClose={() => setSheet(null)} />}
      {sheet === 'shares' && (
        <SharesSheet
          initial={statement.lines.map((l) => ({ key: l.id, id: l.id, name: l.name, share: l.sharePercent, active: l.isActive }))}
          action={save}
          onClose={() => setSheet(null)}
        />
      )}
      {undoing && <ReverseSheet id={undoing} reverse={reverse} onClose={() => setUndoing(null)} />}
    </>
  );
}

function ReverseSheet({ id, reverse, onClose }: { id: string; reverse: (id: string, prev: PartnerState, fd: FormData) => Promise<PartnerState>; onClose: () => void }) {
  const [state, act, pending] = useActionState<PartnerState, FormData>(async (p, fd) => {
    const r = await reverse(id, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="عكس الحركة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">الحركة بتضل بالقائمة بعلامة «معكوس»، والمبلغ بيرجع للمحفظة، وبتطلع من كشف الشريك.</p>
        <div className="field"><label htmlFor="pr-reason">ليش؟</label><input id="pr-reason" name="reason" className="input" required autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'اعكسها'}</button>
      </form>
    </Sheet>
  );
}
