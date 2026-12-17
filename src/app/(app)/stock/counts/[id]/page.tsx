import { notFound } from 'next/navigation';
import { CountPad } from '@/components/screens/CountPad';
import { CountReview } from '@/components/screens/CountReview';
import { requireAnyPermission } from '@/core/auth/guard';
import { sheetForApprover, sheetForCounter } from '@/core/counts/view';
import { db } from '@/core/db';
import { addItemAction, removeItemAction, approveAction, saveAction, submitAction, voidAction } from '../actions';

// Clarity check. Seen first: for the one who counts, one item with a number pad (and «التالي»); for the one who approves, only the differences and the one filled button «وافق وطبّق» · Behind a tap: the list of what she typed (to fix a figure), «صنف لقيته», the lines that matched, «ألغِ الورقة».
export default async function CountSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAnyPermission(['counts.count', 'counts.approve']);
  const { id } = await params;
  const canCount = me.permissions.has('counts.count');
  const canApprove = me.permissions.has('counts.approve');
  const counter = await sheetForCounter(db, id);
  if (!counter) notFound();
  // The counter's pad is drawn from the counter's shape only; the review (with the expected figures) is read only for someone who may approve.
  if (counter.status === 'OPEN' && canCount) {
    const items = await db.item.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
    return (
      <div className="page">
        <div className="page-head">
          <h1>{counter.warehouseName}</h1>
          <p><bdi dir="ltr" className="nw">{counter.number}</bdi> · {counter.modeLabel}</p>
        </div>
        <CountPad sheet={counter} items={items.map((i) => ({ id: i.id, label: i.name }))} save={saveAction} add={addItemAction} remove={removeItemAction} submit={submitAction} />
      </div>
    );
  }
  const review = canApprove ? await sheetForApprover(db, id, { withCost: me.permissions.has('costs.view'), userId: me.id }) : null;
  return (
    <div className="page">
      <div className="page-head">
        <h1>{counter.warehouseName}</h1>
        <p><bdi dir="ltr" className="nw">{counter.number}</bdi> · {counter.modeLabel} · {counter.statusLabel}</p>
      </div>
      {review ? (
        <CountReview review={review} canApprove={canApprove} approve={approveAction} voidIt={voidAction} />
      ) : (
        <div className="empty"><h2>{counter.status === 'SUBMITTED' ? 'بانتظار شخص ثاني' : counter.statusLabel}</h2><p>{counter.status === 'SUBMITTED' ? 'قدّمت الورقة، والموافقة عند شخص ثاني.' : 'هالورقة خلصت.'}</p></div>
      )}
    </div>
  );
}
