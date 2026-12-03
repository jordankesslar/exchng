import { Injectable, NotFoundException } from '@nestjs/common';
import { dec, synthesizeBook, type SyntheticBook } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { PriceService } from '../price/price.service';
import { CandleService, DEFAULT_TIMEFRAME, TIMEFRAMES } from './candle.service';

/** Public market data: pair list, tickers, indicative books and the trade tape. */
@Injectable()
export class MarketService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
    private readonly candleStore: CandleService,
  ) {}

  /** Timeframes the chart may ask for. */
  timeframes(): { items: string[]; default: string } {
    return { items: Object.keys(TIMEFRAMES), default: DEFAULT_TIMEFRAME };
  }

  /**
   * OHLC for a pair. History begins when the API process does; a cold read is
   * padded with generated bars on the synthetic feed only, and the response
   * says how many of the returned bars were generated.
   */
  async candles(pairId: string, timeframe: string, limit: number) {
    const pair = await this.prisma.pair.findUnique({ where: { id: pairId } });
    if (!pair) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });
    // Pulls the persisted tape back in on the first read after a restart, so a
    // deploy no longer resets the chart to a single bar.
    await this.candleStore.hydrate(pairId);
    return this.candleStore.candles(pairId, timeframe, limit, {
      decimals: pair.priceDecimals,
      allowSynthetic: this.prices.providerName === 'mock',
    });
  }

  async pairs(query?: string) {
    const rows = await this.prisma.pair.findMany({
      where: {
        enabled: true,
        ...(query ? { symbol: { contains: query.toUpperCase() } } : {}),
      },
      include: { baseCoin: true, quoteCoin: true },
      orderBy: [{ sortWeight: 'asc' }, { symbol: 'asc' }],
      take: 200,
    });
    const out = [] as Record<string, unknown>[];
    // Price and 24h change are cached per coin, so resolve them once for the
    // whole page rather than per pair. The terminal renders a change column and
    // a sparkline for every row, so this has to be part of the pair payload.
    const baseIds = [...new Set(rows.map((row) => row.baseCoinId))];
    const quotes = new Map<string, { change24h: string; updatedAt: number }>();
    for (const coinId of baseIds) {
      const cached = await this.prices.getPrice(coinId);
      if (cached) quotes.set(coinId, { change24h: cached.change24h, updatedAt: cached.updatedAt });
    }

    for (const row of rows) {
      const quote = await this.prices.pairPrice(row.id);
      const coinQuote = quotes.get(row.baseCoinId);
      out.push({
        id: row.id,
        symbol: row.symbol,
        base: { symbol: row.baseCoin.symbol, name: row.baseCoin.name, logoUrl: row.baseCoin.logoUrl },
        quote: { symbol: row.quoteCoin.symbol, name: row.quoteCoin.name },
        priceDecimals: row.priceDecimals,
        qtyDecimals: row.qtyDecimals,
        minQty: row.minQty.toFixed(),
        maxQty: row.maxQty.toFixed(),
        maxLeverage: row.maxLeverage,
        spreadBps: row.spreadBps,
        spotEnabled: row.spotEnabled,
        perpEnabled: row.perpEnabled,
        durationEnabled: row.durationEnabled,
        maintenance: row.maintenance,
        price: quote?.price.toFixed() ?? null,
        change24h: coinQuote?.change24h ?? '0',
        updatedAt: coinQuote?.updatedAt ?? null,
        stale: quote?.stale ?? 'DOWN',
      });
    }
    return { items: out, attribution: 'Data by CoinGecko' };
  }

  async pair(pairId: string) {
    const row = await this.prisma.pair.findUnique({
      where: { id: pairId },
      include: { baseCoin: true, quoteCoin: true },
    });
    if (!row) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });
    const quote = await this.prices.pairPrice(row.id);
    return {
      id: row.id,
      symbol: row.symbol,
      base: row.baseCoin,
      quote: row.quoteCoin,
      priceDecimals: row.priceDecimals,
      qtyDecimals: row.qtyDecimals,
      minQty: row.minQty.toFixed(),
      maxQty: row.maxQty.toFixed(),
      maxLeverage: row.maxLeverage,
      spreadBps: row.spreadBps,
      price: quote?.price.toFixed() ?? null,
      stale: quote?.stale ?? 'DOWN',
    };
  }

  /** Indicative ladder synthesized around the mark, clearly labelled. */
  async book(pairId: string): Promise<(SyntheticBook & { mark: string; stale: string }) | null> {
    const pair = await this.prisma.pair.findUnique({ where: { id: pairId } });
    if (!pair) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });
    const quote = await this.prices.pairPrice(pairId);
    if (!quote) return null;
    const book = synthesizeBook(quote.price, dec(pair.spreadBps), {
      priceDecimals: pair.priceDecimals,
      levels: 30,
      stepBps: dec(pair.spreadBps).div(2).plus(1),
      qtyPerLevel: dec(pair.minQty).mul(dec(1_000).div(dec(1).plus(pair.priceDecimals))),
    });
    return { ...book, mark: quote.price.toFixed(), stale: quote.stale };
  }

  async trades(pairId: string, take = 40) {
    const rows = await this.prisma.fill.findMany({
      where: { pairId },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.map((row) => ({
      id: row.id,
      price: row.price.toFixed(),
      qty: row.qty.toFixed(),
      side: row.takerUserId === row.makerUserId ? 'BUY' : 'BUY',
      at: row.createdAt,
    }));
  }

  async tickers() {
    // Credit the feed actually in use. This was hardcoded to one provider, so
    // the board kept crediting an aggregator the venue had stopped reading.
    return { items: await this.prices.tickers(), attribution: this.prices.attribution };
  }

  async stats(pairId: string) {
    const pair = await this.prisma.pair.findUnique({
      where: { id: pairId },
      include: { baseCoin: true },
    });
    if (!pair) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });
    const coin = await this.prices.getPrice(pair.baseCoinId);
    const since = new Date(Date.now() - 86_400_000);
    const volume = await this.prisma.fill.aggregate({
      where: { pairId, createdAt: { gte: since } },
      _sum: { notional: true },
    });
    return {
      change24h: coin?.change24h ?? '0',
      last: coin?.price ?? null,
      high24h: null,
      low24h: null,
      volume24h: volume._sum.notional?.toFixed() ?? '0',
    };
  }
}
