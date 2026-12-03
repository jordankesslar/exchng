import { Injectable, Logger } from '@nestjs/common';
import { dec, type Amount } from '@exchange/core';
import { env } from '../config';

/**
 * Price providers.
 *
 * The browser never talks to CoinGecko: one scheduler owns all upstream traffic
 * and writes Redis. Both implementations satisfy the same interface so CI and
 * offline development run on the synthetic feed.
 */
export interface CoinRef {
  id: string;
  coingeckoId: string;
  symbol: string;
  fallbackPrice: Amount;
}

export interface ProviderQuote {
  coingeckoId: string;
  price: Amount;
  change24h: Amount;
  updatedAt: number;
}

export interface PriceProvider {
  readonly name: string;
  fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]>;
}

@Injectable()
export class MockPriceProvider implements PriceProvider {
  readonly name = 'mock';
  private readonly state = new Map<string, number>();

  async fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]> {
    const now = Date.now();
    return coins.map((coin) => {
      const anchor = Number(coin.fallbackPrice.toString());
      // Dollar-pegged assets must stay pegged: every quote price is derived by
      // dividing by the quote coin, so letting a stablecoin wander would move
      // every pair on the board.
      const pegged = Math.abs(anchor - 1) < 0.02;
      const spread = pegged ? 0 : 0.06;
      const volatility = pegged ? 0.00008 : 0.0016;
      const pull = pegged ? 0.08 : 0.006;

      // Non-pegged coins start the session somewhere off their reference so the
      // board opens with a spread of real-looking 24h moves, not a column of
      // zeroes.
      const current =
        this.state.get(coin.id) ?? anchor * (1 + (Math.random() - 0.5) * spread);
      // Random walk with a pull back to the reference: light enough to let a
      // coin sit a percent or two away for minutes, strong enough that the feed
      // never drifts off to nothing.
      const drift = (Math.random() - 0.5) * volatility;
      const next = Math.max(current * (1 + drift) + (anchor - current) * pull, 0.00000001);
      this.state.set(coin.id, next);
      return {
        coingeckoId: coin.coingeckoId,
        price: dec(next.toFixed(8)),
        change24h: dec(((next / Number(coin.fallbackPrice.toString()) - 1) * 100).toFixed(4)),
        updatedAt: now,
      };
    });
  }
}

/**
 * Spot prices from a public exchange ticker.
 *
 * CoinGecko's `simple/price` is an aggregator cache: it refreshes roughly once
 * a minute and rounds a high-priced asset to whole units, so a chart built on
 * it is flat between refreshes and steps by whole dollars when it does move.
 * An exchange ticker quotes continuously at full precision, which is what a
 * candle chart needs to look like anything at all.
 *
 * Symbols are derived as `<SYMBOL>USDT`, the near-universal quote on spot
 * venues, and a coin with no such market is skipped rather than guessed at.
 * A dollar-pegged quote asset is reported as its peg: asking a USDT market for
 * the price of USDT is circular.
 */
@Injectable()
export class ExchangeTickerProvider implements PriceProvider {
  readonly name = 'binance';
  private readonly logger = new Logger(ExchangeTickerProvider.name);
  private warned = false;
  private listed: Set<string> | null = null;
  private listedAt = 0;

  /**
   * Every symbol the ticker source actually quotes.
   *
   * Read from the all-symbols price endpoint, which is a fraction of the size
   * of the full exchange-info document and is the cheapest way to learn the
   * set. Cached for six hours: listings change rarely, and this is only here
   * to keep an unlisted symbol out of the batch request.
   */
  private async listedSymbols(): Promise<Set<string>> {
    if (this.listed && Date.now() - this.listedAt < 6 * 3600_000) return this.listed;
    const res = await fetch(`${env.EXCHANGE_TICKER_BASE_URL}/api/v3/ticker/price`, {
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`exchange ticker symbol list ${res.status}`);
    const rows = (await res.json()) as { symbol?: string }[];
    const set = new Set<string>();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (typeof row?.symbol === 'string') set.add(row.symbol);
    }
    if (set.size === 0) throw new Error('exchange ticker returned no symbols');
    this.listed = set;
    this.listedAt = Date.now();
    return set;
  }

