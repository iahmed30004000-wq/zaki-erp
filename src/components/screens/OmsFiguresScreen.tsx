import Link from 'next/link';
import type { ReactNode } from 'react';
import { Explain } from '@/components/ui/Explain';
import { Ltr } from '@/components/ui/Ltr';
import { formatDecimalString } from '@/core/money/format';
import { sinceWords } from '@/core/links/words';
import type { Books, FigWallet, FiguresProblem, StoreBooks, WalletsTotal } from '@/core/links/oms/figures';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;
const neg = (v: string) => /^-.*[1-9]/.test(v);
const amount = (v: string) => <b className={neg(v) ? 'neg' : undefined}>{ltr(fig(v))}</b>;

export const TABS = [
  { key: 'profit', label: 'الربح' },
  { key: 'wallets', label: 'المحافظ' },
  { key: 'partners', label: 'الشركاء' },
  { key: 'goods', label: 'البضاعة' },
] as const;
export type Tab = (typeof TABS)[number]['key'];

export const figuresHref = (storeId: string, tab: Tab) => `/money/oms-figures?${new URLSearchParams({ ...(storeId ? { store: storeId } : {}), tab }).toString()}`;

/** Why there is nothing to show, and the one thing that fixes it. */
const PROBLEMS: Record<FiguresProblem, { title: string; text: string; href?: string; action?: string }> = {
  NOT_LINKED: { title: 'نظام الطلبات مش مربوط', text: 'حط عنوانه ومفتاحه من شاشة «الأنظمة»، وبعدها بتظهر أرقامه هون.', href: '/links', action: 'افتح الأنظمة' },
  OLD_DOOR: { title: 'نظام الطلبات بدّه تحديث', text: 'النسخة الشغّالة هناك لسا ما بتعطي هالأرقام. انشر آخر نسخة من نظام الطلبات وارجع افتح الشاشة.' },
  KEY_LACKS: { title: 'المفتاح ما بيسمح بقراءة الأرقام', text: 'المفتاح الحالي انعمل قبل هالشاشة. بنظام الطلبات افتح «رموز الأنظمة» واعمل مفتاح جديد لـ«الإدارة العامة»، وبعدها حطه بشاشة «الأنظمة» هون.', href: '/links', action: 'افتح الأنظمة' },
  KEY_REFUSED: { title: 'نظام الطلبات رفض المفتاح', text: 'المفتاح خلصت مدته أو انوقف. اعمل مفتاح جديد من «رموز الأنظمة» بنظام الطلبات وحطه بشاشة «الأنظمة» هون.', href: '/links', action: 'افتح الأنظمة' },
  UNKNOWN_ID: { title: 'هاد الشي مش موجود بنظام الطلبات', text: 'يمكن انحذف هناك. ارجع لأول الشاشة واختار من جديد.', href: '/money/oms-figures', action: 'ارجع لأرقام نظام الطلبات' },
  NO_ANSWER: { title: 'نظام الطلبات ما رد', text: 'جرّب بعد دقيقة. ما ضاع شي: الأرقام محفوظة عنده.', href: '/money/oms-figures', action: 'جرّب مرة تانية' },
};

export function FiguresProblemCard({ problem }: { problem: FiguresProblem }) {
  const p = PROBLEMS[problem];
  return (
    <div className="empty" role="status">
      <h2>{p.title}</h2>
      <p>{p.text}</p>
      {p.href && <Link className="btn" href={p.href}>{p.action}</Link>}
    </div>
  );
}

/** When these figures were read; loud only when they are old because the order system does not answer. */
export function ReadAt({ at, old, now }: { at: Date; old: boolean; now: Date }) {
  const since = sinceWords(now.getTime() - at.getTime());
  return old
    ? <div className="needs-rate" role="status"><p>⚠️ نظام الطلبات ما رد هلق. هي آخر أرقام وصلت منه {since}.</p></div>
    : <p className="note">انقرت {since}. للقراءة بس: ما بتنضاف على رأس المال ولا على دفاتر الإدارة العامة.</p>;
}

export function FiguresHead({ books, storeId, tab, tabs }: { books: Books; storeId: string; tab: Tab; tabs: readonly Tab[] }) {
  return (
    <div className="tools">
      {books.stores.length > 1 && (
        <div className="chips tabs" role="group" aria-label="المتجر">
          {books.stores.map((s) => <Link key={s.id} className="chipbtn" aria-pressed={s.id === storeId} href={figuresHref(s.id, tab)}><Ltr text={s.name} /></Link>)}
        </div>
      )}
      <div className="chips tabs" role="group" aria-label="شو بدك تشوف">
        {TABS.filter((t) => tabs.includes(t.key)).map((t) => <Link key={t.key} className="chipbtn" aria-pressed={t.key === tab} href={figuresHref(storeId, t.key)}>{t.label}</Link>)}
      </div>
    </div>
  );
}

