export type WalletCode =
  | 'BAD_INPUT'
  | 'NOT_FOUND'
  | 'STOPPED'
  | 'HAS_BALANCE'
  | 'ALREADY_COUNTED'
  | 'HAS_MOVEMENTS'
  | 'BOTH_TYPED'
  | 'SEGREGATION_OF_DUTIES'
  | 'ALREADY_DONE'
  | 'NOT_ALLOWED';

/** A refusal of the wallets rules. `message` is plain Arabic a screen shows as it is. */
export class WalletError extends Error {
  constructor(
    public readonly code: WalletCode,
    message: string
  ) {
    super(message);
    this.name = 'WalletError';
  }
}