  async fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]> {
    if (coins.length === 0) return [];

    const wanted = new Map<string, CoinRef[]>();
    const quotes: ProviderQuote[] = [];

    for (const coin of coins) {
      const symbol = coin.symbol.toUpperCase();
      if (symbol === 'USDT') {
        // The unit the rest of the board is quoted in.
        quotes.push({
          coingeckoId: coin.coingeckoId,
          price: dec('1'),
          change24h: dec('0'),
          updatedAt: Date.now(),
        });
        continue;
      }
      const market = `${symbol}USDT`;
      const list = wanted.get(market) ?? [];
      list.push(coin);
      wanted.set(market, list);
    }

    if (wanted.size === 0) return quotes;

    // The batch endpoint rejects the whole request with a 400 if any single
    // symbol is not listed, so one unlisted coin on the board would take the
    // entire price feed down. Markets are checked against the venue's own
    // symbol list first, and anything unlisted is dropped from the request.
    const listed = await this.listedSymbols();
    const markets = [...wanted.keys()].filter((market) => listed.has(market));
    if (markets.length === 0) {
      this.logger.warn('no configured coin has a spot market on the ticker source');
      return quotes;
    }

    const url = new URL(`${env.EXCHANGE_TICKER_BASE_URL}/api/v3/ticker/24hr`);
    url.searchParams.set('symbols', JSON.stringify(markets));

    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (response.status === 429 || response.status === 418) {
      const retryAfter = Number(response.headers.get('retry-after') ?? '30');
      const error = new Error(`exchange ticker rate limited, retry in ${retryAfter}s`);
      (error as Error & { retryAfter?: number }).retryAfter = retryAfter;
      throw error;
    }
    if (!response.ok) throw new Error(`exchange ticker ${response.status}`);

    const body = (await response.json()) as
      | { symbol?: string; lastPrice?: string; priceChangePercent?: string; closeTime?: number }[]
      | { symbol?: string; lastPrice?: string; priceChangePercent?: string; closeTime?: number };
    const rows = Array.isArray(body) ? body : [body];

    const seen = new Set<string>();
    for (const row of rows) {
      const market = row?.symbol;
      const last = Number(row?.lastPrice);
      if (!market || !Number.isFinite(last) || last <= 0) continue;
      seen.add(market);
      for (const coin of wanted.get(market) ?? []) {
        quotes.push({
          coingeckoId: coin.coingeckoId,
          price: dec(last.toFixed(8)),
          change24h: dec(Number(row.priceChangePercent ?? 0).toFixed(4)),
          // The venue's own close time when present, otherwise now. The candle
          // tape ignores this and stamps its own observation time.
          updatedAt: row.closeTime && row.closeTime > 0 ? row.closeTime : Date.now(),
        });
      }
    }

    // Said once, not every poll: a coin with no spot market here is a
    // configuration fact, not an incident.
    if (!this.warned) {
      const missing = [...wanted.keys()].filter((market) => !seen.has(market));
      this.warned = true;
      if (missing.length > 0) {
        this.logger.warn(`no spot market for ${missing.join(', ')} — those coins keep their reference price`);
      }
    }

    return quotes;
  }
}

/**
 * Spot prices from a second public exchange, reached in one call.
 *
 * Unlike the batch-by-symbol endpoint, this returns every spot instrument and
 * the wanted markets are picked out of the result. That removes a whole class
 * of failure: there is no request to malform, so a coin with no market here is
 * simply absent instead of rejecting the request for every other coin.
 */
@Injectable()
export class BybitTickerProvider implements PriceProvider {
  readonly name = 'bybit';
  private readonly logger = new Logger(BybitTickerProvider.name);
  private warned = false;

