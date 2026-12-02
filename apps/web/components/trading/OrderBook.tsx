'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { Book } from '@/lib/types';
import { fmtAmount, fmtPrice } from '@/lib/format';

/**
 * The free upstream carries no real depth, so the venue synthesises an
 * indicative ladder around the mark. It says so on the panel rather than
 * passing itself off as a matched book, and it polls on a light interval
 * instead of streaming.
 */
export function OrderBook({
  pairId,
  symbol,
  decimals,
  className = '',
  onPickPrice,
}: {
  pairId: string;
  symbol: string;
  decimals: number;
  className?: string;
  onPickPrice?: (price: string) => void;
}) {
  const [book, setBook] = useState<Book | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const b = await api.get<Book | null>(`/market/pairs/${pairId}/book`);
        if (alive) setBook(b);
      } catch {
        /* keep the last ladder on screen */
      }
    };
    void load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pairId]);

  const asks = (book?.asks ?? []).slice(0, 10).reverse();
  const bids = (book?.bids ?? []).slice(0, 10);
  const maxQty = Math.max(1, ...asks.map((l) => Number(l.qty)), ...bids.map((l) => Number(l.qty)));

  const Row = ({
    price,
    qty,
    side,
  }: {
    price: string;
    qty: string;
    side: 'bid' | 'ask';
  }) => (
    <button
      type="button"
      onClick={() => onPickPrice?.(price)}
      className="relative flex w-full items-center justify-between px-3 py-[3px] text-left transition-colors hover:bg-muted/60"
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 right-0 ${side === 'bid' ? 'bg-success/10' : 'bg-danger/10'}`}
        style={{ width: `${(Number(qty) / maxQty) * 100}%` }}
      />
      <span
        className={`relative font-mono text-[11px] tabular-nums ${
          side === 'bid' ? 'text-success' : 'text-danger'
        }`}
      >
        {fmtPrice(price, decimals)}
      </span>
      <span className="relative font-mono text-[11px] tabular-nums text-muted-foreground">
        {fmtAmount(qty, 4)}
      </span>
    </button>
  );

  return (
    <div className={`flex flex-col overflow-hidden ${className}`}>
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-semibold text-foreground">Order book</span>
        <span className="font-mono text-[10px] text-muted-foreground">Indicative</span>
      </div>

      <div className="flex items-center justify-between px-3 py-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
        <span>Price</span>
        <span>Size ({symbol})</span>
      </div>

      <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto">
        {asks.length === 0 && bids.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs text-muted-foreground">No depth available</p>
        ) : (
          <>
            <div>
              {asks.map((l, i) => (
                <Row key={`a${i}`} price={l.price} qty={l.qty} side="ask" />
              ))}
            </div>

            <div className="my-1 flex items-center justify-between border-y border-border bg-muted/40 px-3 py-1.5">
              <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                {fmtPrice(book?.mark, decimals)}
              </span>
              <span className="text-[10px] text-muted-foreground">Mark</span>
            </div>

            <div>
              {bids.map((l, i) => (
                <Row key={`b${i}`} price={l.price} qty={l.qty} side="bid" />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
