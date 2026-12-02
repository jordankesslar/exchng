'use client';

import { useMemo } from 'react';
import { usePairs } from '../usePairs';
import { useCoinChanges, useTickers } from '../useLive';
import { CryptoIcon } from '../crypto/CryptoIcon';
import { fmtPrice, fmtSignedPct } from '@/lib/format';

/**
 * The tape across the very top of the app. The row is rendered twice and the
 * track is translated by half its width, so the loop has no visible seam and
 * needs no JavaScript per frame.
 */
export function PriceTickerStrip() {
  const { pairs } = usePairs();
  const ids = useMemo(() => pairs.map((p) => p.id), [pairs]);
  const tickers = useTickers(ids);
  const seed = useCoinChanges();

  if (pairs.length === 0) return null;

  const row = pairs.map((p) => {
    const live = tickers.get(p.id);
    const change = Number(live?.change24h ?? seed.get(p.base.symbol) ?? '0');
    return (
      <span key={p.id} className="flex shrink-0 items-center gap-2 px-4">
        <CryptoIcon symbol={p.base.symbol} url={p.base.logoUrl} size="xs" />
        <span className="text-[11px] font-semibold text-foreground">{p.base.symbol}</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {fmtPrice(live?.price ?? p.price, p.priceDecimals)}
        </span>
        <span
          className={`font-mono text-[11px] tabular-nums ${change >= 0 ? 'text-success' : 'text-danger'}`}
        >
          {fmtSignedPct(change)}
        </span>
      </span>
    );
  });

  return (
    <div className="relative overflow-hidden border-b border-border bg-card/80 py-1.5 backdrop-blur">
      <div className="animate-ticker-scroll flex w-max items-center">
        <span className="flex items-center" aria-label="Live prices">
          {row}
        </span>
        <span className="flex items-center" aria-hidden="true">
          {row}
        </span>
      </div>
    </div>
  );
}
