import { abs, dec, Decimal, quantizeDown, ZERO, type Amount } from './money.js';

/**
 * Trading fee engine.
 *
 * Fees are always `notional * rate`, charged in the quote asset and quantized
 * *down* to the quote asset precision so a user is never overcharged by a
 * rounding cent. Maker rates may be negative (rebate), which credits the user
 * and is reflected as a negative fee everywhere downstream.
 */

export const DEFAULT_TAKER_BPS = new Decimal(10); // 0.10%
export const DEFAULT_MAKER_BPS = new Decimal(2); // 0.02%
export const MAX_FEE_BPS = new Decimal(200); // 2.00% sanity ceiling

export interface FeeTier {
  readonly level: number;
  readonly makerBps: Decimal;
  readonly takerBps: Decimal;
  /** 30d quote volume that unlocks this tier. */
  readonly volumeThreshold: Decimal;
}

/** Seeded VIP ladder, ascending. Tier overrides per pair are applied on top. */
export const DEFAULT_FEE_TIERS: readonly FeeTier[] = [
  { level: 0, makerBps: new Decimal(2), takerBps: new Decimal(10), volumeThreshold: ZERO },
  { level: 1, makerBps: new Decimal(1.6), takerBps: new Decimal(8), volumeThreshold: dec(100_000) },
  { level: 2, makerBps: new Decimal(1.2), takerBps: new Decimal(7), volumeThreshold: dec(500_000) },
  { level: 3, makerBps: new Decimal(0.8), takerBps: new Decimal(6), volumeThreshold: dec(2_000_000) },
  { level: 4, makerBps: new Decimal(0.4), takerBps: new Decimal(5), volumeThreshold: dec(10_000_000) },
  { level: 5, makerBps: new Decimal(0), takerBps: new Decimal(4), volumeThreshold: dec(50_000_000) },
  { level: 6, makerBps: new Decimal(-0.5), takerBps: new Decimal(3.5), volumeThreshold: dec(250_000_000) },
  { level: 7, makerBps: new Decimal(-1), takerBps: new Decimal(3), volumeThreshold: dec(1_000_000_000) },
];

export interface FeeRate {
  readonly makerBps: Decimal;
  readonly takerBps: Decimal;
}

export class FeeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeeError';
  }
}

/** Resolve the rate for a user's VIP level with optional per-pair override. */
export function resolveFeeRate(
  level: number,
  override?: Partial<FeeRate> | null,
  tiers: readonly FeeTier[] = DEFAULT_FEE_TIERS,
): FeeRate {
  const tier = tiers.find((candidate) => candidate.level === level) ?? tiers[0];
  if (!tier) throw new FeeError('Fee tier table is empty');
  const rate: FeeRate = {
    makerBps: override?.makerBps ?? tier.makerBps,
    takerBps: override?.takerBps ?? tier.takerBps,
  };
  validateRate(rate);
  return rate;
}

/** Highest tier unlocked by trailing 30 day volume. */
export function tierForVolume(volume: Amount, tiers: readonly FeeTier[] = DEFAULT_FEE_TIERS): FeeTier {
  let resolved = tiers[0];
  if (!resolved) throw new FeeError('Fee tier table is empty');
  for (const tier of tiers) {
    if (volume.greaterThanOrEqualTo(tier.volumeThreshold)) resolved = tier;
  }
  return resolved;
}

/**
 * Fee for a fill. Returns a signed amount: positive = charged to the user,
 * negative = maker rebate paid to the user.
 */
export function computeFee(
  notional: Amount,
  rateBps: Decimal,
  quoteDecimals: number,
): Decimal {
  if (notional.isNegative()) throw new FeeError('Notional must be positive');
  if (abs(rateBps).greaterThan(MAX_FEE_BPS)) {
    throw new FeeError(`Fee rate ${rateBps.toString()} bps exceeds ceiling`);
  }
  const raw = notional.mul(rateBps).div(10_000);
  if (raw.isZero()) return ZERO;
  // Rebates round toward zero as well, so the house keeps the sub-unit dust.
  return quantizeDown(raw, quoteDecimals);
}

export interface FeeBreakdown {
  readonly notional: Decimal;
  readonly rateBps: Decimal;
  readonly fee: Decimal;
  readonly total: Decimal;
  readonly isRebate: boolean;
}

export function describeFee(
  price: Amount,
  quantity: Amount,
  rateBps: Decimal,
  quoteDecimals: number,
): FeeBreakdown {
  const notional = price.mul(quantity);
  const fee = computeFee(notional, rateBps, quoteDecimals);
  return {
    notional,
    rateBps,
    fee,
    total: notional.plus(fee),
    isRebate: fee.isNegative(),
  };
}

/** Effective user-to-user rate after any pair level rebate share. */
export function blendedRate(makerShare: Decimal, takerShare: Decimal): Decimal {
  return makerShare.mul(takerShare);
}

function validateRate(rate: FeeRate): void {
  for (const [name, value] of [
    ['maker', rate.makerBps],
    ['taker', rate.takerBps],
  ] as const) {
    if (abs(value).greaterThan(MAX_FEE_BPS)) {
      throw new FeeError(`${name} fee ${value.toString()} bps exceeds ceiling`);
    }
  }
  if (rate.takerBps.lessThan(0)) throw new FeeError('Taker rate cannot be a rebate');
}
