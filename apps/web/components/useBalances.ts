'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import type { BalanceRow, Pair } from '@/lib/types';
import type { LiveTicker } from './useLive';

const STABLES = new Set(['USDT', 'USDC', 'DAI', 'BUSD', 'USD']);

export function useBalances(refreshKey = 0): { rows: BalanceRow[]; loading: boolean } {
  const [rows, setRows] = useState<BalanceRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api
      .get<{ items: BalanceRow[] }>('/account/summary')
      .then((res) => {
        if (!alive) return;
        setRows(res.items ?? []);
      })
      .catch(() => {
        /* an unauthenticated or offline read leaves the last figures on screen */
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  return { rows, loading };
}

export interface Valued {
  symbol: string;
  available: number;
  locked: number;
  staked: number;
  total: number;
  price: number;
  usd: number;
}

/**
 * Values each balance in USD using the live quote for its USDT pair, falling
 * back to the pair's last REST price. Stablecoins are pegged at 1 rather than
 * routed through a pair, so a holding of USDT is never mispriced by a spread.
 */
export function useValuedBalances(
  rows: BalanceRow[],
  pairs: Pair[],
  tickers: Map<string, LiveTicker>,
): { assets: Valued[]; totalUsd: number; availableUsd: number } {
  return useMemo(() => {
    const priceOf = (symbol: string): number => {
      if (STABLES.has(symbol)) return 1;
      const pair = pairs.find(
        (p) => p.base.symbol === symbol && STABLES.has(p.quote.symbol),
      );
      if (!pair) return 0;
      const live = tickers.get(pair.id)?.price ?? pair.price;
      const n = Number(live);
      return Number.isFinite(n) ? n : 0;
    };

    const assets: Valued[] = rows.map((r) => {
      const available = Number(r.available) || 0;
      const locked = Number(r.locked) || 0;
      const staked = Number(r.staked) || 0;
      const total = available + locked + staked;
      const price = priceOf(r.symbol);
      return { symbol: r.symbol, available, locked, staked, total, price, usd: total * price };
    });

    assets.sort((a, b) => b.usd - a.usd);

    return {
      assets,
      totalUsd: assets.reduce((sum, a) => sum + a.usd, 0),
      availableUsd: assets.reduce((sum, a) => sum + a.available * a.price, 0),
    };
  }, [rows, pairs, tickers]);
}