const Row = ({ title, note, value, href }: { title: ReactNode; note?: ReactNode; value: ReactNode; href?: string }) => {
  const inner = <><span className="grow"><b>{title}</b>{note ? <small className="note">{note}</small> : null}</span><span className="side-fig">{value}</span></>;
  return href ? <Link role="listitem" className="order-row" href={href}>{inner}</Link> : <div role="listitem" className="order-row">{inner}</div>;
};

/** المبيعات والمصاريف والربح: the whole since its first day, then month by month, then the expenses by type. */
export function ProfitTab({ b }: { b: StoreBooks }) {
  const cur = b.store.currency;
  const p = b.profit;
  return (
    <>
      <section className="card hero" aria-label="صافي الربح">
        <span className="note">صافي الربح · {b.since ? <>من {ltr(b.since)}</> : 'من البداية'}</span>
        <b className={neg(p.net) ? 'hero-fig neg' : 'hero-fig'}>{ltr(fig(p.net))} <small>{ltr(cur)}</small></b>
        <span className="hero-sub">
          <Explain
            steps={[
              `مبيعات الطلبات اللي وصلت للزبون: ${fig(p.revenue)}`,
              `ناقص كلفة بضاعتها: ${fig(p.goodsCost)}`,
              `ناقص أجرة الشحن: ${fig(p.shipping)}`,
              `ناقص العمولات: ${fig(p.commissions)}`,
              `ناقص المصاريف المسجّلة: ${fig(p.expenses)}`,
              `= ${fig(p.net)}. هاد حساب نظام الطلبات نفسه. «الربح الحقيقي» بالإدارة العامة حساب تاني، وبيبلّش من يوم ما ينشغل وضع الفلوس.`,
            ]}
          />
        </span>
      </section>
      <section className="card" aria-label="من شو انحسب">
        <dl className="kv">
          <div><dt>المبيعات</dt><dd>{amount(p.revenue)}</dd></div>
          <div><dt>كلفة البضاعة</dt><dd>{amount(p.goodsCost)}</dd></div>
          <div><dt>الشحن والعمولات</dt><dd>{ltr(fig(p.shipping))} + {ltr(fig(p.commissions))}</dd></div>
          <div><dt>المصاريف</dt><dd>{amount(p.expenses)}</dd></div>
          <div><dt>الطلبات كلها</dt><dd>{ltr(fig(`${b.orders.total}`))} · مؤكد {ltr(fig(`${b.orders.confirmed}`))} · وصل {ltr(fig(`${b.orders.delivered}`))}</dd></div>
        </dl>
      </section>
      {b.months.length > 0 && (
        <div className="order-list" role="list" aria-label="شهر بشهر">
          {[...b.months].reverse().map((m) => (
            <Row key={m.month} title={ltr(m.month)} note={<>مبيعات {ltr(fig(m.revenue))} · مصاريف {ltr(fig(m.expenses))} · وصل {ltr(fig(`${m.delivered}`))} طلب</>} value={amount(m.net)} />
          ))}
        </div>
      )}
      {b.expenseTypes.length > 0 && (
        <details className="card">
          <summary>المصاريف حسب النوع ({b.expenseTypes.length})</summary>
          <dl className="kv pt">
            {b.expenseTypes.map((t) => <div key={t.code}><dt><Ltr text={t.label} /> <small className="note">({t.count})</small></dt><dd>{amount(t.amount)}</dd></div>)}
          </dl>
        </details>
      )}
    </>
  );
}

const isZero = (v: string) => !/[1-9]/.test(v);

