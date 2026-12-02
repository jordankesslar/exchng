import { dec, Decimal, quantizeDown, ZERO, type Amount } from './money.js';
import type { Side } from './orderbook.js';

/**
 * Perpetual margin math, decimal throughout.
 *
 * Longs profit when price rises, shorts when it falls. Liquidation price is
 * solved from isolated margin plus the maintenance requirement so a position
 * is closed exactly when equity can no longer cover maintenance.
 */

export const MAX_LEVERAGE = new Decimal(125);
export const DEFAULT_MMR_BPS = new Decimal(50); // 0.50% maintenance margin
export const MAX_FUNDING_BPS = new Decimal(100); // 1% per interval ceiling

export class MarginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarginError';
  }
}

export interface MarginInput {
  readonly side: Side;
  readonly entryPrice: Amount;
  readonly qty: Amount;
  readonly leverage: Amount;
  readonly mmrBps?: Amount;
}

export function notional(price: Amount, qty: Amount): Decimal {
  return price.mul(qty);
}

export function initialMargin(input: Pick<MarginInput, 'entryPrice' | 'qty' | 'leverage'>): Decimal {
  assertLeverage(input.leverage);
  return notional(input.entryPrice, input.qty).div(input.leverage);
}

export function maintenanceMargin(input: Pick<MarginInput, 'entryPrice' | 'qty' | 'mmrBps'>): Decimal {
  const mmr = (input.mmrBps ?? DEFAULT_MMR_BPS).div(10_000);
  return notional(input.entryPrice, input.qty).mul(mmr);
}

/** Unrealized PnL from the holder's perspective. */
export function unrealizedPnl(side: Side, entryPrice: Amount, markPrice: Amount, qty: Amount): Decimal {
  const delta = markPrice.minus(entryPrice);
  return side === 'BUY' ? delta.mul(qty) : delta.mul(qty).negated();
}

/** Return on equity as a percentage of posted margin. */
export function roe(pnl: Amount, margin: Amount): Decimal {
  if (margin.isZero()) return ZERO;
  return pnl.div(margin).mul(100);
}

/**
 * Price at which equity equals maintenance margin.
 * Longs die below entry, shorts above it, symmetric by construction.
 */
export function liquidationPrice(input: MarginInput): Decimal {
  assertLeverage(input.leverage);
  const mmr = (input.mmrBps ?? DEFAULT_MMR_BPS).div(10_000);
  const inverseLeverage = new Decimal(1).div(input.leverage);
  const factor =
    input.side === 'BUY'
      ? new Decimal(1).minus(inverseLeverage).plus(mmr)
      : new Decimal(1).plus(inverseLeverage).minus(mmr);
  const price = input.entryPrice.mul(factor);
  return price.isNegative() ? ZERO : quantizeDown(price, 8);
}

/** Price where equity reaches zero and the insurance fund takes over. */
export function bankruptcyPrice(input: Omit<MarginInput, 'mmrBps'>): Decimal {
  assertLeverage(input.leverage);
  const inverseLeverage = new Decimal(1).div(input.leverage);
  const factor = input.side === 'BUY' ? new Decimal(1).minus(inverseLeverage) : new Decimal(1).plus(inverseLeverage);
  const price = input.entryPrice.mul(factor);
  return price.isNegative() ? ZERO : quantizeDown(price, 8);
}

export function isLiquidatable(
  input: MarginInput & { markPrice: Amount; margin: Amount },
): boolean {
  const pnl = unrealizedPnl(input.side, input.entryPrice, input.markPrice, input.qty);
  const equity = input.margin.plus(pnl);
  return equity.lessThanOrEqualTo(maintenanceMargin(input));
}

/** Margin ratio as a percentage of maintenance, used by the risk gauge. */
export function marginRatio(input: MarginInput & { markPrice: Amount; margin: Amount }): Decimal {
  const requirement = maintenanceMargin(input);
  if (requirement.isZero()) return ZERO;
  const pnl = unrealizedPnl(input.side, input.entryPrice, input.markPrice, input.qty);
  return input.margin.plus(pnl).div(requirement).mul(100);
}

/**
 * Funding settled between longs and shorts. A positive rate means longs pay.
 * Returns a signed amount from the holder's perspective.
 */
export function fundingPayment(positionNotional: Amount, fundingRateBps: Amount, side: Side): Decimal {
  if (fundingRateBps.abs().greaterThan(MAX_FUNDING_BPS)) {
    throw new MarginError(`Funding rate ${fundingRateBps.toString()} exceeds ceiling`);
  }
  const payment = positionNotional.mul(fundingRateBps).div(10_000);
  return side === 'BUY' ? payment.negated() : payment;
}

export function assertLeverage(leverage: Amount): void {
  if (leverage.lessThan(1) || leverage.greaterThan(MAX_LEVERAGE)) {
    throw new MarginError(`Leverage out of range: ${leverage.toString()}`);
  }
}

/** Effective leverage of an open position against current mark. */
export function effectiveLeverage(markPrice: Amount, qty: Amount, equity: Amount): Decimal {
  if (equity.lessThanOrEqualTo(0)) return MAX_LEVERAGE;
  return dec(markPrice).mul(qty).div(equity);
}
