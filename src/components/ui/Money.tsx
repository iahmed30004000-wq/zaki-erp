import { formatDecimalString } from '@/core/money/format';

/** An amount held as a decimal string, shown with grouped Western digits. No floating point is involved. */
export function Money({ amount, currency, places = 2 }: { amount: string; currency?: string; places?: number }) {
  return (
    <span className="money">
      {formatDecimalString(amount, places)}
      {currency ? <small>{currency}</small> : null}
    </span>
  );
}
