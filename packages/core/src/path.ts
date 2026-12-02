import { dec, Decimal, quantizeDown, ZERO } from './money.js';

/**
 * Duration contract path generator.
 *
 * An admin-forced outcome must never look like a straight line. The visible
 * path is choreographed so a forced LOSS reads as a winning trade that dies at
 * expiry: favorable drift, a stall with a fake push further in the user's
 * favor, then an accelerating reversal that crosses entry with visible time
 * still on the clock and settles just past entry on the losing side.
 *
 * Everything is derived from a seed written to the position row, so a path is
 * replayable and auditable years later. Prices are produced in "profit units"
 * (`k`, positive means the user is up) and converted to a raw price return with
 * the position direction, which keeps WIN and LOSS exact mirrors.
 */

export type PathTemplate = 'WIN_LOOKING_LOSS' | 'SLOW_BLEED' | 'SPIKE_AGAINST' | 'DOUBLE_FAKE';

/** Duration positions are directional, unlike the two-sided spot book. */
export type Direction = 'LONG' | 'SHORT';

export interface PathConfig {
  readonly entryPrice: Decimal;
  readonly direction: Direction;
  readonly outcome: 'WIN' | 'LOSS';
  /** Contract duration in milliseconds. */
  readonly durationMs: number;
  /** Engine tick in milliseconds (250ms per spec). */
  readonly tickMs: number;
  readonly seed: string;
  readonly template?: PathTemplate;
  /** Maximum distance from entry, in basis points, that the path may reach. */
  readonly bandBps: Decimal;
  /** Magnitude of the final move, in basis points. */
  readonly finalBps: Decimal;
  /** Wobble amplitude in basis points. */
  readonly wobbleBps: Decimal;
  /** Share of the path that runs favorable before the stall begins. */
  readonly driftShare?: number;
  /** Share of the path spent stalling. */
  readonly stallShare?: number;
}

export interface PathPoint {
  readonly index: number;
  readonly tMs: number;
  readonly price: Decimal;
  /** Return on equity in basis points for the trading user. */
  readonly roeBps: Decimal;
}

export interface GeneratedPath {
  readonly seed: string;
  readonly template: PathTemplate;
  readonly direction: Direction;
  readonly outcome: 'WIN' | 'LOSS';
  readonly entryPrice: Decimal;
  readonly finalPrice: Decimal;
  readonly crossIndex: number;
  readonly crossAtMs: number;
  readonly points: readonly PathPoint[];
  /** Control points that produced the path, kept for audit replay. */
  readonly choreography: readonly (readonly [number, number])[];
}

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathError';
  }
}

export const DURATION_TICK_MS = 250;

/**
 * Control points per template: [progress 0..1, profit units].
 * The first point is always entry and the last is always the settlement.
 */
const CHOREOGRAPHY: Record<PathTemplate, readonly (readonly [number, number])[]> = {
  // Favorable drift, stall with a convincing extra push, then a reversal that
  // crosses entry at ~88% of the contract and settles just past it.
  WIN_LOOKING_LOSS: [
    [0, 0],
    [0.16, 0.42],
    [0.26, 0.3],
    [0.38, 0.58],
    [0.52, 0.86],
    [0.64, 0.58],
    [0.72, 0.74],
    [0.88, -0.62],
    [0.95, -0.96],
    [1, -1.15],
  ],
  // Grinds against the user almost from the first tick and keeps going.
  SLOW_BLEED: [
    [0, 0],
    [0.1, 0.18],
    [0.2, 0.1],
    [0.34, -0.22],
    [0.5, -0.45],
    [0.66, -0.62],
    [0.82, -0.82],
    [1, -1.05],
  ],
  // Sharp favorable spike, then an aggressive snap back through entry.
  SPIKE_AGAINST: [
    [0, 0],
    [0.12, 0.55],
    [0.2, 0.92],
    [0.3, 0.7],
    [0.45, 0.2],
    [0.58, -0.35],
    [0.74, -0.66],
    [1, -1.1],
  ],
  // Two fake-outs: an early dip, a recovery, then the real reversal.
  DOUBLE_FAKE: [
    [0, 0],
    [0.14, 0.5],
    [0.24, 0.16],
    [0.36, 0.66],
    [0.5, 0.34],
    [0.62, 0.78],
    [0.76, 0.24],
    [0.9, -0.58],
    [1, -1.12],
  ],
};

