import { describe, expect, it } from 'vitest';
import {
  bankruptcyPrice,
  computeFee,
  dec,
  describeFee,
  fundingPayment,
  initialMargin,
  isLiquidatable,
  liquidationPrice,
  maintenanceMargin,
  resolveFeeRate,
  roe,
  tierForVolume,
  unrealizedPnl,
} from '@exchange/core';

describe('margin math', () => {
  it('charges initial margin by leverage', () => {
    expect(initialMargin({ entryPrice: dec(100), qty: dec(2), leverage: dec(10) }).toFixed()).toBe('20');
  });

  it('rejects leverage outside 1x-125x', () => {
    expect(() => initialMargin({ entryPrice: dec(100), qty: dec(1), leverage: dec(0) })).toThrow();
    expect(() => initialMargin({ entryPrice: dec(100), qty: dec(1), leverage: dec(126) })).toThrow();
  });

  it('places longs below entry and shorts above it', () => {
    const long = liquidationPrice({ side: 'BUY', entryPrice: dec(100), qty: dec(1), leverage: dec(10) });
    const short = liquidationPrice({ side: 'SELL', entryPrice: dec(100), qty: dec(1), leverage: dec(10) });
    expect(long.lessThan(100)).toBe(true);
    expect(short.greaterThan(100)).toBe(true);
    // Symmetric around entry for equal inputs.
    expect(long.plus(short).toFixed(2)).toBe('200.00');
  });

  it('tightens liquidation as leverage rises', () => {
    const low = liquidationPrice({ side: 'BUY', entryPrice: dec(100), qty: dec(1), leverage: dec(5) });
    const high = liquidationPrice({ side: 'BUY', entryPrice: dec(100), qty: dec(1), leverage: dec(50) });
    expect(high.greaterThan(low)).toBe(true);
  });

  it('flags a position as liquidatable once equity dips under maintenance', () => {
    const base = { side: 'BUY' as const, entryPrice: dec(100), qty: dec(1), leverage: dec(10) };
    const margin = initialMargin(base);
    expect(isLiquidatable({ ...base, markPrice: dec(99), margin })).toBe(false);
    expect(isLiquidatable({ ...base, markPrice: dec(90.5), margin })).toBe(true);
  });

  it('computes pnl with the correct sign per side', () => {
    expect(unrealizedPnl('BUY', dec(100), dec(110), dec(2)).toFixed()).toBe('20');
    expect(unrealizedPnl('SELL', dec(100), dec(110), dec(2)).toFixed()).toBe('-20');
    expect(roe(dec(20), dec(20)).toFixed()).toBe('100');
  });

  it('derives bankruptcy beyond the liquidation price', () => {
    const input = { side: 'BUY' as const, entryPrice: dec(100), qty: dec(1), leverage: dec(10) };
    const liq = liquidationPrice(input);
    const bankrupt = bankruptcyPrice(input);
    expect(bankrupt.lessThan(liq)).toBe(true);
  });

  it('settles funding from the paying side', () => {
    expect(fundingPayment(dec(10_000), dec(10), 'BUY').toFixed()).toBe('-10');
    expect(fundingPayment(dec(10_000), dec(10), 'SELL').toFixed()).toBe('10');
    expect(() => fundingPayment(dec(1), dec(101), 'BUY')).toThrow();
  });

  it('maintenance margin tracks position size', () => {
    expect(maintenanceMargin({ entryPrice: dec(100), qty: dec(2) }).toFixed()).toBe('1');
  });
});

describe('fee engine', () => {
  it('rounds charges down so users are never overcharged', () => {
    expect(computeFee(dec(3), dec(10), 2).toFixed()).toBe('0');
    expect(computeFee(dec(1_000), dec(10), 2).toFixed()).toBe('1');
  });

  it('supports maker rebates', () => {
    expect(computeFee(dec(1_000), dec(-0.5), 2).toFixed()).toBe('-0.05');
  });

  it('describes a fee as a breakdown', () => {
    const breakdown = describeFee(dec(100), dec(2), dec(10), 2);
    expect(breakdown.notional.toFixed()).toBe('200');
    expect(breakdown.fee.toFixed()).toBe('0.2');
    expect(breakdown.total.toFixed()).toBe('200.2');
    expect(breakdown.isRebate).toBe(false);
  });

  it('enforces the rate ceiling', () => {
    expect(() => computeFee(dec(100), dec(500), 2)).toThrow();
  });

  it('resolves a tier with pair overrides', () => {
    const rate = resolveFeeRate(0, { takerBps: dec(4) });
    expect(rate.takerBps.toFixed()).toBe('4');
    expect(rate.makerBps.toFixed()).toBe('2');
  });

  it('picks the highest volume tier unlocked', () => {
    expect(tierForVolume(dec(0)).level).toBe(0);
    expect(tierForVolume(dec(600_000)).level).toBe(2);
    expect(tierForVolume(dec(2_000_000_000)).level).toBe(7);
  });
});
