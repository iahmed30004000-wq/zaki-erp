import { CapitalScreen } from '@/components/screens/CapitalScreen';
import { requirePermission } from '@/core/auth/guard';
import { capitalOf, explainCapital, ROW_DEFS, type RowKey } from '@/core/capital/capital';
import { drillOf } from '@/core/capital/drill';
import { changeSince } from '@/core/capital/snapshot';
import { db } from '@/core/db';
import { todayOf } from '@/core/rates/rates';
import { getSetting } from '@/core/settings/settings';

// Clarity check. Seen first: رأس المال كرقم كبير، وتحته ستّ صفوف (المحافظ · بضاعة جاهزة · مواد وإكسسوارات · قيد التجميع · بالطريق · المستحقات) وسطرين رماديين ما بينضافوا · Behind a tap: كل صف بيفتح صفوفه، «كيف انحسب؟»، والفلتر (بلد · مخزن). No filled button: this screen only reads.
export default async function CapitalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('capital.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const [countries, warehouses] = await Promise.all([
    db.country.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const countryId = countries.some((c) => c.id === one('country')) ? one('country') : '';
  const warehouseId = warehouses.some((w) => w.id === one('warehouse')) ? one('warehouse') : '';
  const filter = { ...(warehouseId ? { warehouseId } : countryId ? { countryId } : {}) };
  const open = ROW_DEFS.find((d) => d.key === one('open'))?.key as RowKey | undefined;
  const take = await getSetting(db, 'capital.drillTake');
  const more = Math.max(0, Number.parseInt(one('more') || '0', 10) || 0);
  const [cap, today, drill] = await Promise.all([
    capitalOf(db, filter),
    todayOf(db),
    open ? drillOf(db, open, filter, take, more) : Promise.resolve(null),
  ]);
  const change = !countryId && !warehouseId ? await changeSince(db, cap.total, today, 30) : null;
  return (
    <CapitalScreen
      cap={cap}
      steps={explainCapital(cap)}
      change={change}
      countries={countries}
      warehouses={warehouses}
      countryId={countryId}
      warehouseId={warehouseId}
      open={open ?? null}
      drill={drill}
      more={more}
      take={take}
    />
  );
}
