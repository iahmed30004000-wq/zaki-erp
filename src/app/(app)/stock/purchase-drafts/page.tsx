import Link from 'next/link';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { cancelDraftAction } from './actions';

const LABEL: Record<string, string> = { DRAFT: 'مفتوحة', RECEIVED: 'انستلمت', CANCELLED: 'ملغية' };

// Clarity check. Seen first: كل مسودة شراء بسطر (الصنف، المخزن، الكمية) · Behind a tap: «افتح الاستلام» (بيعبّي الصنف والمخزن والكمية) و«ألغِ».
export default async function PurchaseDraftsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('batches.receive');
  const all = (await searchParams).all === '1';
  const drafts = await db.purchaseDraft.findMany({ where: all ? {} : { status: 'DRAFT' }, orderBy: { createdAt: 'desc' }, take: 200 });
  const [items, whs] = await Promise.all([
    db.item.findMany({ where: { id: { in: [...new Set(drafts.map((d) => d.itemId))] } }, select: { id: true, name: true } }),
    db.warehouse.findMany({ where: { id: { in: [...new Set(drafts.map((d) => d.warehouseId))] } }, select: { id: true, name: true } }),
  ]);
  const im = new Map(items.map((i) => [i.id, i.name])), wm = new Map(whs.map((w) => [w.id, w.name]));
  return (
    <div className="page">
      <div className="page-head">
        <h1>مسودات الشراء</h1>
        <p>تذكيرات بالشراء (من المساعد أو من فريقك). ما بتسجّل دفعة: لما توصل البضاعة افتح الاستلام منها.</p>
      </div>
      <div className="chips" role="group" aria-label="العرض">
        <Link className="chipbtn" aria-pressed={!all} href="/stock/purchase-drafts">المفتوحة</Link>
        <Link className="chipbtn" aria-pressed={all} href="/stock/purchase-drafts?all=1">الكل</Link>
      </div>
      {drafts.length === 0 ? (
        <div className="empty"><h2>ما في مسودات</h2><p>لما المساعد يقترح شراء وتوافق، بتظهر هون.</p></div>
      ) : (
        <div className="order-list" role="list" aria-label="المسودات">
          {drafts.map((d) => (
            <div key={d.id} role="listitem" className="order-row">
              <span className="grow"><b>{im.get(d.itemId) ?? 'صنف'}</b><small className="note">{wm.get(d.warehouseId) ?? 'مخزن'} · <bdi dir="ltr" className="nw">{d.number}</bdi> · {d.createdAt.toISOString().slice(0, 10)}</small></span>
              <span className="side-fig">
                <b><bdi dir="ltr">{d.qty.toString().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}</bdi></b>
                {d.status === 'DRAFT' ? (
                  <span style={{ display: 'flex', gap: 8 }}>
                    <Link className="btn" href={`/stock/receive?draft=${d.id}`}>افتح الاستلام</Link>
                    <form action={cancelDraftAction.bind(null, d.id)}><button className="btn btn-ghost" type="submit">ألغِ</button></form>
                  </span>
                ) : <span className="chip chip-dot">{LABEL[d.status] ?? d.status}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
