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
