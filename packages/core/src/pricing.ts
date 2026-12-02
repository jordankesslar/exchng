import { dec, Decimal, quantizeDown } from './money.js';
import type { Side } from './orderbook.js';

/**
 * Indicative book synthesis and spread control.
 *
 * CoinGecko's free tier has no order book, so the venue publishes a synthetic
 * depth ladder around the mark price. The ladder is labelled indicative in the
 * UI; internal matching stays authoritative for real fills.
 *
 * The same spread knob biases market-order outcomes, which is how an admin
 * nudges fills without touching the ledger math.
 */

export const DEFAULT_SPREAD_BPS = new Decimal(6);
export const MAX_SPREAD_BPS = new Decimal(300);

export interface BookLevel {
  readonly price: Decimal;
  readonly qty: Decimal;
}

export interface SyntheticBook {
  readonly bids: readonly BookLevel[];
  readonly asks: readonly BookLevel[];
  readonly spreadBps: Decimal;
  readonly indicative: true;
}

export interface BookShape {
  readonly levels?: number;
  readonly stepBps?: Decimal;
  readonly qtyPerLevel?: Decimal;
  readonly qtyGrowth?: Decimal;
  readonly priceDecimals?: number;
}

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PricingError';
  }
}

/** Half-spread applied to a side: buyers pay up, sellers receive less. */
export function applySpread(markPrice: Decimal, spreadBps: Decimal, side: Side, dp = 8): Decimal {
  assertSpread(spreadBps);
  const half = spreadBps.div(2).div(10_000);
  const price = side === 'BUY' ? markPrice.mul(1 + half.toNumber()) : markPrice.mul(1 - half.toNumber());
  return quantizeDown(price, dp);
}

export function bidAsk(markPrice: Decimal, spreadBps: Decimal, dp = 8): { bid: Decimal; ask: Decimal } {
  return { bid: applySpread(markPrice, spreadBps, 'SELL', dp), ask: applySpread(markPrice, spreadBps, 'BUY', dp) };
}

/** Deterministic ladder so the book looks deep without random jitter. */
export function synthesizeBook(markPrice: Decimal, spreadBps: Decimal, shape: BookShape = {}): SyntheticBook {
  assertSpread(spreadBps);
  const levels = shape.levels ?? 25;
  const stepBps = shape.stepBps ?? new Decimal(4);
  const seedQty = shape.qtyPerLevel ?? dec(1);
  const growth = shape.qtyGrowth ?? dec(1.08);
  const dp = shape.priceDecimals ?? 8;
  const { bid, ask } = bidAsk(markPrice, spreadBps, dp);

  const build = (start: Decimal, direction: 1 | -1, side: Side): BookLevel[] => {
    const out: BookLevel[] = [];
    let qty = seedQty;
    for (let index = 0; index < levels; index += 1) {
      const offset = stepBps.mul(index).div(10_000);
      const price = direction === 1 ? start.mul(new Decimal(1).plus(offset)) : start.mul(new Decimal(1).minus(offset));
      const rounded = quantizeDown(price, dp);
      if (rounded.isNegative() || rounded.isZero()) break;
      // Depth thickens away from the touch and alternates around the seed so a
      // user cannot read an obviously regular wall.
      const wobble = new Decimal(1 + ((index * 37) % 11) / 40);
      out.push({ price: rounded, qty: quantizeDown(qty.mul(wobble), 8) });
      qty = qty.mul(growth);
      if (side === 'SELL' && index === levels + 1) break;
    }
    return out;
  };

  return {
    bids: build(bid, -1, 'BUY'),
    asks: build(ask, 1, 'SELL'),
    spreadBps,
    indicative: true,
  };
}

/** Weighted average fill price when sweeping `qty` through a ladder. */
export function estimateFill(levels: readonly BookLevel[], qty: Decimal): { avgPrice: Decimal; filled: Decimal } {
  let remaining = qty;
  let cost = new Decimal(0);
  for (const level of levels) {
    if (remaining.isZero()) break;
    const take = Decimal.min(remaining, level.qty);
    cost = cost.plus(take.mul(level.price));
    remaining = remaining.minus(take);
  }
  const filled = qty.minus(remaining);
  if (filled.isZero()) return { avgPrice: new Decimal(0), filled };
  return { avgPrice: quantizeDown(cost.div(filled), 8), filled };
}

/** Slippage in basis points of a swept order against the touch. */
export function slippageBps(avgPrice: Decimal, touchPrice: Decimal): Decimal {
  if (touchPrice.isZero()) return new Decimal(0);
  return avgPrice.minus(touchPrice).div(touchPrice).mul(10_000).abs();
}

export function assertSpread(spreadBps: Decimal): void {
  if (spreadBps.isNegative() || spreadBps.greaterThan(MAX_SPREAD_BPS)) {
    throw new PricingError(`Spread out of range: ${spreadBps.toString()}`);
  }
}