/** المحافظ: everything in today's rates, then a line per wallet that opens its movements. */
export function WalletsTab({ wallets, total, storeId }: { wallets: FigWallet[]; total: WalletsTotal; storeId: string }) {
  const shown = wallets.filter((w) => w.active || !isZero(w.balance));
  const rest = wallets.filter((w) => !shown.includes(w));
  const line = (w: FigWallet) => (
    <Row
      key={w.id}
      href={`/money/oms-figures/wallets/${encodeURIComponent(w.id)}?store=${encodeURIComponent(storeId)}`}
      title={<Ltr text={w.name} />}
      note={<>{w.movements} حركة{w.storeId ? '' : ' · بلا متجر'}{w.active ? '' : ' · موقوفة'}</>}
      value={<><b className={neg(w.balance) ? 'neg' : undefined}>{ltr(fig(w.balance))}</b><small className="note">{ltr(w.currency)}</small></>}
    />
  );
  const noRate = total.currencies.filter((c) => c.inBase === null && !isZero(c.amount));
  if (wallets.length === 0) return <div className="empty"><h2>ما في محافظ</h2><p>هالمتجر ما إله محافظ بنظام الطلبات.</p></div>;
  return (
    <>
      <section className="card hero" aria-label="مجموع المحافظ">
        <span className="note">مجموع المحافظ بأسعار اليوم</span>
        <b className={neg(total.total) ? 'hero-fig neg' : 'hero-fig'}>{ltr(fig(total.total))} <small>{ltr(total.base)}</small></b>
        <span className="hero-sub">
          <Explain steps={total.currencies.map((c) => (c.inBase === null ? `${fig(c.amount)} ${c.code}: ما إلها سعر اليوم، مش بالمجموع` : `${fig(c.amount)} ${c.code} = ${fig(c.inBase)} ${total.base}`))} />
        </span>
      </section>
      {noRate.length > 0 && <div className="needs-rate" role="status"><p>⚠️ مش بالمجموع لأن ما إلها سعر اليوم: {noRate.map((c, i) => <span key={c.code}>{i > 0 ? '، ' : ''}{ltr(`${fig(c.amount)} ${c.code}`)}</span>)}. حط السعر من «أسعار الصرف».</p></div>}
      <div className="order-list" role="list" aria-label="المحافظ">{shown.map(line)}</div>
      {rest.length > 0 && (
        <details className="card">
          <summary>محافظ موقوفة وفاضية ({rest.length})</summary>
          <div className="order-list pt" role="list" aria-label="محافظ موقوفة">{rest.map(line)}</div>
        </details>
      )}
    </>
  );
}

/** الشركاء: what each has drawn there, and his share as the order system cuts it. */
export function PartnersTab({ b }: { b: StoreBooks }) {
  const { partners } = b;
  const cur = b.store.currency;
  if (partners.rows.length === 0) return <div className="empty"><h2>ما في شركاء</h2><p>هالمتجر ما إله شركاء بنظام الطلبات.</p></div>;
  return (
    <>
      {!partners.split && <p className="note">النسب بنظام الطلبات مجموعها مش 100، فما في تقسيم للربح. السحوبات صحيحة.</p>}
      {partners.uncounted > 0 && <p className="note">في {partners.uncounted} سحب بلا قيمة بعملة المتجر، فمش محسوب هون.</p>}
      <div className="stack" role="list" aria-label="الشركاء">
        {partners.rows.map((p) => (
          <article key={p.id} className="card stack-sm" role="listitem" aria-label={p.name}>
            <div className="mv-main">
              <b className="grow"><Ltr text={p.name} /></b>
              <span className="chip">{ltr(fig(p.share))}٪</span>
              {!p.active && <span className="chip chip-warn">موقوف</span>}
            </div>
            <dl className="cols2">
              <div><dt className="note">سحب</dt><dd className="bigfig m0">{ltr(fig(p.draws))}</dd></div>
              <div><dt className="note">نصيبه من الربح</dt><dd className="bigfig m0">{p.entitlement === null ? '—' : ltr(fig(p.entitlement))}</dd></div>
            </dl>
            {p.balance !== null && <p className="note">إله بعد السحوبات: {amount(p.balance)} {ltr(cur)}</p>}
          </article>
        ))}
      </div>
    </>
  );
}

/** البضاعة: pieces and their cost, in the warehouse and on the road. */
export function GoodsTab({ b }: { b: StoreBooks }) {
  const g = b.goods;
  const cur = b.store.currency;
  return (
    <>
      <section className="card hero" aria-label="بضاعة على الطريق">
        <span className="note">بضاعة مع شركات الشحن، بسعر كلفتها</span>
        <b className="hero-fig">{ltr(fig(g.valueOnRoad))} <small>{ltr(cur)}</small></b>
        <span className="hero-sub"><span className="chip">{ltr(fig(`${g.onRoad}`))} قطعة على الطريق</span></span>
      </section>
      <section className="card" aria-label="بضاعة بالمخزن">
        <dl className="kv">
          <div><dt>بالمخزن</dt><dd>{ltr(fig(`${g.inWarehouse}`))} قطعة</dd></div>
          <div><dt>قيمتها بالكلفة</dt><dd>{amount(g.valueInWarehouse)} {ltr(cur)}</dd></div>
        </dl>
      </section>
      {g.rows.length === 0 ? (
        <div className="empty"><h2>ما في بضاعة</h2><p>هالمتجر ما عنده قطع بنظام الطلبات.</p></div>
      ) : (
        <div className="order-list" role="list" aria-label="المنتجات">
          {g.rows.map((r) => (
            <Row key={r.id} title={<Ltr text={r.name} />} note={<>على الطريق {ltr(fig(`${r.onRoad}`))} · محجوز {ltr(fig(`${r.reserved}`))} · كلفة القطعة {ltr(fig(r.cost))}</>} value={<><b>{ltr(fig(`${r.inWarehouse}`))}</b><small className="note">بالمخزن</small></>} />
          ))}
        </div>
      )}
    </>
  );
}
