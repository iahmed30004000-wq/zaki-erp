import Link from 'next/link';
import { FiguresProblemCard, ReadAt, figuresHref } from '@/components/screens/OmsFiguresScreen';
import { Ltr } from '@/components/ui/Ltr';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { omsBooks, omsMovements } from '@/core/links/oms/figures';
import { formatDecimalString } from '@/core/money/format';
import { dayIn } from '@/core/rates/rates';
import { getSetting } from '@/core/settings/settings';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

// Clarity check. Seen first: رصيد المحفظة بنظام الطلبات، وتحته حركاتها سطر لكل حركة (شو، قديش، أي يوم) · Behind a tap: «أقدم». No filled button: this screen only reads.
export default async function OmsWalletPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('wallets.view');
  const { id } = await params;
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const [list, books, zone] = await Promise.all([omsMovements(db, id, one('after')), omsBooks(db), getSetting(db, 'timezone')]);
  const now = new Date();
  if (!list.ok) return <div className="page"><div className="page-head"><h1>محفظة بنظام الطلبات</h1></div><FiguresProblemCard problem={list.problem} /></div>;
  const { wallet, rows, next } = list.data;
  const w = books.ok ? books.data.wallets.find((x) => x.id === wallet.id) : undefined;
  const store = one('store');
  return (
    <div className="page">
      <div className="page-head">
        <h1><Ltr text={wallet.name} /></h1>
        <p>محفظة بنظام الطلبات · <bdi dir="ltr">{wallet.currency}</bdi></p>
      </div>
      <div className="tools"><Link className="chipbtn" href={figuresHref(store, 'wallets')}>كل المحافظ</Link></div>
      <ReadAt at={list.at} old={list.old} now={now} />
      {w && (
        <section className="card" aria-label="الرصيد">
          <dl className="kv">
            <div><dt>الرصيد الافتتاحي</dt><dd><bdi dir="ltr">{fig(w.opening)}</bdi></dd></div>
            <div><dt>دخل</dt><dd><bdi dir="ltr">{fig(w.in)}</bdi></dd></div>
            <div><dt>طلع</dt><dd><bdi dir="ltr">{fig(w.out)}</bdi></dd></div>
            <div><dt><b>الرصيد</b></dt><dd><b><bdi dir="ltr">{fig(w.balance)} {w.currency}</bdi></b></dd></div>
          </dl>
        </section>
      )}
      {rows.length === 0 ? (
        <div className="empty"><h2>ما في حركات</h2><p>هالمحفظة ما انكتب عليها شي بنظام الطلبات لسا.</p></div>
      ) : (
        <div className="card" role="list" aria-label="الحركات">
          {rows.map((m) => (
            <div key={m.id} className="mv-row" role="listitem" data-reversed={m.reversed || undefined}>
              <div className="mv-main">
                <span className="grow"><b><Ltr text={m.label} /></b><br /><small className="note"><bdi dir="ltr">{dayIn(zone, new Date(m.at))}</bdi></small></span>
                <b className={m.out ? 'mv-neg' : 'mv-pos'}><bdi dir="ltr">{m.out ? '-' : ''}{fig(m.amount)}</bdi></b>
              </div>
              {m.reversed && <span className="chip chip-warn">معكوسة</span>}
            </div>
          ))}
        </div>
      )}
      {next && <Link className="btn" href={`/money/oms-figures/wallets/${encodeURIComponent(wallet.id)}?${new URLSearchParams({ ...(store ? { store } : {}), after: next }).toString()}`}>أقدم</Link>}
    </div>
  );
}
