'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { Review } from '@/core/counts/view';
import { formatDecimalString } from '@/core/money/format';
import type { CountState } from '@/app/(app)/stock/counts/actions';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;

/**
 * The approver's side of a sheet: the differences only (what the books expected, what was counted, what it is worth with the cost key). An opening sheet shows every line
 * with the cost of one unit to type. «وافق وطبّق» is the one filled button; the one who counted gets a sentence instead of it.
 */
export function CountReview({ review, canApprove, approve, voidIt }: {
  review: Review;
  canApprove: boolean;
  approve: (id: string, prev: CountState, fd: FormData) => Promise<CountState>;
  voidIt: (id: string, prev: CountState, fd: FormData) => Promise<CountState>;
}) {
  const opening = review.mode === 'OPENING';
  const waiting = review.status === 'SUBMITTED';
  const diffs = review.lines.filter((l) => !(l.diff === '0.000'));
  const shown = opening ? review.lines : diffs;
  const [costs, setCosts] = useState<Record<string, { unitCost: string; costNote: string }>>(() => Object.fromEntries(review.lines.map((l) => [l.id, { unitCost: l.unitCost ?? '', costNote: l.costNote ?? '' }])));
  const [state, act, busy] = useActionState<CountState, FormData>(async (p, fd) => approve(review.id, p, fd), {});
  const [asking, setAsking] = useState(false);
  const costsJson = JSON.stringify(Object.entries(costs).filter(([, c]) => c.unitCost.trim() !== '').map(([lineId, c]) => ({ lineId, unitCost: c.unitCost, costNote: c.costNote })));

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <dl className="kv card">
        <div><dt>المخزن</dt><dd>{review.warehouseName}</dd></div>
        <div><dt>النوع</dt><dd>{review.modeLabel}</dd></div>
        <div><dt>الحالة</dt><dd>{review.statusLabel}</dd></div>
        <div><dt>فتحها</dt><dd>{review.openedBy}</dd></div>
        {review.submittedBy && <div><dt>قدّمها</dt><dd>{review.submittedBy}</dd></div>}
        {opening && review.ageDay && <div><dt>عمر البضاعة من</dt><dd>{ltr(review.ageDay)}</dd></div>}
        {review.decidedBy && <div><dt>حسمها</dt><dd>{review.decidedBy}</dd></div>}
        {review.decisionNote && <div><dt>ملاحظة</dt><dd>{review.decisionNote}</dd></div>}
        {review.net !== null && <div><dt>{opening ? 'قيمة الرصيد الافتتاحي' : 'أثر الفروقات على رأس المال'}</dt><dd>{ltr(fig(review.net))}</dd></div>}
      </dl>

      {shown.length === 0 ? (
        <div className="empty"><h2>{opening ? 'ما في أصناف' : 'ما في فروقات'}</h2><p>{opening ? 'الورقة فاضية.' : 'اللي انعدّ طابق اللي بالدفاتر.'}</p></div>
      ) : (
        <div className="order-list" role="list" aria-label={opening ? 'الأصناف' : 'الفروقات'}>
          {shown.map((l) => {
            const c = costs[l.id]!;
            return (
              <div key={l.id} role="listitem" className="order-row" style={{ alignItems: 'start' }}>
                <span className="grow" style={{ display: 'grid', gap: 6 }}>
                  <b>{l.name}{l.variantLabel ? <small className="note"> · {l.variantLabel}</small> : null}</b>
                  {opening ? (
                    <>
                      <small className="note">العدد {ltr(fig(l.counted))} {l.unitName}</small>
                      {waiting && canApprove ? (
                        <>
                          <div className="field"><label htmlFor={`uc-${l.id}`}>سعر القطعة</label><input id={`uc-${l.id}`} className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={c.unitCost} onChange={(e) => setCosts((s) => ({ ...s, [l.id]: { ...c, unitCost: e.target.value } }))} /></div>
                          {c.unitCost.trim() !== '' && /^0+(\.0+)?$/.test(c.unitCost.trim()) && (
                            <div className="field"><label htmlFor={`un-${l.id}`}>ليش صفر؟</label><input id={`un-${l.id}`} className="input" autoComplete="off" value={c.costNote} onChange={(e) => setCosts((s) => ({ ...s, [l.id]: { ...c, costNote: e.target.value } }))} /></div>
                          )}
                        </>
                      ) : l.unitCost !== null ? <small className="note">سعر القطعة {ltr(fig(l.unitCost))}</small> : null}
                    </>
                  ) : (
                    <small className="note">بالدفاتر {ltr(fig(l.expected))} · انعدّ {ltr(fig(l.counted))}</small>
                  )}
                </span>
                <span className="side-fig">
                  {!opening && <b className={l.diff.startsWith('-') ? 'diff-short' : 'diff-over'}>{ltr(l.diff.startsWith('-') ? fig(l.diff) : `+${fig(l.diff)}`)}</b>}
                  {l.value !== null && <small className="note">{ltr(fig(l.value))}</small>}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {!opening && waiting && review.lines.length > diffs.length && (
        <details><summary>البنود اللي طابقت ({review.lines.length - diffs.length})</summary>
          <div style={{ paddingTop: 8 }}>{review.lines.filter((l) => l.diff === '0.000').map((l) => <p key={l.id} className="note">{l.name}{l.variantLabel ? ` · ${l.variantLabel}` : ''} — {ltr(fig(l.counted))}</p>)}</div>
        </details>
      )}

      {waiting && canApprove && !review.blocked && (
        <form action={act} style={{ display: 'grid', gap: 12 }}>
          <input type="hidden" name="costs" value={opening ? costsJson : '[]'} />
          <p className="note">{opening ? 'بعد الموافقة بتنفتح دفعات افتتاحية بهالأعداد والأسعار.' : 'النقص بينكتب إتلاف بسعر أقدم دفعة، والزيادة بتدخل دفعة جديدة بآخر سعر معروف.'}</p>
          {state.error && <p className="err" role="alert">{state.error}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'وافق وطبّق'}</button>
        </form>
      )}
      {waiting && review.blocked && <p className="note">إنت اللي عدّيت أو قدّمت هالورقة — لازم شخص ثاني يوافق عليها.</p>}
      {(review.status === 'OPEN' || waiting) && (
        <div className="btn-row"><button type="button" className="btn btn-ghost" onClick={() => setAsking(true)}>ألغِ الورقة</button></div>
      )}
      {asking && <VoidSheet id={review.id} voidIt={voidIt} onClose={() => setAsking(false)} />}
    </div>
  );
}

function VoidSheet({ id, voidIt, onClose }: { id: string; voidIt: (id: string, prev: CountState, fd: FormData) => Promise<CountState>; onClose: () => void }) {
  const [state, act, busy] = useActionState<CountState, FormData>(async (p, fd) => {
    const r = await voidIt(id, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="ألغِ الورقة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">الورقة بتنلغي وما بيتغيّر شي بالمخزون. اكتب ليش.</p>
        <div className="field"><label htmlFor="cv-reason">السبب</label><input id="cv-reason" name="reason" className="input" autoComplete="off" required /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-danger" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'ألغِ الورقة'}</button>
      </form>
    </Sheet>
  );
}