  async fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]> {
    if (coins.length === 0) return [];

    const res = await fetch(`${env.BYBIT_BASE_URL}/v5/market/tickers?category=spot`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`bybit ${res.status}`);
    const body = (await res.json()) as {
      retCode?: number;
      result?: { list?: { symbol?: string; lastPrice?: string; price24hPcnt?: string }[] };
    };
    if (body.retCode !== 0) throw new Error(`bybit retCode ${body.retCode}`);

    const byMarket = new Map<string, { last: number; changePct: number }>();
    for (const row of body.result?.list ?? []) {
      const last = Number(row.lastPrice);
      if (!row.symbol || !Number.isFinite(last) || last <= 0) continue;
      // `price24hPcnt` is a ratio, not a percentage.
      byMarket.set(row.symbol, { last, changePct: Number(row.price24hPcnt ?? 0) * 100 });
    }
    if (byMarket.size === 0) throw new Error('bybit returned no spot tickers');

    const quotes: ProviderQuote[] = [];
    const missing: string[] = [];
    const now = Date.now();

    for (const coin of coins) {
      const symbol = coin.symbol.toUpperCase();
      if (symbol === 'USDT') {
        quotes.push({ coingeckoId: coin.coingeckoId, price: dec('1'), change24h: dec('0'), updatedAt: now });
        continue;
      }
      const hit = byMarket.get(`${symbol}USDT`);
      if (!hit) {
        missing.push(symbol);
        continue;
      }
      quotes.push({
        coingeckoId: coin.coingeckoId,
        price: dec(hit.last.toFixed(8)),
        change24h: dec(hit.changePct.toFixed(4)),
        updatedAt: now,
      });
    }

    if (!this.warned) {
      this.warned = true;
      if (missing.length > 0) {
        this.logger.warn(`no spot market for ${missing.join(', ')} — those coins keep their reference price`);
      }
    }
    return quotes;
  }
}

/**
 * Kraken names the same asset differently from everyone else, and the quote
 * leg is spelled several ways depending on when the market was listed.
 */
const KRAKEN_ALIAS: Record<string, string> = {
  BTC: 'XBT',
  DOGE: 'XDG',
  MATIC: 'POL',
};

/**
 * Spot prices from a venue that serves the United States.
 *
 * This is the feed of last resort before the aggregator, and in practice the
 * only continuous one available to a US-hosted deployment: the other public
 * exchange APIs answer HTTP 451 there.
 *
 * All tickers come back in one call, so the wanted markets are picked out of
 * the result and an unlisted coin cannot break the request. Market names are
 * resolved against the response itself rather than constructed blindly,
 * because the legacy and modern spellings coexist -- Bitcoin against dollars
 * is `XXBTZUSD`, Solana against dollars is `SOLUSD`.
 */
@Injectable()
export class KrakenTickerProvider implements PriceProvider {
  readonly name = 'kraken';
  private readonly logger = new Logger(KrakenTickerProvider.name);
  private warned = false;

  async fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]> {
    if (coins.length === 0) return [];

    const res = await fetch(`${env.KRAKEN_BASE_URL}/0/public/Ticker`, {
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`kraken ${res.status}`);
    const body = (await res.json()) as {
      error?: string[];
      result?: Record<string, { c?: string[]; o?: string }>;
    };
    if (body.error?.length) throw new Error(`kraken ${body.error.join(', ')}`);
    const result = body.result ?? {};
    if (Object.keys(result).length === 0) throw new Error('kraken returned no tickers');

    const quotes: ProviderQuote[] = [];
    const missing: string[] = [];
    const now = Date.now();

    for (const coin of coins) {
      const symbol = coin.symbol.toUpperCase();
      const base = KRAKEN_ALIAS[symbol] ?? symbol;
      // Dollar markets first: coin prices are held in USD and divided to quote
      // a pair, so a USD market is the right leg. The stablecoin legs are a
      // fallback for an asset with no direct dollar market.
      const key = [`${base}USD`, `X${base}ZUSD`, `${base}ZUSD`, `${base}USDT`, `${base}USDC`].find(
        (candidate) => result[candidate]?.c?.[0] !== undefined,
      );
      if (!key) {
        missing.push(symbol);
        continue;
      }

      const row = result[key] as { c?: string[]; o?: string };
      const last = Number(row.c?.[0]);
      const open = Number(row.o);
      if (!Number.isFinite(last) || last <= 0) {
        missing.push(symbol);
        continue;
      }
      // Kraken reports today's opening price rather than a rolling 24h move,
      // so the change is derived from it.
      const changePct = Number.isFinite(open) && open > 0 ? (last / open - 1) * 100 : 0;

      quotes.push({
        coingeckoId: coin.coingeckoId,
        price: dec(last.toFixed(8)),
        change24h: dec(changePct.toFixed(4)),
        updatedAt: now,
      });
    }

    if (!this.warned) {
      this.warned = true;
      if (missing.length > 0) {
        this.logger.warn(`no dollar market for ${missing.join(', ')} — those coins keep their reference price`);
      }
    }
    return quotes;
  }
}

