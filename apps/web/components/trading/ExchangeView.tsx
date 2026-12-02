'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCw, Zap } from 'lucide-react';
import { usePairs } from '../usePairs';
import { useCoinChanges, useTickers } from '../useLive';
import { useBalances, useValuedBalances } from '../useBalances';
import { TradingChart } from './TradingChart';
import { OrderBook } from './OrderBook';
import { SpotTicket } from './SpotTicket';
import { SpotActivity } from './SpotActivity';
import { PairHeader } from './PairHeader';

/**
 * Spot trading. Chart and book sit side by side above the ticket, which is the
 * layout a desk expects; on a phone the chart collapses behind a toggle so the
 * ticket and the book — the two things you actually touch — stay above the
 * fold.
 */
export function ExchangeView() {
  const params = useSearchParams();
  const wanted = params.get('pair');
  const { pairs, loading } = usePairs();
  const spot = useMemo(() => pairs.filter((p) => p.spotEnabled), [pairs]);
  const ids = useMemo(() => spot.map((p) => p.id), [spot]);
  const tickers = useTickers(ids);
  const seed = useCoinChanges();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [showChart, setShowChart] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  const { rows } = useBalances(refresh);
  const { assets } = useValuedBalances(rows, pairs, tickers);

  // A ?pair= deep link wins once, then the in-page selector takes over.
  useEffect(() => {
    if (spot.length === 0) return;
    setActiveId((current) => {
      if (current && spot.some((p) => p.id === current)) return current;
      const match = wanted ? spot.find((p) => p.symbol === wanted) : undefined;
      return (match ?? spot[0]!).id;
    });
  }, [spot, wanted]);

  const pair = spot.find((p) => p.id === activeId) ?? null;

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
        No spot market is enabled right now.
      </p>
    );
  }

  const live = tickers.get(pair.id);
  const change = Number(live?.change24h ?? seed.get(pair.base.symbol) ?? '0');
  const base = assets.find((a) => a.symbol === pair.base.symbol);
  const quote = assets.find((a) => a.symbol === pair.quote.symbol);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Mode tabs — spot lives here, the timed book is its own surface */}
      <div className="shrink-0 overflow-x-auto border-b border-border bg-card px-3 py-2">
        <div className="inline-flex min-w-max items-center gap-1 rounded-full bg-muted p-1">
          <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-card px-4 py-1.5 text-sm font-semibold text-foreground shadow-sm">
            <RefreshCw size={14} />
            Spot
          </span>
          <Link
            href="/futures"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold text-muted-foreground transition-all hover:bg-card/60 hover:text-foreground"
          >
            <Zap size={14} />
            Futures
          </Link>
        </div>
      </div>

      <PairHeader
        pairs={spot}
        pair={pair}
        live={live}
        change={change}
        kind="Spot trading"
        onSelect={(id) => {
          setActiveId(id);
          setPicked(null);
        }}
      />

      <div className="flex min-h-0 w-full flex-1 flex-col gap-2 px-2 py-2 sm:gap-3 sm:px-3 sm:py-3">
        {/* Chart + book */}
        <div className="flex shrink-0 flex-col gap-2 sm:gap-3 md:h-[480px] md:flex-row lg:h-[520px]">
          <button
            onClick={() => setShowChart((v) => !v)}
            className="order-0 flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-2.5 text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground md:hidden"
          >
            <BarChart3 size={16} />
            <span className="text-xs font-medium">{showChart ? 'Hide chart' : 'Show chart'}</span>
          </button>

          <div className="order-1 hidden min-h-0 flex-1 md:block md:h-full">
            <TradingChart
              pairId={pair.id}
              symbol={pair.symbol}
              decimals={pair.priceDecimals}
              className="h-full w-full"
            />
          </div>

          {showChart && (
            <div className="order-1 h-[320px] md:hidden">
              <TradingChart
                pairId={pair.id}
                symbol={pair.symbol}
                decimals={pair.priceDecimals}
                className="h-full w-full"
              />
            </div>
          )}

          <div className="order-2 h-[380px] min-h-0 shrink-0 rounded-xl border border-border bg-card md:h-full md:w-[300px] lg:w-[340px]">
            <OrderBook
              pairId={pair.id}
              symbol={pair.base.symbol}
              decimals={pair.priceDecimals}
              className="h-full"
              onPickPrice={setPicked}
            />
          </div>
        </div>

        {/* Ticket + holdings */}
        <div className="flex flex-col gap-2 sm:gap-3 lg:flex-row lg:items-start">
          <div className="shrink-0 lg:sticky lg:top-24 lg:w-[360px] xl:w-[400px]">
            <SpotTicket
              pair={pair}
              livePrice={live?.price ?? pair.price}
              baseAvailable={base?.available ?? 0}
              quoteAvailable={quote?.available ?? 0}
              suggestedPrice={picked}
              onDone={() => setRefresh((n) => n + 1)}
            />
          </div>

          <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3">
              <span className="text-sm font-semibold text-foreground">Balances</span>
            </div>
            {assets.filter((a) => a.total > 0).length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                No funded assets yet
              </p>
            ) : (
              <table className="w-full text-left">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Asset</th>
                    <th className="px-4 py-2 text-right font-medium">Available</th>
                    <th className="px-4 py-2 text-right font-medium">Locked</th>
                    <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {assets
                    .filter((a) => a.total > 0)
                    .map((a) => (
                      <tr key={a.symbol}>
                        <td className="px-4 py-2.5 text-sm font-medium text-foreground">
                          {a.symbol}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-foreground">
                          {a.available.toLocaleString('en-US', { maximumFractionDigits: 8 })}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {a.locked.toLocaleString('en-US', { maximumFractionDigits: 8 })}
                        </td>
                        <td className="hidden px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground sm:table-cell">
                          ${a.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Everything placed and everything filled, open and closed alike. */}
        <SpotActivity
          refresh={refresh}
          symbol={pair.symbol}
          onChanged={() => setRefresh((n) => n + 1)}
        />
      </div>
    </div>
  );
}
