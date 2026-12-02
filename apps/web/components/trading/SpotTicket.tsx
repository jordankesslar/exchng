'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { Pair } from '@/lib/types';
import { fmtUsd } from '@/lib/format';

const ERRORS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Not enough available balance',
  QTY_BELOW_MIN: 'Below the minimum order size',
  QTY_ABOVE_MAX: 'Above the maximum order size',
  PRICE_REQUIRED: 'A limit order needs a price',
  PAIR_NOT_TRADABLE: 'Spot trading is off for this market',
};

export function SpotTicket({
  pair,
  livePrice,
  baseAvailable,
  quoteAvailable,
  suggestedPrice,
  onDone,
}: {
  pair: Pair;
  livePrice: string | null;
  baseAvailable: number;
  quoteAvailable: number;
  /** A price clicked in the order book, pulled into the limit field. */
  suggestedPrice?: string | null;
  onDone: () => void;
}) {
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [type, setType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!suggestedPrice) return;
    setType('LIMIT');
    setPrice(suggestedPrice);
  }, [suggestedPrice]);

  const effPrice = type === 'LIMIT' ? Number(price) : Number(livePrice ?? 0);
  const cost = (Number(qty) || 0) * (effPrice || 0);
  const budget = side === 'BUY' ? quoteAvailable : baseAvailable;

  async function submit() {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.post('/spot/orders', {
        pairId: pair.id,
        side,
        type,
        qty: String(Number(qty) || 0),
        ...(type === 'LIMIT' ? { price: String(Number(price) || 0) } : {}),
      });
      setNote(`${side === 'BUY' ? 'Bought' : 'Sold'} ${qty} ${pair.base.symbol}`);
      setQty('');
      onDone();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      setError(ERRORS[code] ?? 'Order rejected');
    } finally {
      setBusy(false);
    }
  }

  /** Spend a fraction of the side's budget, the way a percentage row works. */
  function applyFraction(f: number) {
    if (side === 'SELL') {
      setQty(String(Number((baseAvailable * f).toFixed(pair.qtyDecimals))));
      return;
    }
    if (!effPrice) return;
    setQty(String(Number(((quoteAvailable * f) / effPrice).toFixed(pair.qtyDecimals))));
  }

  const disabled = busy || !(Number(qty) > 0) || (type === 'LIMIT' && !(Number(price) > 0));

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => setSide('BUY')}
          className={`rounded-xl py-2.5 text-sm font-semibold transition-colors ${
            side === 'BUY'
              ? 'bg-success text-success-foreground'
              : 'border border-border bg-background text-muted-foreground hover:text-foreground'
          }`}
        >
          Buy
        </button>
        <button
          onClick={() => setSide('SELL')}
          className={`rounded-xl py-2.5 text-sm font-semibold transition-colors ${
            side === 'SELL'
              ? 'bg-danger text-danger-foreground'
              : 'border border-border bg-background text-muted-foreground hover:text-foreground'
          }`}
        >
          Sell
        </button>
      </div>

      <div className="flex rounded-full bg-muted p-1">
        {(['MARKET', 'LIMIT'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setType(t)}
            className={`flex-1 rounded-full py-1.5 text-xs font-semibold transition-colors ${
              type === t
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t === 'MARKET' ? 'Market' : 'Limit'}
          </button>
        ))}
      </div>

      {type === 'LIMIT' && (
        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-muted-foreground">Limit price</span>
          <span className="flex items-center gap-2 rounded-xl border border-border bg-input/40 px-3 py-2.5">
            <input
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder={livePrice ?? '0'}
              className="min-w-0 flex-1 bg-transparent font-mono text-sm tabular-nums text-foreground outline-none"
            />
            <span className="shrink-0 text-xs text-muted-foreground">{pair.quote.symbol}</span>
          </span>
        </label>
      )}

      <label className="block space-y-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">
          Amount ·{' '}
          <span className="font-mono tabular-nums">
            {side === 'BUY'
              ? `${fmtUsd(quoteAvailable)} ${pair.quote.symbol}`
              : `${fmtUsd(baseAvailable, 6)} ${pair.base.symbol}`}
          </span>{' '}
          available
        </span>
        <span className="flex items-center gap-2 rounded-xl border border-border bg-input/40 px-3 py-2.5">
          <input
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder="0"
            className="min-w-0 flex-1 bg-transparent font-mono text-sm tabular-nums text-foreground outline-none"
          />
          <span className="shrink-0 text-xs text-muted-foreground">{pair.base.symbol}</span>
        </span>
      </label>

      <div className="grid grid-cols-4 gap-1.5">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <button
            key={f}
            onClick={() => applyFraction(f)}
            disabled={budget <= 0 || (side === 'BUY' && !effPrice)}
            className="rounded-lg border border-border py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-40"
          >
            {f === 1 ? 'Max' : `${f * 100}%`}
          </button>
        ))}
      </div>

      <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">
            {type === 'MARKET' ? 'Est. price' : 'Price'}
          </span>
          <span className="font-mono text-xs tabular-nums text-foreground">
            {effPrice ? fmtUsd(effPrice, pair.priceDecimals) : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">Order value</span>
          <span className="font-mono text-xs tabular-nums text-foreground">
            {fmtUsd(cost)} {pair.quote.symbol}
          </span>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
      {note && <p className="text-xs font-medium text-success">{note}</p>}

      <button
        onClick={submit}
        disabled={disabled}
        className={`inline-flex w-full items-center justify-center rounded-2xl py-3 text-sm font-semibold transition-colors disabled:opacity-50 ${
          side === 'BUY'
            ? 'bg-success text-success-foreground hover:bg-success/90'
            : 'bg-danger text-danger-foreground hover:bg-danger/90'
        }`}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          `${side === 'BUY' ? 'Buy' : 'Sell'} ${pair.base.symbol}`
        )}
      </button>
    </div>
  );
}