/**
 * Tries several feeds in order and uses the first that answers.
 *
 * This exists because a public exchange API is not reachable from everywhere:
 * the preferred source returns HTTP 451 from some hosting regions, and the
 * first deployment that hit one was left with no prices at all. A white-label
 * install should not need somebody to work out which venue its datacentre is
 * allowed to talk to, so the process finds out for itself and says which one
 * it settled on.
 *
 * The preferred source is re-probed periodically, so a temporary outage does
 * not pin the venue to a worse feed for the life of the process.
 */
@Injectable()
export class FallbackPriceProvider implements PriceProvider {
  readonly name = 'auto';
  private readonly logger = new Logger(FallbackPriceProvider.name);
  private active = 0;
  private lastProbe = Date.now();
  private announced = '';

  constructor(private readonly chain: PriceProvider[]) {}

  /** The feed currently in use, for anything that reports provenance. */
  get activeName(): string {
    return this.chain[this.active]?.name ?? 'none';
  }

  async fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]> {
    if (this.chain.length === 0) return [];

    // Periodically start again from the top, so a feed that was briefly
    // unreachable is not written off for good.
    if (this.active !== 0 && Date.now() - this.lastProbe > PROBE_EVERY_MS) {
      this.lastProbe = Date.now();
      this.active = 0;
    }

    const order = [
      ...this.chain.slice(this.active),
      ...this.chain.slice(0, this.active),
    ];
    const failures: string[] = [];

    for (const provider of order) {
      try {
        const quotes = await provider.fetchPrices(coins);
        if (quotes.length === 0) {
          failures.push(`${provider.name}: no quotes`);
          continue;
        }
        const index = this.chain.indexOf(provider);
        if (index !== this.active) {
          this.active = index;
          this.lastProbe = Date.now();
        }
        if (this.announced !== provider.name) {
          this.announced = provider.name;
          // The reason each skipped feed was skipped, said once per change of
          // feed. Without it a silent fallback looks like the preferred feed
          // simply working, and the actual cause -- a regional block, say --
          // never reaches anybody.
          const why = failures.length > 0 ? ` (skipped ${failures.join('; ')})` : '';
          this.logger.log(`price feed: using ${provider.name}${why}`);
        }
        return quotes;
      } catch (error) {
        failures.push(`${provider.name}: ${String((error as Error).message ?? error)}`);
      }
    }

    // Every feed failed, so this has to throw: the caller's backoff is what
    // stops it hammering all of them every tick.
    throw new Error(`no price feed answered — ${failures.join('; ')}`);
  }
}

/** How long before the preferred feed is tried again after a failover. */
const PROBE_EVERY_MS = 10 * 60_000;

@Injectable()
export class CoinGeckoProvider implements PriceProvider {
  readonly name = 'coingecko';
  private readonly logger = new Logger(CoinGeckoProvider.name);

  async fetchPrices(coins: CoinRef[]): Promise<ProviderQuote[]> {
    if (coins.length === 0) return [];
    const ids = [...new Set(coins.map((coin) => coin.coingeckoId))].join(',');
    const url = new URL(`${env.COINGECKO_BASE_URL}/simple/price`);
    url.searchParams.set('ids', ids);
    url.searchParams.set('vs_currencies', 'usd');
    url.searchParams.set('include_24hr_change', 'true');
    url.searchParams.set('include_last_updated_at', 'true');

    const response = await fetch(url, {
      headers: env.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': env.COINGECKO_API_KEY } : {},
      signal: AbortSignal.timeout(8_000),
    });

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after') ?? '30');
      const error = new Error(`CoinGecko rate limited, retry in ${retryAfter}s`);
      (error as Error & { retryAfter?: number }).retryAfter = retryAfter;
      throw error;
    }
    if (!response.ok) throw new Error(`CoinGecko ${response.status}`);

    const body = (await response.json()) as Record<
      string,
      { usd?: number; usd_24h_change?: number; last_updated_at?: number }
    >;

    const quotes: ProviderQuote[] = [];
    for (const coin of coins) {
      const entry = body[coin.coingeckoId];
      if (!entry?.usd) continue;
      quotes.push({
        coingeckoId: coin.coingeckoId,
        price: dec(entry.usd.toFixed(8)),
        change24h: dec((entry.usd_24h_change ?? 0).toFixed(4)),
        updatedAt: (entry.last_updated_at ?? Date.now() / 1000) * 1000,
      });
    }
    this.logger.debug(`fetched ${quotes.length} quotes`);
    return quotes;
  }
}
