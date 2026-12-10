export type ExpenseCode = 'BAD_INPUT' | 'NOT_FOUND' | 'NOT_ALLOWED' | 'NO_RATE';

/** A refusal of the expenses rules. `message` is plain Arabic a screen shows as it is. */
export class ExpenseError extends Error {
  constructor(
    public readonly code: ExpenseCode,
    message: string
  ) {
    super(message);
    this.name = 'ExpenseError';
  }
}
