import { AnalyticsFrame } from '@/components/screens/AnalyticsFrame';
import { WasteTab } from '@/components/screens/AnalyticsTabs';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { wasteAnalysis } from '@/core/analytics/waste';
import { loadFrame } from '../_load';

// Clarity check. Seen first: جملة بتقول كم خسرنا ومن شو، وأشرطة للخسارة حسب السبب · Behind a tap: the table and the formula (المعادلة)، the level chip (الكل · بلد · متجر · مخزن) and the period. No filled button (reads only).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('analytics.view');
  const f = await loadFrame(await searchParams);
  const data = await wasteAnalysis(db, f.period, f.scope);
  return (
    <AnalyticsFrame tab="waste" level={f.level} periodKey={f.periodKey} scopeLabel={f.scope.label} choices={f.choices}>
      <WasteTab data={data} />
    </AnalyticsFrame>
  );
}
