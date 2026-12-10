import { AnalyticsFrame } from '@/components/screens/AnalyticsFrame';
import { ProductsTab } from '@/components/screens/AnalyticsTabs';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { productProfit } from '@/core/analytics/product-profit';
import { loadFrame } from '../_load';

// Clarity check. Seen first: جملة تقول أربح منتج وأخسره، وعمود أشرطة لربح كل منتج · Behind a tap: the table and the formula (المعادلة)، the level chip (الكل · بلد · متجر · مخزن) and the period. No filled button (reads only).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('analytics.view');
  const f = await loadFrame(await searchParams);
  const data = await productProfit(db, f.period, f.scope);
  return (
    <AnalyticsFrame tab="products" level={f.level} periodKey={f.periodKey} scopeLabel={f.scope.label} choices={f.choices}>
      <ProductsTab data={data} />
    </AnalyticsFrame>
  );
}
