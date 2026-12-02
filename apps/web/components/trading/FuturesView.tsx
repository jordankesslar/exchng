'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCw, Zap } from 'lucide-react';
import { api } from '@/lib/api';
import type { DurationPosition, DurationTier } from '@/lib/types';
import { usePairs } from '../usePairs';
import { useCoinChanges, useTickers } from '../useLive';
import { useBalances, useValuedBalances } from '../useBalances';
import { TradingChart } from './TradingChart';
import { DurationTicket } from './DurationTicket';
import { Positions } from './Positions';
import { PairHeader } from './PairHeader';

/**
 * Fixed-time contracts. The chart is the centrepiece because the whole product
 * is "where does this price sit when the clock runs out" — the open contract's
 * realised path is drawn straight onto it rather than in a separate widget.
 */
export function FuturesView() {
  const { pairs, loading } = usePairs();
  const tradable = useMemo(() => pairs.filter((p) => p.durationEnabled), [pairs]);
  const ids = useMemo(() => tradable.map((p) => p.id), [tradable]);
  const tickers = useTickers(ids);
  const seed = useCoinChanges();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [tiers, setTiers] = useState<DurationTier[]>([]);
  const [positions, setPositions] = useState<DurationPosition[]>([]);
  const [active, setActive] = useState<DurationPosition | null>(null);
  const [showChart, setShowChart] = useState(true);
  const [refresh, setRefresh] = useState(0);

  const { rows } = useBalances(refresh);
  const { assets } = useValuedBalances(rows, pairs, tickers);
  const usdt = assets.find((a) => a.symbol === 'USDT')?.available ?? 0;

  useEffect(() => {
    if (tradable.length === 0) return;
    setActiveId((current) =>
      current && tradable.some((p) => p.id === current) ? current : tradable[0]!.id,
    );
  }, [tradable]);

  useEffect(() => {
    let alive = true;
    void Promise.allSettled([
      api.get<DurationTier[]>('/duration/tiers/me'),
      api.get<{ items: DurationPosition[] }>('/duration/positions'),
    ]).then(([t, p]) => {
      if (!alive) return;
      if (t.status === 'fulfilled' && Array.isArray(t.value)) setTiers(t.value);
      if (p.status === 'fulfilled') setPositions(p.value.items ?? []);
    });
    return () => {
      alive = false;
    };
  }, [refresh]);

  const pair = tradable.find((p) => p.id === activeId) ?? null;

  if (loading) {
    return (
      <div className="space-y-3 p-4">
        <div className="shimmer h-20 rounded-xl" />
        <div className="shimmer h-[420px] rounded-xl" />
      </div>
    );
  }

  if (!pair) {
    return (
      <p className="px-4 py-16 text-center text-sm text-muted-foreground">
        No duration market is enabled right now.
      </p>
    );
  }

  const live = tickers.get(pair.id);
  const change = Number(live?.change24h ?? seed.get(pair.base.symbol) ?? '0');

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="shrink-0 overflow-x-auto border-b border-border bg-card px-3 py-2">
        <div className="inline-flex min-w-max items-center gap-1 rounded-full bg-muted p-1">
          <Link
            href="/exchange"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold text-muted-foreground transition-all hover:bg-card/60 hover:text-foreground"
          >
            <RefreshCw size={14} />
            Spot
          </Link>
          <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-card px-4 py-1.5 text-sm font-semibold text-foreground shadow-sm">
            <Zap size={14} />
            Futures
          </span>
        </div>
      </div>

      <PairHeader
        pairs={tradable}
        pair={pair}
        live={live}
        change={change}
        kind="Duration contracts"
        onSelect={setActiveId}
      />

      <div className="flex min-h-0 w-full flex-1 flex-col gap-2 px-2 py-2 sm:gap-3 sm:px-3 sm:py-3">
        <div className="flex shrink-0 flex-col gap-2 sm:gap-3 lg:h-[520px] lg:flex-row">
          <button
            onClick={() => setShowChart((v) => !v)}
            className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-2.5 text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground lg:hidden"
          >
            <BarChart3 size={16} />
            <span className="text-xs font-medium">{showChart ? 'Hide chart' : 'Show chart'}</span>
          </button>

          {showChart && (
            <div className="h-[320px] min-h-0 flex-1 lg:h-full">
              <TradingChart
                pairId={pair.id}
                symbol={pair.symbol}
                decimals={pair.priceDecimals}
                position={active}
                className="h-full w-full"
              />
            </div>
          )}

          <div className="shrink-0 lg:w-[360px] xl:w-[400px]">
            <DurationTicket
              pair={pair}
              tiers={tiers}
              availableUsdt={usdt}
              livePrice={live?.price ?? pair.price}
              onOpened={(p) => {
                setPositions((prev) => [p, ...prev]);
                setRefresh((n) => n + 1);
              }}
            />
          </div>
        </div>

        <Positions
          positions={positions}
          onActive={setActive}
          onSettled={() => setRefresh((n) => n + 1)}
        />
      </div>
    </div>
  );
}
