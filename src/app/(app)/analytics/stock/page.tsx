import { AnalyticsFrame } from '@/components/screens/AnalyticsFrame';
import { StockTab } from '@/components/screens/AnalyticsTabs';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { assemblyUse, stockAging } from '@/core/analytics/aging';
import { loadFrame } from '../_load';

// Clarity check. Seen first: جملة بتقول كم من قيمة المخزون عمره أكتر من آخر شريحة، وأشرطة لقيمة كل شريحة عمر · Behind a tap: the table and the formula (المعادلة)، the level chip (الكل · بلد · متجر · مخزن) and the period. No filled button (reads only).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('analytics.view');
  const f = await loadFrame(await searchParams);
  const [aging, use] = await Promise.all([stockAging(db, f.today, f.scope), assemblyUse(db, f.period, f.scope)]);
  return (
    <AnalyticsFrame tab="stock" level={f.level} periodKey={f.periodKey} scopeLabel={f.scope.label} choices={f.choices}>
      <StockTab aging={aging} use={use} />
    </AnalyticsFrame>
  );
}
