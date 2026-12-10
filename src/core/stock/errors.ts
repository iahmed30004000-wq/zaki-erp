export type StockCode = 'BAD_INPUT' | 'NOT_FOUND' | 'NOT_ALLOWED' | 'NOT_ENOUGH' | 'VARIANTS' | 'NO_PROOF';

/** A refusal of the stock rules. `message` is plain Arabic a screen shows as it is. */
export class StockError extends Error {
  constructor(
    public readonly code: StockCode,
    message: string
  ) {
    super(message);
    this.name = 'StockError';
  }
}
