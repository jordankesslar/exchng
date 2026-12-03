import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { dec, type Amount } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { EventsService } from '../common/events.service';
import { SettingsService } from '../settings/settings.service';
import { env } from '../config';
import {
  BybitTickerProvider,
  CoinGeckoProvider,
  KrakenTickerProvider,
  ExchangeTickerProvider,
  FallbackPriceProvider,
  MockPriceProvider,
  type PriceProvider,
} from './price.provider';
import { CandleService } from '../market/candle.service';

export interface Ticker {
  coinId: string;
  symbol: string;
  price: string;
  change24h: string;
  updatedAt: number;
  stale: boolean;
}

const RATE_LIMIT_BACKOFF_MS = 60_000;

/**
 * How long a cached price survives without a refresh.
 *
 * Deliberately long and independent of the poll interval. It used to be twice
 * the interval, which at a five second cadence meant a ten second cache: the
 * first upstream failure expired every entry and `tickers()`, which skips a
 * coin with no cache entry, returned an empty board. A venue showing no prices
 * at all is far worse than one showing prices a minute old and saying so, and
 * the staleness verdict is already derived from each entry's own age.
 */
const PRICE_CACHE_TTL_SECONDS = 900;

/** Credit lines for the feeds, shown on the ticker board. */
const PROVIDER_LABELS: Record<string, string> = {
  kraken: 'Data by Kraken',
  binance: 'Data by Binance',
  bybit: 'Data by Bybit',
  coingecko: 'Data by CoinGecko',
  mock: 'Simulated prices',
};

/**
 * The feed named by PRICE_PROVIDER.
 *
 * `auto` prefers a continuous exchange ticker and keeps the aggregator as the
 * last resort, so a deployment in a region that cannot reach an exchange API
 * still has prices rather than a blank board.
 */
function buildProvider(): PriceProvider {
  switch (env.PRICE_PROVIDER) {
    case 'binance':
      return new ExchangeTickerProvider();
    case 'bybit':
      return new BybitTickerProvider();
    case 'kraken':
      return new KrakenTickerProvider();
    case 'coingecko':
      return new CoinGeckoProvider();
    case 'auto':
      // Kraken leads because it is the one continuous feed that serves US
      // hosting, where the others answer 451. The aggregator stays last so a
      // deployment always has prices.
      return new FallbackPriceProvider([
        new KrakenTickerProvider(),
        new BybitTickerProvider(),
        new ExchangeTickerProvider(),
        new CoinGeckoProvider(),
      ]);
    default:
      return new MockPriceProvider();
  }
}
/**
 * The synthetic feed costs nothing upstream, so it runs at full cadence and the
 * terminal gets a live tape. The upstream-budget throttle below still governs
 * every real provider.
 */
const MOCK_TICK_MS = 1_000;
const UPSTREAM_TICK_MS = 5_000;

/**
 * Price cache and staleness ladder.
 *
 * One scheduled batched call covers every enabled coin; readers only ever touch
 * Redis, so user growth adds zero upstream requests. Staleness is explicit:
 * under 30s is normal, 30-60s is flagged `delayed`, over 60s blocks new opens
 * while closes stay allowed.
 */
