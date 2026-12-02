'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Pair } from '@/lib/types';
import type { LiveTicker } from '../useLive';
import { CryptoIcon } from '../crypto/CryptoIcon';
import { fmtPrice, fmtSignedPct } from '@/lib/format';

/**
 * The pair selector and the live mark, which together say what you are looking
 * at. The stats strip below it carries only figures the backend actually
 * publishes — there is no 24h high/low or volume on this feed, so none is
 * invented to fill the row.
 */
export function PairHeader({
  pairs,
  pair,
  live,
  change,
  kind,
  onSelect,
}: {
  pairs: Pair[];
  pair: Pair;
  live?: LiveTicker;
  change: number;
  /** Names the product, so the same header serves spot and duration. */
  kind: string;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const price = live?.price ?? pair.price;
  const dir = live?.dir ?? 'flat';

  return (
    <div className="shrink-0 border-b border-border bg-card">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="relative flex min-w-0 items-center gap-3">
          <CryptoIcon symbol={pair.base.symbol} url={pair.base.logoUrl} size="lg" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="flex items-center gap-1.5 rounded-md border border-border bg-muted px-3 py-1 text-sm font-semibold text-foreground transition-colors hover:bg-muted/70"
              >
                {pair.symbol}
                <ChevronDown
                  size={14}
                  className={`text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
                />
              </button>
              <span className="hidden text-xs text-muted-foreground sm:inline">{kind}</span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {pair.base.name} / {pair.quote.name}
            </p>
          </div>

          {open && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
              <div className="absolute left-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-xl border border-border bg-popover shadow-lg">
                <div className="custom-scrollbar max-h-72 overflow-y-auto">
                  {pairs.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        onSelect(p.id);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between px-4 py-2.5 text-left transition-colors hover:bg-muted ${
                        p.id === pair.id ? 'bg-muted text-foreground' : 'text-foreground/80'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <CryptoIcon symbol={p.base.symbol} url={p.base.logoUrl} size="xs" />
                        <span className="text-sm font-semibold">{p.base.symbol}</span>
                        <span className="text-sm text-muted-foreground">/{p.quote.symbol}</span>
                      </span>
                      {p.id === pair.id && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="shrink-0 text-right">
          <span
            key={live?.seq ?? 0}
            className={`block rounded px-1 font-mono text-lg font-bold tabular-nums md:text-xl ${
              dir === 'up' ? 'tick-up' : dir === 'down' ? 'tick-down' : ''
            } ${change >= 0 ? 'text-success' : 'text-danger'}`}
          >
            {fmtPrice(price, pair.priceDecimals)}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {fmtSignedPct(change)} · 24h
          </span>
        </div>
      </div>

      <div className="flex items-center gap-4 overflow-x-auto border-t border-border px-4 py-2 text-[11px]">
        <Stat label="Spread" value={`${pair.spreadBps} bps`} />
        <Stat label="Min size" value={`${fmtPrice(pair.minQty, pair.qtyDecimals)}`} />
        <Stat label="Max leverage" value={`${pair.maxLeverage}×`} />
        <Stat
          label="Feed"
          value={pair.stale === 'FRESH' ? 'Live' : pair.stale === 'DELAYED' ? 'Delayed' : 'Down'}
          tone={pair.stale === 'FRESH' ? 'ok' : pair.stale === 'DELAYED' ? 'warn' : 'bad'}
        />
        {pair.maintenance && <Stat label="Status" value="Maintenance" tone="warn" />}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'ok' | 'warn' | 'bad';
}) {
  const color =
    tone === 'ok'
      ? 'text-success'
      : tone === 'warn'
        ? 'text-warning'
        : tone === 'bad'
          ? 'text-danger'
          : 'text-foreground';
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-mono tabular-nums ${color}`}>{value}</span>
    </span>
  );
}
