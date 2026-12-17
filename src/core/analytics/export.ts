/**
 * The CSV of an analytics tab (OPEN-MAP 1): the same rows the tab shows, in the same scope and period, as a text file a spreadsheet opens.
 * No customer field exists in any of these rows (ids, names of items, amounts). A cell that starts with = + - @ (or a tab) is written with a leading apostrophe so a spreadsheet never runs it as a formula;
 * the file starts with a byte-order mark so Excel reads the Arabic. Numbers stay as the strings the screen shows (never re-computed here).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Period } from '../profit/real';
import { adsAnalysis } from './ads';
import { stockAging } from './aging';
import { expensesAnalysis } from './expenses';
import { productProfit } from './product-profit';
import type { Scope } from './scope';
import { wasteAnalysis } from './waste';

type Client = PrismaClient | Prisma.TransactionClient;

export const EXPORT_TABS = ['products', 'expenses', 'ads', 'waste', 'stock'] as const;
export type ExportTab = (typeof EXPORT_TABS)[number];
export const isExportTab = (v: string): v is ExportTab => (EXPORT_TABS as readonly string[]).includes(v);

const cell = (v: string | number | null | undefined): string => {
  let t = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = `'${t}`; // a plain number, even a negative one, stays a number
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  return `\uFEFF${[headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

export async function analyticsCsv(client: Client, tab: ExportTab, p: Period, scope: Scope, today: string): Promise<{ filename: string; csv: string }> {
  switch (tab) {
    case 'products': {
      const { rows } = await productProfit(client, p, scope);
      return { filename: 'products', csv: toCsv(['المنتج', 'الدخل', 'الكلفة', 'الإعلانات', 'المصاريف', 'الربح', 'الهامش %', 'طلبات مؤكدة'], rows.map((r) => [r.name, r.income, r.cost, r.ads, r.expenses, r.profit, r.margin, r.confirmedOrders])) };
    }
    case 'expenses': {
      const { byType } = await expensesAnalysis(client, p, scope);
      return { filename: 'expenses', csv: toCsv(['النوع', 'المجموعة', 'المبلغ', 'العدد', 'الحصة %'], byType.map((r) => [r.name, r.group, r.amount, r.count, r.share])) };
    }
    case 'ads': {
      const { rows } = await adsAnalysis(client, p, scope);
      return { filename: 'ads', csv: toCsv(['المنتج', 'الصرف', 'طلبات مؤكدة', 'طلبات مسلّمة', 'كلفة الطلب المؤكد', 'كلفة الطلب المسلّم'], rows.map((r) => [r.name, r.spend, r.confirmedOrders, r.deliveredOrders, r.perConfirmed, r.perDelivered])) };
    }
    case 'waste': {
      const w = await wasteAnalysis(client, p, scope);
      return { filename: 'waste', csv: toCsv(['السبب', 'الخسارة', 'المعوَّض', 'غيره', 'العدد'], w.byReason.map((r) => [r.name, r.loss, r.compensated, r.other, r.count])) };
    }
    case 'stock': {
      const { valuation } = await stockAging(client, today, scope);
      return { filename: 'stock', csv: toCsv(['الصنف', 'الكمية', 'القيمة', 'كلفة الوحدة'], valuation.map((r) => [r.name, r.qty, r.value, r.unitCost])) };
    }
  }
}

/** The CSV of the stock moves list: the value column exists only when the person holds the cost key (the rows then carry it). */
export function movesCsv(rows: { day: string; label: string; itemName: string; variantLabel: string | null; warehouseName: string; batchNumber: string | null; qty: string; valueBase: string | null }[], withCost: boolean): string {
  const head = ['اليوم', 'الحركة', 'الصنف', 'اللون/المقاس', 'المخزن', 'الدفعة', 'الكمية', ...(withCost ? ['القيمة'] : [])];
  return toCsv(head, rows.map((m) => [m.day, m.label, m.itemName, m.variantLabel, m.warehouseName, m.batchNumber, m.qty, ...(withCost ? [m.valueBase] : [])]));
}
