import { redirect } from 'next/navigation';
import { requirePermission } from '@/core/auth/guard';

// Clarity check. Seen first: nothing — this address only sends the person to the first tab (المنتجات) · Behind a tap: the five tabs, the level chip and the period, on every tab.
export default async function AnalyticsPage() {
  await requirePermission('analytics.view');
  redirect('/analytics/products');
}
