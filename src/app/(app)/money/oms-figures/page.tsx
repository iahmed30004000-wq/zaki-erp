import { FiguresHead, FiguresProblemCard, GoodsTab, PartnersTab, ProfitTab, ReadAt, TABS, type Tab, WalletsTab } from '@/components/screens/OmsFiguresScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { omsBooks, omsStoreBooks, walletsTotal } from '@/core/links/oms/figures';
import { todayOf } from '@/core/rates/rates';

/** What each tab shows is another screen's business here too, so it asks that screen's key. */
const KEY: Record<Tab, string> = { profit: 'profit.view', wallets: 'wallets.view', partners: 'partners.draw', goods: 'capital.view' };

// Clarity check. Seen first: صافي ربح المتجر بنظام الطلبات كرقم كبير، وتحته من شو انحسب وشهر بشهر · Behind a tap: المحافظ (وكل محفظة بتفتح حركاتها)، الشركاء، البضاعة، المصاريف حسب النوع، و«كيف انحسب؟». No filled button: this screen only reads, and nothing on it is booked here.
export default async function OmsFiguresPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('profit.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const tabs = TABS.map((t) => t.key).filter((t) => me.permissions.has(KEY[t]));
  const tab: Tab = tabs.find((t) => t === one('tab')) ?? 'profit';
  const books = await omsBooks(db);
  const now = new Date();
  const head = (
    <div className="page-head">
      <h1>أرقام نظام الطلبات</h1>
      <p>نفس الأرقام اللي بتشوفها بنظام الطلبات، مباشرة من عنده.</p>
    </div>
  );
  if (!books.ok) return <div className="page">{head}<FiguresProblemCard problem={books.problem} /></div>;
  const store = books.data.stores.find((s) => s.id === one('store')) ?? books.data.stores[0];
  if (!store) return <div className="page">{head}<div className="empty"><h2>ما في متاجر</h2><p>أول ما تضيف متجر بنظام الطلبات بتظهر أرقامه هون.</p></div></div>;

  // a wallet with no store belongs to the whole business: it shows with every store
  const wallets = books.data.wallets.filter((w) => w.storeId === store.id || w.storeId === null);
  const [total, figures] = await Promise.all([
    tab === 'wallets' ? todayOf(db).then((day) => walletsTotal(db, wallets, day)) : null,
    tab === 'wallets' ? null : omsStoreBooks(db, store.id),
  ]);
  const read = figures?.ok ? figures : books;
  return (
    <div className="page">
      {head}
      <FiguresHead books={books.data} storeId={store.id} tab={tab} tabs={tabs} />
      {figures && !figures.ok ? <FiguresProblemCard problem={figures.problem} /> : (
        <>
          <ReadAt at={read.at} old={read.old} now={now} />
          {total && <WalletsTab wallets={wallets} total={total} storeId={store.id} />}
          {figures?.ok && tab === 'profit' && <ProfitTab b={figures.data} />}
          {figures?.ok && tab === 'partners' && <PartnersTab b={figures.data} />}
          {figures?.ok && tab === 'goods' && <GoodsTab b={figures.data} />}
        </>
      )}
    </div>
  );
}
