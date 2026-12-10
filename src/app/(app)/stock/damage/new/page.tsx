import { NewDamage } from '@/components/screens/NewDamage';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { choicesAction, requestAction } from '../actions';

// Clarity check. Seen first: «شو صار بالبضاعة؟» with four big choices, then the one thing it was (a list of what is free), how many, and why; «ابعت للاعتماد» is the one filled button · Behind a tap: the warehouse (when there is more than one), the colour or size, which component, the note.
export default async function NewDamagePage() {
  await requirePermission('damage.request');
  const [warehouses, reasons] = await Promise.all([
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.damageReason.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, needsNote: true } }),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>بلّغ عن إتلاف</h1>
        <p>القطع بتنحجز وما حدا بيقدر يسحبها لحد ما شخص ثاني يعتمد. ما بيتغير شي بالأرقام قبل الاعتماد.</p>
      </div>
      <NewDamage warehouses={warehouses.map((w) => ({ id: w.id, label: w.name }))} reasons={reasons.map((r) => ({ id: r.id, label: r.name, needsNote: r.needsNote }))} choices={choicesAction} action={requestAction} />
    </div>
  );
}
