export type PartnerCode = 'BAD_INPUT' | 'NOT_FOUND' | 'NOT_ALLOWED' | 'SHARES';

/** A refusal of the partners rules. `message` is plain Arabic a screen shows as it is. */
export class PartnerError extends Error {
  constructor(
    public readonly code: PartnerCode,
    message: string
  ) {
    super(message);
    this.name = 'PartnerError';
  }
}
