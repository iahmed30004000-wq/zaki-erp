/** The words of wallets (02 §4.0, 04-ui.md). Codes are structure; the labels are what a screen says. */
export const WALLET_KINDS = ['CASH', 'BANK', 'EWALLET', 'CRYPTO', 'AD_ACCOUNT'] as const;
export type WalletKind = (typeof WALLET_KINDS)[number];
export const KIND_LABEL: Record<WalletKind, string> = {
  CASH: 'نقد',
  BANK: 'بنك',
  EWALLET: 'محفظة إلكترونية',
  CRYPTO: 'عملة رقمية',
  AD_ACCOUNT: 'حساب إعلانات',
};

/**
 * What a hand-made movement can be. `OTHER_IN` is the only one S05 opens; the expense and the partner's draw are written by their own
 * screens (S06, S07) through their own documents, and they land on the same wallet lines.
 */
export const MOVE_TYPES = {
  OTHER_IN: { direction: 'IN', label: 'داخل آخر', docType: 'WALLET_IN', counter: 'INCOME_OTHER' },
} as const;
export type MoveType = keyof typeof MOVE_TYPES;
export const isMoveType = (v: string): v is MoveType => Object.prototype.hasOwnProperty.call(MOVE_TYPES, v);

/** What a ledger entry that touches a wallet is called on the wallet's page. */
export function docLabel(docType: string, net: 'IN' | 'OUT'): string {
  switch (docType) {
    case 'WALLET_IN': return 'داخل آخر';
    case 'WALLET_OPENING': return 'رصيد افتتاحي';
    case 'WALLET_TRANSFER': return net === 'IN' ? 'تحويل داخل' : 'تحويل طالع';
    case 'EXPENSE': return 'مصروف';
    case 'PARTNER_DRAW': return 'سحب شريك';
    case 'PARTNER_INJECTION': return 'إيداع شريك';
    case 'STATEMENT': return 'تحصيل طلبات';
    case 'RECEIVABLE': return net === 'IN' ? 'مستحق انقبض' : 'سدّ مستحق علينا';
    case 'REVERSAL': return 'عكس';
    default: return 'حركة';
  }
}

/** The documents a hand «عكس» may undo from the wallet's page. A transfer is undone from its own list; an opening count is never undone. */
export const REVERSIBLE_DOCS = ['WALLET_IN'] as const;