@Injectable()
export class PriceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PriceService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private backoffUntil = 0;
  private readonly provider: PriceProvider;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly events: EventsService,
    private readonly settings: SettingsService,
    private readonly candles: CandleService,
  ) {
    this.provider = buildProvider();
  }

  /** Which feed is running, so readers can tell observed data from synthetic. */
  get providerName(): string {
    // For the fallback chain, the feed actually in use rather than "auto":
    // callers want to know where the numbers came from.
    const chain = this.provider as { activeName?: string };
    return chain.activeName ?? this.provider.name;
  }

  /** How the price source should be credited on the board. */
  get attribution(): string {
    return PROVIDER_LABELS[this.providerName] ?? `Data by ${this.providerName}`;
  }

  onModuleInit(): void {
    if (env.ENGINE_INLINE_PRICES) this.start();
  }

  private get isMock(): boolean {
    return this.provider.name === 'mock';
  }

  start(): void {
    if (this.timer) return;
    const cadence = this.isMock ? MOCK_TICK_MS : UPSTREAM_TICK_MS;
    this.logger.log(`price ingestion started with the ${this.provider.name} provider every ${cadence}ms`);
    void this.tick();
    this.timer = setInterval(() => void this.tick(), cadence);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (this.running || Date.now() < this.backoffUntil) return;
    const interval = await this.settings.num('price.pollInterval', env.PRICE_POLL_INTERVAL);
    if (!this.isMock) {
      // Budget guard: one upstream call per configured interval, no matter how
      // often the scheduler fires. The synthetic feed has no budget to protect.
      const last = Number((await this.redis.get('price:lastPoll')) ?? 0);
      if (Date.now() - last < interval * 1_000) return;
    }

    this.running = true;
    try {
      await this.poll();
      await this.redis.set('price:lastPoll', String(Date.now()), interval * 4);
    } catch (error) {
      const retryAfter = (error as { retryAfter?: number }).retryAfter ?? 0;
      const backoff = Math.max(retryAfter * 1_000, RATE_LIMIT_BACKOFF_MS) + Math.random() * 5_000;
      this.backoffUntil = Date.now() + backoff;
      this.logger.warn(`poll failed, backing off ${Math.round(backoff / 1000)}s: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }

  async poll(): Promise<void> {
    const coins = await this.prisma.coin.findMany({
      where: { enabled: true, maintenance: false },
      select: { id: true, symbol: true, coingeckoId: true, referencePrice: true },
    });
    if (coins.length === 0) return;

    const quotes = await this.provider.fetchPrices(
      coins.map((coin) => ({ ...coin, fallbackPrice: dec(coin.referencePrice.toFixed()) })),
    );
    const interval = await this.settings.num('price.pollInterval', env.PRICE_POLL_INTERVAL);
    void interval;

    for (const quote of quotes) {
      const coin = coins.find((entry) => entry.coingeckoId === quote.coingeckoId);
      if (!coin) continue;
      const payload = {
        coinId: coin.id,
        price: quote.price.toFixed(),
        change24h: quote.change24h.toFixed(),
        updatedAt: quote.updatedAt,
        // When we took the price, as distinct from when the feed last
        // refreshed its own cache. Staleness has to be judged on this: an
        // aggregator's cache timestamp is routinely a minute old even when the
        // poll just succeeded, which flagged every price on the board stale.
        observedAt: Date.now(),
      };
      await this.redis.setJson(`price:${coin.id}`, payload, PRICE_CACHE_TTL_SECONDS);
      this.events.publishBatched('ticker:all', { ...payload, stale: false }, 250);
    }

    // Pair tickers are published once per poll, after every coin price is in
    // the cache, so each frame carries a correctly quoted price.
    await this.publishPairTickers();
  }

  /**
   * One frame per enabled pair per poll.
   *
   * The price is always quoted in the quote asset, and the 24h move reported is
   * the base asset's, which is what a pair ticker means. Publishing once per
   * pair also keeps the batch window to a single payload, so subscribers get an
   * object rather than a coalesced array.
   */
  private async publishPairTickers(): Promise<void> {
    const pairs = await this.prisma.pair.findMany({ where: { enabled: true } });
    for (const pair of pairs) {
      const base = await this.getPrice(pair.baseCoinId);
      if (!base) continue;

      let price = Number(base.price);
      if (pair.quoteCoinId !== pair.baseCoinId) {
        const quote = await this.getPrice(pair.quoteCoinId);
        if (!quote) continue;
        const quotePrice = Number(quote.price);
        if (!(quotePrice > 0)) continue;
        price = price / quotePrice;
      }

      // Feed the candle tape with the same quoted price the ticker carries, so
      // the chart and the tape never disagree.
      //
      // Recorded at observation time, deliberately not at `base.updatedAt`.
      // That field is the upstream feed's own cache timestamp, which only moves
      // about once a minute; using it as the bar's time meant every poll in
      // between landed in the same bucket at the same price, so the chart
      // showed a single flat bar no matter how long the process ran.
      await this.candles.hydrate(pair.id);
      this.candles.record(pair.id, Number(price.toFixed(pair.priceDecimals)));

      this.events.publishBatched(
        `ticker:${pair.id}`,
        {
          pairId: pair.id,
          symbol: pair.symbol,
          price: price.toFixed(pair.priceDecimals),
          change24h: base.change24h,
          updatedAt: base.updatedAt,
          stale: false,
        },
        250,
      );
    }
  }

  async getPrice(coinId: string) {
    const cached = await this.redis.getJson<{
      price: string;
      change24h: string;
      updatedAt: number;
      observedAt?: number;
    }>(`price:${coinId}`);
    if (!cached) return null;
    // Age is measured from our own observation. Falling back to the feed's
    // timestamp keeps entries written before this field existed readable.
    return { ...cached, ageMs: Date.now() - (cached.observedAt ?? cached.updatedAt) };
  }

  /** Mark price for a pair in quote units, with the staleness verdict. */
  async pairPrice(
    pairId: string,
  ): Promise<{ price: Amount; ageMs: number; stale: 'FRESH' | 'DELAYED' | 'DOWN' } | null> {
    const pair = await this.prisma.pair.findUnique({
      where: { id: pairId },
      include: { baseCoin: true, quoteCoin: true },
    });
    if (!pair) return null;

    const injected = await this.prisma.priceInjection.findFirst({
      where: { pairId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (injected) return { price: dec(injected.price.toString()), ageMs: 0, stale: 'FRESH' };

    const base = await this.getPrice(pair.baseCoinId);
    if (!base) return null;
    let price = dec(base.price);
    let ageMs = base.ageMs;
    if (pair.quoteCoinId !== pair.baseCoinId) {
      const quote = await this.getPrice(pair.quoteCoinId);
      if (!quote) return null;
      price = price.div(dec(quote.price));
      ageMs = Math.max(ageMs, quote.ageMs);
    }
    const stale = ageMs > 60_000 ? 'DOWN' : ageMs > 30_000 ? 'DELAYED' : 'FRESH';
    return { price, ageMs, stale };
  }

  async tickers(): Promise<Ticker[]> {
    const coins = await this.prisma.coin.findMany({ where: { enabled: true }, select: { id: true, symbol: true } });
    const out: Ticker[] = [];
    for (const coin of coins) {
      const cached = await this.getPrice(coin.id);
      if (!cached) continue;
      out.push({
        coinId: coin.id,
        symbol: coin.symbol,
        price: cached.price,
        change24h: cached.change24h,
        updatedAt: cached.updatedAt,
        stale: cached.ageMs > 90_000,
      });
    }
    return out;
  }

  /** Admin price injection: overrides the mark for a window and propagates it. */
  async inject(pairId: string, price: Amount, ttlSeconds: number, note?: string) {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1_000);
    const row = await this.prisma.priceInjection.create({
      data: { pairId, price: price.toFixed(18), expiresAt, note },
    });
    const pair = await this.prisma.pair.findUnique({ where: { id: pairId } });
    if (pair) {
      this.events.publish(`ticker:${pairId}`, {
        pairId,
        symbol: pair.symbol,
        price: price.toFixed(),
        change24h: '0',
        updatedAt: Date.now(),
        stale: false,
        injected: true,
      });
    }
    return row;
  }

  onModuleDestroy(): void {
    this.stop();
  }
}
