import { describe, expect, it } from 'vitest';
import { computeFee, dec, describeFee } from '@exchange/core';

/**
 * Fee engine at the boundary the spot service uses it. Rates are basis points of
 * notional, quantised down to the quote asset's decimals so a fee can never round
 * up against the trader.
 */
describe('fee engine', () => {
  it('charges 10 bps of a 32115.775 notional at 8 decimals', () => {
    const fee = computeFee(dec('32115.775'), dec(10), 8);
    // 32115.775 * 10 / 10000 = 32.115775, exactly representable.
    expect(fee.toFixed(6)).toBe('32.115775');
  });

  it('rounds a sub-unit fee down rather than up', () => {
    // 0.00000005 notional at 1 bp is 5e-11, below one unit at 8 decimals.
    const fee = computeFee(dec('0.00000005'), dec(1), 8);
    expect(fee.isZero()).toBe(true);
  });

  it('is monotonic in notional', () => {
    const small = computeFee(dec('100'), dec(10), 8);
    const large = computeFee(dec('200'), dec(10), 8);
    expect(large.greaterThan(small)).toBe(true);
  });

  it('reports a negative rate as a maker rebate', () => {
    const breakdown = describeFee(dec('100'), dec('2'), dec(-2), 8);
    expect(breakdown.notional.toFixed()).toBe('200');
    expect(breakdown.isRebate).toBe(true);
    expect(breakdown.fee.isNegative()).toBe(true);
    expect(breakdown.total.lessThan(breakdown.notional)).toBe(true);
  });

  it('rejects a rate above the ceiling', () => {
    expect(() => computeFee(dec('100'), dec(10_000), 8)).toThrow();
  });
});
