/**
 * The accounts of the one ledger (02 §5.1). Strings, not a user-facing chart: the owner never sees these names, only the words the screens use.
 * `capital`: true = counted in capital; false = held outside it (goods at the courier); null = an income / expense / equity account.
 */
export const ACCOUNTS = {
  WALLET: { label: 'محفظة', capital: true },
  STOCK_MATERIALS: { label: 'مخزون مواد', capital: true },
  STOCK_FINISHED: { label: 'مخزون جاهز', capital: true },
  WIP: { label: 'قيد التجميع', capital: true },
  TRANSIT: { label: 'بالطريق', capital: true },
  RECEIVABLE_COURIER: { label: 'مستحق على شركة الشحن', capital: true },
  RECEIVABLE_COMPENSATION: { label: 'مستحق تعويض', capital: true },
  SHIPPED_OUT: { label: 'مشحون', capital: false },
  INCOME_SALES: { label: 'إيراد مبيعات', capital: null },
  INCOME_OTHER: { label: 'إيراد ثاني', capital: null },
  COGS: { label: 'كلفة المبيع', capital: null },
  EXPENSE: { label: 'مصروف', capital: null },
  LOSS_DAMAGE: { label: 'خسارة وتلف', capital: null },
  FX_DIFF: { label: 'فرق صرف', capital: null },
  EQUITY_OPENING: { label: 'رصيد افتتاحي', capital: null },
  EQUITY_PARTNER: { label: 'حساب الشريك', capital: null },
} as const;

export type AccountCode = keyof typeof ACCOUNTS;
export const ACCOUNT_CODES = Object.keys(ACCOUNTS) as AccountCode[];
export const isAccount = (v: string): v is AccountCode => Object.prototype.hasOwnProperty.call(ACCOUNTS, v);
