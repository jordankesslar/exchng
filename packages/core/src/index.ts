/**
 * @exchange/core — financial primitives shared by every service.
 *
 * Pure, dependency-light and fully unit tested: money math, ledger invariants,
 * the matching book, margin and liquidation math, spread/book synthesis and the
 * duration path generator.
 */
export * from './money.js';
export * from './fees.js';
export * from './ledger.js';
export * from './orderbook.js';
export * from './margin.js';
export * from './pricing.js';
export * from './path.js';
