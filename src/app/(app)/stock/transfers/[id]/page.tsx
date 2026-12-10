import { notFound } from 'next/navigation';
import { TransferScreen } from '@/components/screens/TransferScreen';
import { requireAnyPermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { transferView } from '@/core/transfers/view';
import { cancelAction, costAction, receiveAction, sendAction } from '../actions';

// Clarity check. Seen first: from → to with the state and the pieces, the card of the items (and «قبل / بعد» once it arrived), and one filled button — «أرسل» on a draft, «استلمت» on the road · Behind a tap: the costs and «أضف كلفة»; the count sheet (names and number fields only: the receiver is never shown what was sent); «ألغِ النقل».
export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAnyPermission(['transfers.send', 'transfers.receive']);
  const { id } = await params;
  const canPay = me.permissions.has('batches.add_cost');
  const seeCost = me.permissions.has('costs.view');
  const view = await transferView(db, id, { withCost: seeCost, canSeeSent: me.permissions.has('transfers.send') });
  if (!view) notFound();
  const wallets = canPay ? await db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : [];
  return (
    <div className="page">
      <div className="page-head">
        <h1>نقل <bdi dir="ltr">{view.number}</bdi></h1>
        <p>{view.fromName} ← {view.toName}</p>
      </div>
      <TransferScreen
        view={view}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        can={{ send: me.permissions.has('transfers.send'), receive: me.permissions.has('transfers.receive'), cost: canPay, seeCost }}
        send={sendAction.bind(null, id)}
        receive={receiveAction.bind(null, id)}
        addCost={costAction.bind(null, id)}
        cancel={cancelAction.bind(null, id)}
      />
    </div>
  );
}
