import { describe, expect, it } from 'vitest';
import {
  dec,
  Decimal,
  generatePath,
  isWinningSettlement,
  phaseWeights,
  type PathConfig,
  type PathTemplate,
} from '@exchange/core';

const TEMPLATES: PathTemplate[] = ['WIN_LOOKING_LOSS', 'SLOW_BLEED', 'SPIKE_AGAINST', 'DOUBLE_FAKE'];
const DIRECTIONS = ['LONG', 'SHORT'] as const;
const OUTCOMES = ['WIN', 'LOSS'] as const;

function base(overrides: Partial<PathConfig> = {}): PathConfig {
  return {
    entryPrice: dec(64_231.55),
    direction: 'LONG',
    outcome: 'LOSS',
    durationMs: 60_000,
    tickMs: 250,
    seed: 'seed-1',
    bandBps: dec(80),
    finalBps: dec(35),
    wobbleBps: dec(6),
    ...overrides,
  };
}

describe('settlement direction', () => {
  it('reads a LONG as winning above entry and losing below it', () => {
    expect(isWinningSettlement('LONG', dec(100), dec(101))).toBe(true);
    expect(isWinningSettlement('LONG', dec(100), dec(99))).toBe(false);
  });

  it('reads a SHORT as winning below entry and losing above it', () => {
    expect(isWinningSettlement('SHORT', dec(100), dec(99))).toBe(true);
    expect(isWinningSettlement('SHORT', dec(100), dec(101))).toBe(false);
  });

  it('agrees with the generated path for every template, direction and outcome', () => {
    // Regression: settlement previously compared the final price against entry
    // without the direction, so every SHORT and every forced SETTLE_NOW settled
    // inverted and paid the wrong side of the ledger.
    for (const template of TEMPLATES) {
      for (const direction of DIRECTIONS) {
        for (const outcome of OUTCOMES) {
          for (let seed = 0; seed < 10; seed += 1) {
            const path = generatePath(base({ template, direction, outcome, seed: `d-${seed}` }));
            const won = isWinningSettlement(direction, path.entryPrice, path.finalPrice);
            expect(won, `${template} ${direction} ${outcome} seed ${seed}`).toBe(outcome === 'WIN');
          }
        }
      }
    }
  });
});

describe('duration path generator', () => {
  it('always settles on the correct side of entry', () => {
    for (const template of TEMPLATES) {
      for (const direction of DIRECTIONS) {
        for (const outcome of OUTCOMES) {
          for (let seed = 0; seed < 40; seed += 1) {
            const config = base({ template, direction, outcome, seed: `p-${seed}` });
            const path = generatePath(config);
            const above = path.finalPrice.greaterThan(path.entryPrice);
            const wantAbove = (outcome === 'WIN') === (direction === 'LONG');
            expect(above, `${template} ${direction} ${outcome} seed ${seed}`).toBe(wantAbove);
          }
        }
      }
    }
  });

  it('crosses entry with time left on the clock, never at expiry', () => {
    for (const template of TEMPLATES) {
      for (const direction of DIRECTIONS) {
        for (const outcome of OUTCOMES) {
          for (let seed = 0; seed < 40; seed += 1) {
            const config = base({ template, direction, outcome, seed: `x-${seed}` });
            const path = generatePath(config);
            expect(path.crossAtMs).toBeGreaterThan(0);
            expect(path.crossAtMs).toBeLessThan(config.durationMs);
            // The reversal always has room to be watched, never a T-0 flip.
            expect(path.crossAtMs / config.durationMs).toBeGreaterThan(0.15);
            expect(path.crossAtMs / config.durationMs).toBeLessThan(0.96);
            if (template === 'WIN_LOOKING_LOSS' || template === 'DOUBLE_FAKE') {
              // Late deaths: the user must see a winner first.
              expect(path.crossAtMs / config.durationMs).toBeGreaterThan(0.7);
            }
          }
        }
      }
    }
  });

  it('stays inside the admin band for every tick', () => {
    for (const template of TEMPLATES) {
      for (const direction of DIRECTIONS) {
        for (const outcome of OUTCOMES) {
          for (let seed = 0; seed < 30; seed += 1) {
            const config = base({ template, direction, outcome, seed: `b-${seed}`, bandBps: dec(45) });
            const path = generatePath(config);
            for (const point of path.points) {
              const drift = point.price.minus(path.entryPrice).abs().div(path.entryPrice).mul(10_000);
              expect(drift.lessThanOrEqualTo(config.bandBps)).toBe(true);
            }
          }
        }
      }
    }
  });

  it('runs favorable first for a forced loss so it looks like a winner', () => {
    for (let seed = 0; seed < 25; seed += 1) {
      for (const direction of DIRECTIONS) {
        const path = generatePath(base({ direction, outcome: 'LOSS', seed: `f-${seed}` }));
        const quarter = Math.floor(path.points.length * 0.4);
        const peak = path.points.slice(0, quarter).reduce((best, point) => Decimal.max(best, point.roeBps), dec(0));
        expect(peak.toNumber()).toBeGreaterThan(10);
      }
    }
  });


  it('is deterministic and replayable from the stored seed', () => {
    const config = base({ seed: 'replay-me' });
    const first = generatePath(config);
    const second = generatePath(config);
    expect(second.points.map((point) => point.price.toFixed())).toEqual(
      first.points.map((point) => point.price.toFixed()),
    );
    expect(second.finalPrice.toFixed()).toBe(first.finalPrice.toFixed());
  });

  it('produces different paths for different seeds on the same pair', () => {
    const a = generatePath(base({ seed: 'user-a' }));
    const b = generatePath(base({ seed: 'user-b' }));
    expect(a.points.map((point) => point.roeBps.toFixed())).not.toEqual(
      b.points.map((point) => point.roeBps.toFixed()),
    );
  });

  it('emits a point every tick and ends exactly at expiry', () => {
    const config = base({ durationMs: 10_000, tickMs: 250 });
    const path = generatePath(config);
    expect(path.points.length).toBe(Math.round(config.durationMs / config.tickMs) + 1);
    expect(path.points.at(-1)?.tMs).toBe(config.durationMs);
    expect(path.points[0]?.price.toFixed(8)).toBe(config.entryPrice.toFixed(8));
  });

  it('keeps phase weights inside the spec bounds', () => {
    for (const drift of [0, 0.2, 0.5, 0.9, 1]) {
      const weights = phaseWeights(base({ driftShare: drift }));
      expect(weights.drift).toBeGreaterThanOrEqual(0.4);
      expect(weights.drift).toBeLessThanOrEqual(0.6);
      expect(weights.stall).toBeGreaterThanOrEqual(0.2);
      expect(weights.stall).toBeLessThanOrEqual(0.3);
      expect(weights.reversal).toBeGreaterThanOrEqual(0.15);
      expect(weights.drift + weights.stall + weights.reversal).toBeCloseTo(1, 6);
    }
  });

  it('rejects nonsensical configuration', () => {
    expect(() => generatePath(base({ entryPrice: dec(0) }))).toThrow();
    expect(() => generatePath(base({ durationMs: 0 }))).toThrow();
    expect(() => generatePath(base({ bandBps: dec(0) }))).toThrow();
    expect(() => generatePath(base({ seed: '' }))).toThrow();
  });

  it('works on a 1 second tier without crossing at the last tick', () => {
    const path = generatePath(base({ durationMs: 1_000, tickMs: 250, seed: 'fast' }));
    expect(path.points.length).toBeGreaterThanOrEqual(16);
    expect(path.crossAtMs).toBeLessThan(1_000);
  });
});