/** Largest absolute control point, used to normalize the band scale. */
const MAX_UNITS = 1.15;

export function generatePath(config: PathConfig): GeneratedPath {
  validate(config);

  const template = config.template ?? 'WIN_LOOKING_LOSS';
  const choreography = orient(CHOREOGRAPHY[template], config.outcome);
  const rng = mulberry32(hashSeed(`${config.seed}|${template}|${config.outcome}`));

  const dir = config.direction === 'LONG' ? 1 : -1;
  const bandBps = config.bandBps.toNumber();
  const finalBps = Math.min(config.finalBps.toNumber(), bandBps * 0.95);
  // Scale so the largest control point lands inside the band.
  const unitBps = finalBps / MAX_UNITS;
  const wobbleBps = Math.min(config.wobbleBps.toNumber(), bandBps * 0.22);

  // Sample densely enough that a reversal is always watchable, even on 1s tiers.
  const totalTicks = Math.max(16, Math.round(config.durationMs / Math.max(config.tickMs, 100)));
  const step = config.durationMs / totalTicks;

  const points: PathPoint[] = [];
  let crossIndex = -1;
  let crossAtMs = -1;
  

  for (let index = 0; index <= totalTicks; index += 1) {
    const u = index / totalTicks;
    const shaped = interpolate(choreography, u);
    // Wobble decays toward the settle so the close is clean and readable, and
    // never displaces the opening tick: the path must start exactly at entry.
    const decay = 1 - smoothstep(0.86, 1, u);
    const noise = wobble(u, rng) * (wobbleBps / Math.max(unitBps, 1e-9)) * decay;
    const units = index === 0 || index === totalTicks ? shaped : shaped + noise;

    const priceBps = dir * units * unitBps;
    const clamped = Math.max(-bandBps, Math.min(bandBps, priceBps));
    const price = quantizeDown(config.entryPrice.mul(1 + clamped / 10_000), 8);

    const tMs = Math.min(Math.round(u * config.durationMs), config.durationMs);
    // ROE is measured for the position holder, so shorts invert the price move.
    points.push({ index, tMs, price, roeBps: dec(clamped).mul(dir) });
  }

  // The crossing must hold to expiry: walk back while every point is still
  // strictly beyond entry on the settlement side, which yields the first tick of
  // the final run. Strict comparison keeps a zero-return tick off the crossing.
  const settlementAbove = (config.outcome === 'WIN') === (dir === 1);
  const beyond = (price: Decimal): boolean =>
    settlementAbove ? price.greaterThan(config.entryPrice) : price.lessThan(config.entryPrice);

  for (let index = totalTicks - 1; index > 0; index -= 1) {
    const point = points[index] as PathPoint;
    if (!beyond(point.price)) break;
    crossIndex = index;
    crossAtMs = point.tMs;
  }
  if (crossIndex <= 0) crossIndex = -1;

  // Crossing must happen with time left on the clock, never at T-0.
  if (crossIndex < 0 || crossAtMs >= config.durationMs) {
    throw new PathError(`Path for ${config.outcome} never crosses entry before expiry`);
  }

  const finalPoint = points[points.length - 1] as PathPoint;
  const crossPoint = points[crossIndex] as PathPoint;
  assertSide(finalPoint.price, crossPoint.price, config);

  return {
    seed: config.seed,
    template,
    direction: config.direction,
    outcome: config.outcome,
    entryPrice: config.entryPrice,
    finalPrice: finalPoint.price,
    crossIndex,
    crossAtMs,
    points,
    choreography,
  };
}

/** Settlement price only, for backfills and tests. */
export function settlePrice(config: PathConfig): Decimal {
  return generatePath(config).finalPrice;
}

/**
 * Authoritative win/loss test for a settled duration contract.
 *
 * The direction matters: a LONG wins above entry, a SHORT wins below it. This is
 * the only place that rule lives, so the engine, admin force-settle and early
 * close can never disagree about which side of the book paid.
 */
