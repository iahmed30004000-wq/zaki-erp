export type LedgerCode =
  | 'RATE_REQUIRED'
  | 'UNRATED'
  | 'UNBALANCED'
  | 'BAD_AMOUNT'
  | 'BAD_RATE'
  | 'BAD_ACCOUNT'
  | 'BAD_ENTRY'
  | 'NOT_FOUND'
  | 'CANNOT_REVERSE_A_REVERSAL';

/** A refusal of the ledger. `message` is plain Arabic a screen can show as it is. */
export class LedgerError extends Error {
  constructor(
    public readonly code: LedgerCode,
    message: string,
    public readonly detail?: Record<string, string>
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}
