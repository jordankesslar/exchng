import { Injectable } from '@nestjs/common';
import { RedisService } from '../common/redis.service';

/**
 * Candle store.
 *
 * The price poller and every executed trade feed quoted prices in here; bars
 * are aggregated to whatever timeframe a reader asks for.
 *
 * The tape is held in process memory for reads and mirrored into Redis so it
 * survives a restart. Without that mirror the chart was reset to a single bar
 * on every deploy, because this backend has no OHLC table (task.md puts candle
 * history in ClickHouse, which is not built) and the process is replaced on
 * each release. The snapshot is throttled rather than written per tick: a few
 * seconds of tape lost to an unclean shutdown costs nothing, whereas writing
 * five thousand points per poll would not.
 *
 * To keep a chart from opening empty, a cold read is padded with deterministic
 * synthetic bars walking backwards from the oldest known price. That padding is
 * only ever produced for the synthetic `mock` feed, it is seeded per pair and
 * bucket so it never changes between requests, and the count is reported back
 * so the UI can label it as generated rather than observed.
 */

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export const TIMEFRAMES: Record<string, number> = {
  '2s': 2,
  '5s': 5,
  '15s': 15,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
};

export const DEFAULT_TIMEFRAME = '15s';

/** 90 minutes of one-second ticks per pair. */
const TAPE_CAP = 5_400;

/** Per-second volatility of the synthetic feed, matching MockPriceProvider. */
const TICK_SIGMA = 0.00046;

