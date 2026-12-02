'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Minus, Plus, TrendingDown, TrendingUp } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { DurationPosition, DurationTier, Pair } from '@/lib/types';
import { clamp, fmtUsd } from '@/lib/format';

const ERRORS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Not enough available balance',
  STAKE_BELOW_MIN: 'Below the minimum stake for this tier',
  STAKE_ABOVE_MAX: 'Above the maximum stake for this tier',
  PRICE_STALE: 'Price feed is down — opens are blocked',
  PRICE_UNAVAILABLE: 'No price for this market yet',
  TIER_POSITION_CAP: 'You already hold the max positions for this tier',
  PAIR_NOT_ALLOWED: 'Duration trading is off for this market',
  DURATION_DISABLED: 'Duration trading is currently disabled',
};

export function DurationTicket({
  pair,
  tiers,
  availableUsdt,
  livePrice,
  onOpened,
}: {
  pair: Pair;
  tiers: DurationTier[];
  availableUsdt: number;
  livePrice: string | null;
  onOpened: (p: DurationPosition) => void;
}) {
  const [tierId, setTierId] = useState('');
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [stake, setStake] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const tier = tiers.find((t) => t.id === tierId) ?? tiers[0];

  useEffect(() => {
    if (!tiers.some((t) => t.id === tierId) && tiers[0]) {
      setTierId(tiers[0].id);
      setStake(tiers[0].minStake);
    }
  }, [tiers, tierId]);

  const stakeNum = Number(stake) || 0;
  const multiplier = tier ? Number(tier.payoutMultiplier) : 0;
  const payout = stakeNum * multiplier;

  const validation = useMemo(() => {
    if (!tier) return 'No tier available';
    if (stakeNum <= 0) return 'Enter a stake';
    if (stakeNum < Number(tier.minStake)) return `Min ${fmtUsd(tier.minStake)} USDT`;
    if (stakeNum > Number(tier.maxStake)) return `Max ${fmtUsd(tier.maxStake)} USDT`;
    if (stakeNum > availableUsdt) return 'Not enough USDT';
    if (!tier.eligible) return 'Your tier is not eligible';
    return '';
  }, [tier, stakeNum, availableUsdt]);

  function adjust(delta: number) {
    setStake((prev) => String(Math.max(0, (Number(prev) || 0) + delta)));
  }

  function setPct(pct: number) {
    if (!tier) return;
    const capped = clamp(availableUsdt * pct, 0, Number(tier.maxStake));
    setStake(capped.toFixed(2).replace(/\.00$/, ''));
  }

  async function open() {
    if (!tier || validation) return;
    setBusy(true);
    setError('');
    try {
      const pos = await api.post<DurationPosition>('/duration/positions', {
        pairId: pair.id,
        tierId: tier.id,
        direction,
        stake: String(stakeNum),
      });
      onOpened(pos);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      setError(ERRORS[code] ?? 'Could not open the contract');
    } finally {
      setBusy(false);
    }
  }

  const step = Number(tier?.minStake ?? 1);

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">Contract length</span>
        <div className="scrollbar-hide flex gap-1 overflow-x-auto rounded-full bg-muted p-1">
          {tiers.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTierId(t.id);
                setStake((s) => (Number(s) < Number(t.minStake) ? t.minStake : s));
              }}
              disabled={!t.eligible}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                t.id === tier?.id
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">Direction</span>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setDirection('LONG')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition-colors ${
              direction === 'LONG'
                ? 'bg-success text-success-foreground'
                : 'border border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            <TrendingUp size={15} />
            Long
          </button>
          <button
            onClick={() => setDirection('SHORT')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition-colors ${
              direction === 'SHORT'
                ? 'bg-danger text-danger-foreground'
                : 'border border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            <TrendingDown size={15} />
            Short
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">
          Stake · <span className="font-mono tabular-nums">{fmtUsd(availableUsdt)} USDT</span>{' '}
          available
        </span>
        <div className="flex items-center gap-2 rounded-xl border border-border bg-input/40 px-2 py-1.5">
          <button
            onClick={() => adjust(-step)}
            aria-label="Decrease stake"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
          >
            <Minus size={14} />
          </button>
          <input
            inputMode="decimal"
            value={stake}
            onChange={(e) => setStake(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder="0"
            className="min-w-0 flex-1 bg-transparent text-center font-mono text-sm tabular-nums text-foreground outline-none"
          />
          <span className="shrink-0 text-xs text-muted-foreground">USDT</span>
          <button
            onClick={() => adjust(step)}
            aria-label="Increase stake"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
          >
            <Plus size={14} />
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {[0.1, 0.25, 0.5, 1].map((p) => (
            <button
              key={p}
              onClick={() => setPct(p)}
              className="rounded-lg border border-border py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {p === 1 ? 'Max' : `${p * 100}%`}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">Entry price</span>
          <span className="font-mono text-xs tabular-nums text-foreground">
            {livePrice ? fmtUsd(livePrice, pair.priceDecimals) : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">Payout if correct</span>
          <span className="font-mono text-xs font-semibold tabular-nums text-success">
            {fmtUsd(payout)} USDT · ×{multiplier.toFixed(2)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">Loss if wrong</span>
          <span className="font-mono text-xs tabular-nums text-danger">
            −{fmtUsd(stakeNum)} USDT
          </span>
        </div>
      </div>

      {(error || (stakeNum > 0 && validation)) && (
        <p role="alert" className="text-xs font-medium text-danger">
          {error || validation}
        </p>
      )}

      <button
        onClick={open}
        disabled={busy || !!validation}
        className="inline-flex w-full items-center justify-center rounded-2xl bg-primary py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          `Open ${tier?.label ?? ''} ${direction.toLowerCase()}`
        )}
      </button>
    </div>
  );
}
