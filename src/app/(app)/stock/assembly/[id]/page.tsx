import { notFound } from 'next/navigation';
import { OrderScreen } from '@/components/screens/OrderScreen';
import { orderView } from '@/core/assembly/view';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { todayOf } from '@/core/rates/rates';
import { brokeAction, cancelAction, componentsAction, costAction, dismissOfferAction, finishAction, reverseCostAction, linkUseAction, previewFinishAction, previewPullAction, pullMoreAction, returnAction, saveRecipeAction } from '../actions';

// Clarity check. Seen first: «قيمة اللي انسحب لهلّق» (or the unit cost when it is done) and the one filled button «جاهز»; three lines under it: المواد المسحوبة · التكاليف · الناتج · Behind a tap: each line's rows and the lots a material came from; «اسحب كمان», «رجّع» and «انكسر منه» (a broken component, for the second hand) in the first line; «أضف كلفة» in the second; «جاهز» opens one field, «كم قطعة طلعت؟».
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission('assembly.open');
  const { id } = await params;
  const seeCost = me.permissions.has('costs.view');
  const order = await orderView(db, id, seeCost);
  if (!order) notFound();
  const canCost = me.permissions.has('batches.add_cost');
  const canBreak = me.permissions.has('damage.request') && order.status === 'OPEN';
  const [wallets, today, reasons] = await Promise.all([
    canCost ? db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : Promise.resolve([]),
    todayOf(db),
    canBreak ? db.damageReason.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, needsNote: true } }) : Promise.resolve([]),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>{order.productName}</h1>
        <p><bdi dir="ltr">{order.number}</bdi> · {order.warehouseName}</p>
      </div>
      <OrderScreen
        order={order}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        today={today}
        reasons={reasons.map((r) => ({ id: r.id, label: r.name, needsNote: r.needsNote }))}
        broke={brokeAction.bind(null, id)}
        can={{ broke: canBreak, pull: me.permissions.has('assembly.pull'), cost: canCost, finish: me.permissions.has('assembly.finish'), open: true, link: me.permissions.has('items.manage'), recipe: me.permissions.has('items.manage'), seeCost }}
        components={componentsAction}
        preview={previewPullAction}
        previewFinish={previewFinishAction}
        link={linkUseAction}
        pullMore={pullMoreAction.bind(null, id)}
        giveBack={returnAction.bind(null, id)}
        addCost={costAction.bind(null, id)}
        reverseCost={reverseCostAction.bind(null, id)}
        finish={finishAction.bind(null, id)}
        cancel={cancelAction.bind(null, id)}
        saveRecipe={saveRecipeAction.bind(null, id)}
        dismissOffer={dismissOfferAction.bind(null, id)}
      />
    </div>
  );
}