function hashSeed(value: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32: small, fast, and stable for a given seed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How long a persisted tape stays useful; longer than any chart window. */
const TAPE_TTL_SECONDS = 7 * 24 * 3600;

/** Snapshot at most this often, however busy the tape is. */
const FLUSH_EVERY_MS = 10_000;

type Tick = { t: number; p: number };

@Injectable()
export class CandleService {
  private readonly tape = new Map<string, Tick[]>();
  /** Pairs whose persisted tape has already been read back in. */
  private readonly hydrated = new Set<string>();
  private readonly dirty = new Set<string>();
  private lastFlush = 0;

  constructor(private readonly redis: RedisService) {}

  /**
   * Append one observed price for a pair.
   *
   * `at` defaults to now and callers should almost always leave it alone. It
   * is the time we observed the price, not the time the upstream feed last
   * refreshed its own cache -- passing the latter collapsed every poll that
   * shared an upstream timestamp into a single tick, which is why a live chart
   * showed one flat bar however long it ran.
   */
  record(pairId: string, price: number, at: number = Date.now()): void {
    if (!Number.isFinite(price) || price <= 0) return;
    const series = this.tape.get(pairId);
    if (!series) {
      this.tape.set(pairId, [{ t: at, p: price }]);
    } else {
      series.push({ t: at, p: price });
      if (series.length > TAPE_CAP) series.splice(0, series.length - TAPE_CAP);
    }
    this.dirty.add(pairId);
    void this.maybeFlush();
  }

  /**
   * Read a pair's persisted tape back into memory, once per process.
   *
   * Anything already recorded in this process is kept and merged, so a tick
   * that arrived before hydration finished is not thrown away.
   */
  async hydrate(pairId: string): Promise<void> {
    if (this.hydrated.has(pairId)) return;
    this.hydrated.add(pairId);
    try {
      const stored = await this.redis.getJson<Tick[]>(`tape:${pairId}`);
      if (!Array.isArray(stored) || stored.length === 0) return;
      const live = this.tape.get(pairId) ?? [];
      const merged = [...stored, ...live]
        .filter((tick) => Number.isFinite(tick?.t) && Number.isFinite(tick?.p) && tick.p > 0)
        .sort((a, b) => a.t - b.t);
      this.tape.set(pairId, merged.slice(-TAPE_CAP));
    } catch {
      // A cold chart is survivable; a failed read must not break the endpoint.
    }
  }

  private async maybeFlush(): Promise<void> {
    if (Date.now() - this.lastFlush < FLUSH_EVERY_MS) return;
    this.lastFlush = Date.now();
    const pairs = [...this.dirty];
    this.dirty.clear();
    for (const pairId of pairs) {
      const series = this.tape.get(pairId);
      if (!series?.length) continue;
      try {
        await this.redis.setJson(`tape:${pairId}`, series, TAPE_TTL_SECONDS);
      } catch {
        // Durability is a nicety here; the in-memory tape still serves reads.
      }
    }
  }

  private aggregate(ticks: { t: number; p: number }[], seconds: number): Candle[] {
    const bars = new Map<number, Candle>();
    for (const tick of ticks) {
      const slot = Math.floor(tick.t / 1000 / seconds) * seconds;
      const bar = bars.get(slot);
      if (!bar) {
        bars.set(slot, { time: slot, open: tick.p, high: tick.p, low: tick.p, close: tick.p });
      } else {
        bar.high = Math.max(bar.high, tick.p);
        bar.low = Math.min(bar.low, tick.p);
        bar.close = tick.p;
      }
    }
    return [...bars.values()].sort((a, b) => a.time - b.time);
  }

  /**
   * Deterministic history walking backwards from `anchor`, which is the open of
   * the oldest real bar, so the generated run joins the observed run seamlessly.
   */
  private backfill(pairId: string, seconds: number, endTime: number, count: number, anchor: number): Candle[] {
    const sigma = TICK_SIGMA * Math.sqrt(seconds);
    const closes = new Array<number>(count);
    let price = anchor;

    for (let i = count - 1; i >= 0; i -= 1) {
      closes[i] = price;
      const time = endTime - (count - i) * seconds;
      const next = rng(hashSeed(`${pairId}:${seconds}:${time}`));
      const step = (next() - 0.5) * 2 * sigma;
      // Walk backwards: undo the step that would have produced `price`.
      price = price / (1 + step);
      if (!Number.isFinite(price) || price <= 0) price = anchor;
    }

    const bars: Candle[] = [];
    for (let i = 0; i < count; i += 1) {
      const time = endTime - (count - i) * seconds;
      const close = closes[i] as number;
      const open = i === 0 ? close : (closes[i - 1] as number);
      const draw = rng(hashSeed(`${pairId}:${seconds}:${time}:wick`));
      const top = Math.max(open, close) * (1 + draw() * sigma * 0.8);
      const bottom = Math.min(open, close) * (1 - draw() * sigma * 0.8);
      bars.push({ time, open, high: top, low: bottom, close });
    }
    return bars;
  }

  candles(
    pairId: string,
    timeframe: string,
    limit: number,
    options: { decimals: number; allowSynthetic: boolean },
  ): { items: Candle[]; timeframe: string; synthetic: number } {
    const tf = TIMEFRAMES[timeframe] ? timeframe : DEFAULT_TIMEFRAME;
    const seconds = TIMEFRAMES[tf] as number;
    const capped = Math.min(Math.max(limit, 10), 1_000);

    const ticks = this.tape.get(pairId) ?? [];
    const real = this.aggregate(ticks, seconds);

    let synthetic: Candle[] = [];
    const missing = capped - real.length;
    if (options.allowSynthetic && missing > 0) {
      const anchor = real[0]?.open ?? ticks[0]?.p ?? 0;
      const endTime = real[0]?.time ?? Math.floor(Date.now() / 1000 / seconds) * seconds;
      if (anchor > 0) synthetic = this.backfill(pairId, seconds, endTime, missing, anchor);
    }

    const round = (value: number) => Number(value.toFixed(options.decimals));
    const items = [...synthetic, ...real].slice(-capped).map((bar) => ({
      time: bar.time,
      open: round(bar.open),
      high: round(bar.high),
      low: round(bar.low),
      close: round(bar.close),
    }));

    return { items, timeframe: tf, synthetic: synthetic.length };
  }
}
