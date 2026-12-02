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
