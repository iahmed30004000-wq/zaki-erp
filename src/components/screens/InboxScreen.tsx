'use client';

import { useState, useTransition } from 'react';
import type { InboxState } from '@/app/(app)/ai/inbox/actions';
import { Explain } from '@/components/ui/Explain';
import { Ltr } from '@/components/ui/Ltr';

export interface Card { id: string; kindLabel: string; sentence: string; reason: string; figures: { label: string; value: string; formula: string }[]; status: string; undoable: boolean; allowed: boolean; needs: string; error: string | null; source: string }
const WORD: Record<string, { word: string; cls: string }> = { EXECUTED: { word: 'انعمل', cls: 'chip-ok' }, REJECTED: { word: 'مرفوض', cls: '' }, FAILED: { word: 'ما انعمل', cls: 'chip-bad' }, UNDONE: { word: 'تراجعنا عنه', cls: '' } };
const FROM: Record<string, string> = { ASSISTANT: 'من المساعد', CONNECTOR: 'من موصِّل خارجي', RULE: 'من قاعدة بالنظام' };

export function InboxScreen({ stopped, pending, done, approve, reject, undo, stop }: {
  stopped: boolean; pending: Card[]; done: Card[];
  approve: (id: string) => Promise<InboxState>; reject: (id: string) => Promise<InboxState>; undo: (id: string) => Promise<InboxState>; stop: (stopped: boolean) => Promise<InboxState>;
}) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<InboxState>({});
  const [history, setHistory] = useState(false);
  const first = pending[0];
  const go = (fn: () => Promise<InboxState>) => start(async () => setMsg(await fn()));
  return (
    <>
      {stopped && <p className="err" role="status">التنفيذ موقوف. الاقتراحات بتضل توصل وبتنتظر، وما بيتنفّذ ولا شي.</p>}
      {first ? (
        <section className="card" aria-label="اقتراح" style={{ display: 'grid', gap: 10 }}>
          <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}><h2 className="grow">{first.kindLabel}</h2><span className="chip">{FROM[first.source] ?? first.source}</span></div>
          <p><Ltr text={first.sentence} /></p>
          <p className="note">ليش؟ <Ltr text={first.reason} /></p>
          {first.figures.map((f, i) => (
            <div key={i} className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44 }}>
              <span className="grow"><Ltr text={f.label} />: <bdi dir="ltr" className="nw">{f.value}</bdi></span>
              <Explain title={f.label} steps={[f.formula]} />
            </div>
          ))}
          {!first.allowed && <p className="note">بدك صلاحية «{first.needs}» عشان توافق على هالنوع.</p>}
          {msg.error && <p className="err" role="alert">{msg.error}</p>}
          <div className="btn-row">
            <button type="button" className="btn btn-primary" disabled={busy || stopped || !first.allowed} onClick={() => go(() => approve(first.id))}>{busy ? 'لحظة…' : 'وافق'}</button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => go(() => reject(first.id))}>ارفض</button>
          </div>
          {pending.length > 1 && <p className="note">وفي {pending.length - 1} غيره بعده.</p>}
        </section>
      ) : (
        <div className="empty"><b>ما في شي بانتظارك</b><p>لما المساعد يقترح شي بيطلع هون.</p></div>
      )}
      <div className="btn-row">
        {stopped
          ? <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => go(() => stop(false))}>شغّل التنفيذ</button>
          : <button type="button" className="btn btn-danger" disabled={busy} onClick={() => go(() => stop(true))}>وقّف التنفيذ</button>}
      </div>
      <button type="button" className="btn btn-ghost" aria-expanded={history} onClick={() => setHistory(!history)}>{history ? 'خبّي اللي انعمل' : 'شو انعمل قبل؟'}</button>
      {history && (
        <div className="card" role="list">
          {done.length === 0 && <p className="note">لسا ما انعمل شي.</p>}
          {done.map((c) => (
            <div key={c.id} className="rowitem" role="listitem" style={{ display: 'grid', gap: 6 }}>
              <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}><b className="grow">{c.kindLabel}</b><span className={`chip ${WORD[c.status]?.cls ?? ''}`}>{WORD[c.status]?.word ?? c.status}</span></div>
              <p className="note"><Ltr text={c.sentence} /></p>
              {c.error && <p className="err"><Ltr text={c.error} /></p>}
              {c.status === 'EXECUTED' && c.undoable && c.allowed && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => go(() => undo(c.id))}>تراجع</button>}
              {c.status === 'EXECUTED' && !c.undoable && <p className="note">هالنوع ما فيه تراجع.</p>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
