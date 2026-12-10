'use client';

import { useActionState, useState, useTransition } from 'react';
import type { LinkState } from '@/app/(app)/links/actions';
import { Sheet } from '@/components/ui/Sheet';

export interface CardView {
  code: string;
  name: string;
  ready: boolean;
  enabled: boolean;
  standIn: boolean;
  health: 'OFF' | 'OK' | 'DOWN' | 'RED';
  downFor: string | null;
  lastSuccess: string | null;
  lastError: string | null;
  url: { isSet: boolean; hint: string | null };
  key: { isSet: boolean; hint: string | null };
  signing: { isSet: boolean; hint: string | null };
  waitingIn: number;
  waitingOut: number;
  gap: string | null;
  stuck: { type: string; reason: string } | null;
  imported: boolean;
}

type SaveAct = (code: string, prev: LinkState, fd: FormData) => Promise<LinkState>;
type Act = () => Promise<LinkState>;

interface Props {
  cards: CardView[];
  save: SaveAct;
  test: (code: string) => Promise<LinkState>;
  pull: Act;
  importIt: Act;
  pushMirror: Act;
  acceptGap: Act;
  skip: Act;
}

export function LinkCards(p: Props) {
  return (
    <div className="cards" style={{ display: 'grid', gap: 12 }}>
      {p.cards.map((c) => (
        <Card key={c.code} c={c} {...p} />
      ))}
    </div>
  );
}

const healthChip = (c: CardView) => {
  if (!c.ready) return <span className="chip">قريبًا</span>;
  if (c.health === 'OFF') return <span className="chip">غير مربوط</span>;
  if (c.health === 'OK') return <span className="chip chip-ok">شغّال</span>;
  return <span className={c.health === 'RED' ? 'chip chip-bad' : 'chip chip-warn'}>مقطوع {c.downFor}</span>;
};

function Card({ c, ...p }: { c: CardView } & Props) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<LinkState>({});
  const [busy, start] = useTransition();
  const run = (fn: Act) => start(async () => setMsg(await fn()));
  return (
    <article className="card" aria-label={c.name} style={c.ready ? undefined : { opacity: 0.55 }}>
      <div className="rowitem" style={{ borderBottom: 0, padding: 0 }}>
        <h2 className="grow" style={{ fontSize: 18 }}>{c.name}</h2>
        {c.standIn && c.ready && <span className="chip chip-warn">عيّنة تجريبية</span>}
        {healthChip(c)}
      </div>
      {c.ready && c.health !== 'OFF' && (
        <p className="note">
          آخر مرة اشتغل: {c.lastSuccess ?? 'لسا'} · بانتظار: {c.waitingIn} وارد و{c.waitingOut} صادر
        </p>
      )}
      {c.lastError && !msg.error && c.health !== 'OK' && c.health !== 'OFF' && <p className="err" role="status">{c.lastError}</p>}
      {c.gap && (
        <div className="note" role="alert">
          <p>في حدث ناقص بالتسلسل (رقم <bdi dir="ltr">{c.gap}</bdi>) والمعالجة واقفة لحد ما يوصل.</p>
          <button type="button" className="btn" disabled={busy} onClick={() => run(p.acceptGap)}>اقبل الفجوة وكمّل</button>
        </div>
      )}
      {c.stuck && (
        <div className="note" role="alert">
          <p>حدث عالق ({c.stuck.type}): {c.stuck.reason}</p>
          <button type="button" className="btn" disabled={busy} onClick={() => run(p.skip)}>تجاوزه وكمّل</button>
        </div>
      )}
      {msg.error && <p className="err" role="alert">{msg.error}</p>}
      {msg.ok && msg.note && <p className="note" role="status">{msg.note}</p>}
      {c.ready ? (
        <div className="btn-row">
          <button type="button" className="btn" onClick={() => setOpen(true)}>{c.health === 'OFF' ? 'اربطه' : 'الإعدادات'}</button>
          {c.health !== 'OFF' && c.code === 'OMS' && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(p.pull)}>{busy ? 'لحظة…' : 'اجلب هسا'}</button>}
          {c.code === 'WORKSPACE' && <a className="btn btn-ghost" href="/links/workspace">شو بيعمل؟</a>}
        </div>
      ) : (
        <p className="note">ربطه بيجي بخطوة لاحقة.</p>
      )}
      {open && (
        <Sheet title={`ربط ${c.name}`} onClose={() => setOpen(false)}>
          <CardForm c={c} {...p} done={() => setOpen(false)} />
        </Sheet>
      )}
    </article>
  );
}

const hintLine = (s: { isSet: boolean; hint: string | null }) => (s.isSet ? `محفوظ ومخفي (آخره ${s.hint ?? '••••'}). اتركه فاضي إذا ما بدك تغيّره.` : 'لسا ما انكتب.');

function CardForm({ c, save, test, importIt, pushMirror, done }: { c: CardView; done: () => void } & Props) {
  const [state, action, pending] = useActionState<LinkState, FormData>(async (prev, fd) => {
    const r = await save(c.code, prev, fd);
    if (r.ok) done();
    return r;
  }, {});
  const [note, setNote] = useState<LinkState>({});
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<LinkState>) => start(async () => setNote(await fn()));
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <form action={action} style={{ display: 'grid', gap: 14 }}>
        <div className="field">
          <label htmlFor={`u-${c.code}`}>عنوان النظام</label>
          <input id={`u-${c.code}`} name="url" className="input" type="password" dir="ltr" autoComplete="off" placeholder="https://" />
          <p className="note">{hintLine(c.url)}</p>
        </div>
        <div className="field">
          <label htmlFor={`k-${c.code}`}>المفتاح</label>
          <input id={`k-${c.code}`} name="key" className="input" type="password" dir="ltr" autoComplete="off" />
          <p className="note">{hintLine(c.key)}</p>
        </div>
        <div className="field">
          <label htmlFor={`s-${c.code}`}>سر التوقيع (للتنبيهات اللي بتجي منه)</label>
          <input id={`s-${c.code}`} name="signing" className="input" type="password" dir="ltr" autoComplete="off" />
          <p className="note">{hintLine(c.signing)}</p>
        </div>
        <label className="rowitem" style={{ borderBottom: 0, padding: 0, minHeight: 44 }}>
          <input type="checkbox" name="enabled" defaultChecked={c.enabled} style={{ width: 22, height: 22 }} />
          <span className="grow">شغّل الربط</span>
        </label>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'احفظ'}</button>
      </form>
      <div style={{ borderTop: '1px solid var(--sys-border)', paddingTop: 12, display: 'grid', gap: 10 }}>
        <div className="btn-row">
          <button type="button" className="btn" disabled={busy} onClick={() => run(() => test(c.code))}>جرّب الاتصال</button>
          {c.code === 'OMS' && <button type="button" className="btn" disabled={busy} onClick={() => run(importIt)}>{c.imported ? 'استورد من جديد' : 'استيراد أولي'}</button>}
          {c.code === 'OMS' && <button type="button" className="btn" disabled={busy} onClick={() => run(pushMirror)}>ابعت البلدان والمخازن</button>}
        </div>
        {note.error && <p className="err" role="alert">{note.error}</p>}
        {note.ok && <p className="note" role="status">{note.note ?? 'تمام'}</p>}
        {c.code === 'OMS' && <p className="note">الاستيراد الأولي بيعمل البلدان والمخازن اللي عند مدير الطلبات وما عندنا، بنفس أرقامها. بعدها الإدارة العامة هي المرجع.</p>}
      </div>
    </div>
  );
}