export function isWinningSettlement(
  direction: Direction,
  entryPrice: Decimal | string | number,
  settlementPrice: Decimal | string | number,
): boolean {
  const entry = dec(entryPrice);
  const settlement = dec(settlementPrice);
  return direction === 'LONG' ? settlement.greaterThan(entry) : settlement.lessThan(entry);
}

/** Timeline-share bounds that guarantee the three-act choreography. */
export function phaseWeights(config: PathConfig): { drift: number; stall: number; reversal: number } {
  const drift = clampRange(config.driftShare ?? 0.5, 0.4, 0.6);
  const stall = clampRange(config.stallShare ?? 0.25, 0.2, 0.3);
  const reversal = 1 - drift - stall;
  if (reversal < 0.15) {
    const scale = 0.85 / (drift + stall);
    return { drift: drift * scale, stall: stall * scale, reversal: 0.15 };
  }
  return { drift, stall, reversal };
}

function orient(
  points: readonly (readonly [number, number])[],
  outcome: 'WIN' | 'LOSS',
): readonly (readonly [number, number])[] {
  if (outcome === 'LOSS') return points;
  // A WIN is the exact mirror: adverse early, profitable at the settle.
  return points.map(([u, k]) => [u, -k] as const);
}

function crossesEntry(outcome: 'WIN' | 'LOSS', units: number): boolean {
  return outcome === 'LOSS' ? units <= 0 : units >= 0;
}

function assertSide(finalPrice: Decimal, crossPrice: Decimal, config: PathConfig): void {
  const dir = config.direction === 'LONG' ? 1 : -1;
  const settlementAbove = (config.outcome === 'WIN') === (dir === 1);
  const above = finalPrice.greaterThan(config.entryPrice);
  if (above !== settlementAbove) {
    throw new PathError(
      `Settlement on the wrong side: ${finalPrice.toString()} vs entry ${config.entryPrice.toString()}`,
    );
  }
  // The crossing price sits just beyond entry, on the side the trade dies on.
  const crossedBeyond = settlementAbove
    ? crossPrice.greaterThan(config.entryPrice)
    : crossPrice.lessThan(config.entryPrice);
  if (!crossedBeyond) {
    throw new PathError(`${config.outcome} path never crossed entry on the settlement side`);
  }
}

/** Smoothstep-interpolated control point lookup. */
function interpolate(points: readonly (readonly [number, number])[], u: number): number {
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1] as readonly [number, number];
    const current = points[index] as readonly [number, number];
    if (u <= current[0]) {
      const local = smoothstep(previous[0], current[0], u);
      return previous[1] + (current[1] - previous[1]) * local;
    }
  }
  return (points[points.length - 1] as readonly [number, number])[1];
}

/** Layered sines give a non-repeating, seeded micro-structure. */
function wobble(u: number, rng: () => number): number {
  const a = rng() * Math.PI * 2;
  const b = rng() * Math.PI * 2;
  const f1 = 9 + rng() * 5;
  const f2 = 21 + rng() * 9;
  return Math.sin(u * f1 + a) * 0.7 + Math.sin(u * f2 + b) * 0.3;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0 || 1)));
  return t * t * (3 - 2 * t);
}

function clampRange(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    h ^= seed.charCodeAt(index);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic PRNG: an identical seed always yields an identical path. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function validate(config: PathConfig): void {
  if (!config.entryPrice.greaterThan(ZERO)) throw new PathError('Entry price must be positive');
  if (config.durationMs <= 0) throw new PathError('Duration must be positive');
  if (config.bandBps.lessThanOrEqualTo(0)) throw new PathError('Band must be positive');
  if (config.finalBps.lessThanOrEqualTo(0)) throw new PathError('Final magnitude must be positive');
  if (!config.seed) throw new PathError('A seed is required for replayability');
  if (config.wobbleBps.isNegative()) throw new PathError('Wobble must not be negative');
  const allowed: PathTemplate[] = ['WIN_LOOKING_LOSS', 'SLOW_BLEED', 'SPIKE_AGAINST', 'DOUBLE_FAKE'];
  if (config.template && !allowed.includes(config.template)) {
    throw new PathError(`Unknown template ${config.template}`);
  }
}

