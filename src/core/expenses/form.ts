/** The expense form's fields as the service takes them, shared by the expense screen and the draft of an approved request. */
import type { NewExpense } from './expenses';
import { ExpenseError } from './errors';
import { LedgerError } from '../ledger/errors';
import { WalletError } from '../wallets/errors';

export const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** A refusal of the expense, wallet or ledger rules is a sentence for the person; anything else is a real fault and surfaces as one. */
export function sentence(e: unknown): string | null {
  return e instanceof ExpenseError || e instanceof WalletError || e instanceof LedgerError ? e.message : null;
}

/** PERCENT fields are named `pct:<childId>`. */
export function readExpense(fd: FormData): NewExpense {
  const percents: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith('pct:')) percents[k.slice(4)] = String(v);
  return {
    expenseTypeId: text(fd, 'expenseTypeId'),
    amount: text(fd, 'amount'),
    walletId: text(fd, 'walletId'),
    commission: text(fd, 'commission'),
    level: text(fd, 'level'),
    countryId: text(fd, 'countryId') || null,
    warehouseId: text(fd, 'warehouseId') || null,
    storeId: text(fd, 'storeId') || null,
    itemId: text(fd, 'itemId') || null,
    method: text(fd, 'method') || 'EQUAL',
    percents,
    day: text(fd, 'day'),
    note: text(fd, 'note'),
  };
}
