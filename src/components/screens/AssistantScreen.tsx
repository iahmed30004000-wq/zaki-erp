'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import type { AskState } from '@/app/(app)/ai/assistant/actions';
import { Explain } from '@/components/ui/Explain';
import { Ltr } from '@/components/ui/Ltr';

export function AssistantScreen({ ready, linked, canDecide, ask }: {
  ready: { id: string; text: string }[];
  linked: boolean;
  canDecide: boolean;
  ask: (prev: AskState, fd: FormData) => Promise<AskState>;
}) {
  const [state, act, pending] = useActionState<AskState, FormData>(ask, {});
  return (
    <>
      {!linked && <p className="note" role="status">ما في مزوّد ذكاء مربوط — الأرقام والشرح شغّالين عادي.</p>}
      <form action={act} style={{ display: 'grid', gap: 12 }}>
        <div className="field">
          <label htmlFor="as-q">سؤالك</label>
          <textarea id="as-q" name="question" className="input" rows={3} maxLength={600} placeholder="اكتب سؤالك هون" style={{ minHeight: 88 }} />
        </div>
        <div className="chips" role="group" aria-label="أسئلة جاهزة">
          {ready.map((q) => <button key={q.id} type="submit" name="ready" value={q.id} className="chipbtn" disabled={pending}>{q.text}</button>)}
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? 'لحظة…' : 'اسأل'}</button>
      </form>
      {state.error && <p className="err" role="alert"><Ltr text={state.error} /></p>}
      {state.text && (
        <section className="card" aria-label="الجواب" style={{ display: 'grid', gap: 10 }}>
          {state.asked && <p className="note"><Ltr text={state.asked} /></p>}
          <p style={{ whiteSpace: 'pre-wrap' }}><Ltr text={state.text} /></p>
          {state.sources && state.sources.length > 0 && (
            <div style={{ display: 'grid', gap: 4 }}>
              <b>من وين الأرقام؟</b>
              {state.sources.map((f, i) => (
                <div key={i} className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44 }}>
                  <span className="grow"><Ltr text={f.label} />: <bdi dir="ltr" className="nw">{f.value}</bdi></span>
                  <Explain title={f.label} steps={[f.formula]} />
                </div>
              ))}
            </div>
          )}
          {state.proposals && state.proposals.length > 0 && (
            <div style={{ display: 'grid', gap: 6 }}>
              <b>اقتراح انضاف لصندوق الموافقات</b>
              {state.proposals.map((p) => <p key={p.id} className="note"><Ltr text={p.sentence} /></p>)}
              {canDecide && <Link href="/ai/inbox" className="btn btn-ghost">افتح صندوق الموافقات</Link>}
            </div>
          )}
          {state.provider && <p className="note">جاوب: <bdi dir="ltr" className="nw">{state.provider}</bdi></p>}
        </section>
      )}
    </>
  );
}
