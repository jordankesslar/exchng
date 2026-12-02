'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import type { Pair } from '@/lib/types';
import { usePairs } from '../usePairs';
import { useCoinChanges, useTickers, type LiveTicker } from '../useLive';
import { CryptoIcon } from '../crypto/CryptoIcon';
import { fmtPrice, fmtSignedPct } from '@/lib/format';

/** A price cell that replays its flash on every tick, the way a tape decays. */
function PriceCell({
  live,
  fallback,
  decimals,
}: {
  live?: LiveTicker;
  fallback: string | null;
  decimals: number;
}) {
  const dir = live?.dir ?? 'flat';
  return (
    <span
      key={live?.seq ?? 0}
      className={`inline-block rounded px-1 font-mono text-sm font-semibold tabular-nums text-foreground ${
        dir === 'up' ? 'tick-up' : dir === 'down' ? 'tick-down' : ''
      }`}
    >
      {fmtPrice(live?.price ?? fallback, decimals)}
    </span>
  );
}

export function MarketRow({
  pair,
  live,
  change,
}: {
  pair: Pair;
  live?: LiveTicker;
  change: number;
}) {
  return (
    <Link
      href={`/exchange?pair=${pair.symbol}`}
      className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/60"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <CryptoIcon symbol={pair.base.symbol} url={pair.base.logoUrl} size="md" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-foreground">
            {pair.base.symbol}
            <span className="text-muted-foreground">/{pair.quote.symbol}</span>
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {pair.base.name}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-3">
        <span className="text-right">
          <PriceCell live={live} fallback={pair.price} decimals={pair.priceDecimals} />
          <span
            className={`block font-mono text-[11px] tabular-nums ${
              change >= 0 ? 'text-success' : 'text-danger'
            }`}
          >
            {fmtSignedPct(change)}
          </span>
        </span>
        <ChevronRight size={14} className="text-muted-foreground" />
      </span>
    </Link>
  );
}

/**
 * The market board. `limit` trims it for the home page; the markets page shows
 * every pair with a filter, because that is the one place a trader goes
 * looking for a symbol by name.
 */
export function MarketTable({ limit, searchable = false }: { limit?: number; searchable?: boolean }) {
  const { pairs, loading } = usePairs();
  const ids = useMemo(() => pairs.map((p) => p.id), [pairs]);
  const tickers = useTickers(ids);
  const seed = useCoinChanges();
  const [q, setQ] = useState('');

  const rows = useMemo(() => {
    const needle = q.trim().toUpperCase();
    const filtered = needle
      ? pairs.filter(
          (p) => p.symbol.includes(needle) || p.base.name.toUpperCase().includes(needle),
        )
      : pairs;
    return limit ? filtered.slice(0, limit) : filtered;
  }, [pairs, q, limit]);

  return (
    <div>
      {searchable && (
        <div className="border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 rounded-xl border border-border bg-input/40 px-3 py-2">
            <Search size={14} className="shrink-0 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search markets"
              aria-label="Search markets"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
            />
          </div>
        </div>
      )}

      {loading && (
        <div className="divide-y divide-border">
          {Array.from({ length: limit ?? 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <span className="shimmer h-7 w-7 rounded-full" />
              <span className="flex-1 space-y-1.5">
                <span className="shimmer block h-3 w-24 rounded" />
                <span className="shimmer block h-2.5 w-16 rounded" />
              </span>
              <span className="shimmer h-4 w-20 rounded" />
            </div>
          ))}
        </div>
      )}

      {!loading && rows.length === 0 && (
        <p className="px-4 py-8 text-center text-xs text-muted-foreground">
          {q ? `No market matches “${q}”` : 'No markets available'}
        </p>
      )}

      {!loading && rows.length > 0 && (
        <div className="divide-y divide-border">
          {rows.map((p) => (
            <MarketRow
              key={p.id}
              pair={p}
              live={tickers.get(p.id)}
              change={Number(tickers.get(p.id)?.change24h ?? seed.get(p.base.symbol) ?? '0')}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Three big cards for the watched symbols, above the full board. */
export function Watchlist({ symbols }: { symbols: string[] }) {
  const { pairs, loading } = usePairs();
  const picks = useMemo(
    () =>
      symbols
        .map((s) => pairs.find((p) => p.base.symbol === s && p.quote.symbol === 'USDT'))
        .filter((p): p is Pair => Boolean(p)),
    [pairs, symbols],
  );
  const tickers = useTickers(useMemo(() => picks.map((p) => p.id), [picks]));
  const seed = useCoinChanges();

  if (loading) {
    return (
      <div className="grid grid-cols-3 gap-3">
        {symbols.map((s) => (
          <div key={s} className="shimmer h-[86px] rounded-2xl" />
        ))}
      </div>
    );
  }

  if (picks.length === 0) return null;

  return (
    <div className="grid grid-cols-3 gap-3">
      {picks.map((p) => {
        const live = tickers.get(p.id);
        const change = Number(live?.change24h ?? seed.get(p.base.symbol) ?? '0');
        return (
          <Link
            key={p.id}
            href={`/exchange?pair=${p.symbol}`}
            className="rounded-2xl border border-border bg-card p-3 shadow-sm transition-colors hover:border-primary/40"
          >
            <span className="mb-2 flex items-center gap-2">
              <CryptoIcon symbol={p.base.symbol} url={p.base.logoUrl} size="sm" />
              <span className="truncate text-xs font-semibold text-foreground">
                {p.base.symbol}
              </span>
            </span>
            <span className="block font-mono text-sm font-bold tabular-nums text-foreground">
              {fmtPrice(live?.price ?? p.price, p.priceDecimals)}
            </span>
            <span
              className={`block font-mono text-[11px] tabular-nums ${
                change >= 0 ? 'text-success' : 'text-danger'
              }`}
            >
              {fmtSignedPct(change)}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
