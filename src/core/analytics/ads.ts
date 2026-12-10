/**
 * ADS PER PRODUCT (S17):  كلفة الطلب بالإعلان = المصروف المعتمد ÷ الطلبات المؤكدة (and ÷ المسلَّمة).
 * Only APPROVED spend counts — a pending day is in no figure. Orders are the order system's facts counted once per order and product.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import type { Period } from '../profit/real';
import { getSetting } from '../settings/settings';
import { itemExpenseShares, orderCounts } from './product-profit';
import type { Scope } from './scope';

type Client = PrismaClient | Prisma.TransactionClient;

export interface AdsRow {
  itemId: string;
  name: string;
  spend: string;
  confirmedOrders: number;
  deliveredOrders: number;
  perConfirmed: string | null;
  perDelivered: string | null;
  smallSample: boolean;
}

const per = (spend: Dec, n: number): string | null => (n > 0 ? fixed(spend.dividedBy(n), 3) : null);

export async function adsAnalysis(client: Client, p: Period, scope: Scope): Promise<{ rows: AdsRow[]; total: string; minSample: number }> {
  const minSample = await getSetting(client, 'analytics.minSample');
  const shares = await itemExpenseShares(client, p, scope);
  const counts = await orderCounts(client, p, scope);
  const ids = new Set<string>([...shares.entries()].filter(([, v]) => !v.ads.isZero()).map(([k]) => k));
  const names = new Map((await client.item.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  const rows: AdsRow[] = [...ids].map((itemId) => {
    const spend = shares.get(itemId)?.ads ?? ZERO;
    const c = counts.get(itemId) ?? { confirmed: 0, delivered: 0 };
    return {
      itemId,
      name: names.get(itemId) ?? '—',
      spend: fixed(spend, 3),
      confirmedOrders: c.confirmed,
      deliveredOrders: c.delivered,
      perConfirmed: per(spend, c.confirmed),
      perDelivered: per(spend, c.delivered),
      smallSample: c.confirmed < minSample,
    };
  });
  rows.sort((a, b) => D(b.spend).comparedTo(D(a.spend)));
  return { rows, total: fixed(rows.reduce((a, r) => a.plus(D(r.spend)), ZERO), 3), minSample };
}

export const ADS_FORMULA = [
  'كلفة الطلب المؤكد = صرف الإعلانات المعتمد على المنتج ÷ الطلبات المؤكدة اللي فيها المنتج.',
  'كلفة الطلب المسلَّم = نفس الصرف ÷ الطلبات اللي وصلت للزبون.',
  'الصرف اللي لسا بانتظار الاعتماد ما بيدخل بأي رقم.',
];
