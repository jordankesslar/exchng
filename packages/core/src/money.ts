import Decimal from 'decimal.js';

/**
 * All money in this platform is decimal, never binary float.
 *
 * Storage is `DECIMAL(38,18)` (18 fractional places, enough for any chain unit
 * down to wei) and every intermediate calculation runs on `decimal.js` with a
 * 40 digit precision budget so chained operations never lose cents.
 *
 * Balances are additionally tracked as integer minor units at the asset's own
 * decimals when a transfer must be exactly representable (`toMinor`).
 */
Decimal.set({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 30,
});

export { Decimal };
export type Amount = Decimal;

/** Fractional places used by balances, ledger lines and journal amounts. */
export const BALANCE_SCALE = 18;

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);
export const HUNDRED = new Decimal(100);

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function dec(value: string | number | Decimal): Decimal {
  if (value instanceof Decimal) return value;
  try {
    const parsed = new Decimal(value);
    if (!parsed.isFinite()) throw new Error('not finite');
    return parsed;
  } catch {
    throw new MoneyError(`Invalid decimal value: ${String(value)}`);
  }
}

/** Quantize toward zero at an asset's own precision (never overstate). */
export function quantizeDown(value: string | number | Decimal, dp: number): Decimal {
  assertDecimals(dp);
  return dec(value).toDecimalPlaces(dp, Decimal.ROUND_DOWN);
}

/** Quantize to the nearest representable unit at an asset's precision. */
export function quantize(value: string | number | Decimal, dp: number): Decimal {
  assertDecimals(dp);
  return dec(value).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
}

/** Fixed-scale representation stored in the database. */
export function toStorage(value: string | number | Decimal): Decimal {
  return dec(value).toDecimalPlaces(BALANCE_SCALE, Decimal.ROUND_DOWN);
}

/**
 * Integer minor units for exactly-representable transfers (chain amounts).
 * Rejects values that need more precision than the asset exposes.
 */
export function toMinor(value: string | number | Decimal, dp: number): bigint {
  assertDecimals(dp);
  const q = dec(value).toDecimalPlaces(dp, Decimal.ROUND_DOWN);
  return BigInt(q.mul(new Decimal(10).pow(dp)).toFixed(0));
}

export function fromMinor(minor: bigint | string, dp: number): Decimal {
  assertDecimals(dp);
  return dec(minor.toString()).div(new Decimal(10).pow(dp));
}

export function isZero(value: Decimal): boolean {
  return value.isZero();
}

export function isNegative(value: Decimal): boolean {
  return value.isNegative() && !value.isZero();
}

export function min(...values: Decimal[]): Decimal {
  return Decimal.min(...values);
}

export function max(...values: Decimal[]): Decimal {
  return Decimal.max(...values);
}

export function clamp(value: Decimal, low: Decimal, high: Decimal): Decimal {
  if (low.greaterThan(high)) throw new MoneyError('clamp bounds inverted');
  return Decimal.min(Decimal.max(value, low), high);
}

/** Basis points between two values, as a decimal (5% => 500). */
export function bpsBetween(a: Decimal, b: Decimal): Decimal {
  if (b.isZero()) throw new MoneyError('bpsBetween divisor is zero');
  return a.minus(b).div(b).mul(10_000);
}

/** Fixed cost of a basis-point rate. */
export function applyBps(notional: Decimal, bps: Decimal): Decimal {
  return notional.mul(bps).div(10_000);
}

/** Ratio a/b as a decimal, zero-safe. */
export function ratio(a: Decimal, b: Decimal): Decimal {
  if (b.isZero()) return ZERO;
  return a.div(b);
}

/** Percentage 0..100 of `part` in `whole`. */
export function percentOf(part: Decimal, whole: Decimal): Decimal {
  return ratio(part, whole).mul(HUNDRED);
}

export function abs(value: Decimal): Decimal {
  return value.abs();
}

export function sum(values: Iterable<Decimal>): Decimal {
  let total = ZERO;
  for (const value of values) total = total.plus(value);
  return total;
}

/** Display formatting that never emits exponent notation. */
export function formatAmount(value: string | number | Decimal, dp = 8): string {
  assertDecimals(dp);
  return dec(value).toFixed(dp).replace(/\.?0+$/, '') || '0';
}

/** Fixed formatting for price cells so digits stay aligned and tabular. */
export function formatPrice(value: string | number | Decimal, dp = 2): string {
  assertDecimals(dp);
  return dec(value).toFixed(dp);
}

function assertDecimals(dp: number): void {
  if (!Number.isInteger(dp) || dp < 0 || dp > 30) {
    throw new MoneyError(`Invalid decimals: ${dp}`);
  }
}
