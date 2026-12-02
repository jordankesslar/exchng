'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { DurationPosition } from '@/lib/types';
import { CountdownRing } from './CountdownRing';
import { fmtSigned, fmtUsd, mmss } from '@/lib/format';

// Live duration state comes from polling the position view: the engine advances
// a deterministic, seeded path, so GET /duration/positions/:id recomputes the
// exact current price, ROE, PnL and remaining time on every call. (The gateway's
// per-position tick channel keys ownership on the position id rather than the
// user id, so it cannot be subscribed; the view poll is the reliable source and
// settles the card the moment the engine marks it won or lost.)
const POLL_MS = 500;

function Spark({ pts, color }: { pts: number[]; color: string }) {
  if (pts.length < 2) return <div className="h-10" />;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const range = max - min || 1;
  const d = pts
    .map((p, i) => {
      const x = (i / (pts.length - 1)) * 100;
      const y = 100 - ((p - min) / range) * 100;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-10 w-full" aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function PositionCard({
  seed,
  onActive,
  onSettled,
}: {
  seed: DurationPosition;
  onActive: (p: DurationPosition | null) => void;
  onSettled: (p: DurationPosition) => void;
}) {
  const [pos, setPos] = useState<DurationPosition>(seed);
  const pathRef = useRef<number[]>(seed.path.map((p) => Number(p.p)));
  const [, force] = useState(0);
  const settledOnce = useRef(seed.status !== 'OPEN');

  const totalMs = useMemo(
    () => Math.max(1, new Date(seed.expiresAt).getTime() - new Date(seed.opensAt).getTime()),
    [seed.expiresAt, seed.opensAt],
  );

  // Poll the view while the contract is open; stop once it settles.
  useEffect(() => {
    if (pos.status !== 'OPEN') return;
    let alive = true;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const view = await api.get<DurationPosition>(`/duration/positions/${seed.id}`);
        if (!alive) return;
        if (view.path?.length) pathRef.current = view.path.map((p) => Number(p.p));
        setPos(view);
        if (view.status !== 'OPEN' && !settledOnce.current) {
          settledOnce.current = true;
          onSettled(view);
        }
      } catch {
        /* keep last state; a transient read failure must not drop the card */
      } finally {
        busy = false;
      }
    };
    void poll();
    const t = setInterval(poll, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed.id, pos.status]);

  // Smooth the ring between polls off the wall clock.
  useEffect(() => {
    if (pos.status !== 'OPEN') return;
    const t = setInterval(() => force((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [pos.status]);

  const open = pos.status === 'OPEN';
  const remaining = open ? Math.max(0, new Date(seed.expiresAt).getTime() - Date.now()) : 0;
  const roe = Number(pos.roeBps) / 100;
  const pnlNum = Number(pos.pnl);
  const won = pos.status === 'WON';
  const lost = pos.status === 'LOST' || pos.status === 'CLOSED_EARLY';
  const up = open ? roe >= 0 : won;

  // Lift the active open position so the main chart can overlay its path.
  useEffect(() => {
    onActive(open ? pos : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pos]);
  useEffect(
    () => () => onActive(null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div
      className={`rounded-xl border bg-card p-3 ${
        open ? 'border-border' : won ? 'border-success/40' : 'border-danger/40'
      }`}
    >
      <div className="flex items-center gap-3">
        <CountdownRing
          fraction={remaining / totalMs}
          label={open ? mmss(remaining) : won ? 'Won' : 'Lost'}
          state={open ? 'open' : won ? 'won' : 'lost'}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-foreground">{pos.symbol}</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                pos.direction === 'LONG'
                  ? 'bg-success/15 text-success'
                  : 'bg-danger/15 text-danger'
              }`}
            >
              {pos.direction === 'LONG' ? 'Long' : 'Short'}
            </span>
            <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {pos.tierLabel}
            </span>
          </div>
          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            {fmtUsd(pos.stake)} USDT · entry {fmtUsd(pos.entryPrice, pos.decimals)}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <span
            className={`block font-mono text-sm font-bold tabular-nums ${
              up ? 'text-success' : 'text-danger'
            }`}
          >
            {fmtSigned(pnlNum)}
          </span>
          <span
            className={`block font-mono text-[11px] tabular-nums ${
              up ? 'text-success' : 'text-danger'
            }`}
          >
            {fmtSigned(roe)}%
          </span>
        </div>
      </div>

      <Spark pts={pathRef.current} color={up ? 'hsl(var(--success))' : 'hsl(var(--danger))'} />

      {!open && (
        <div className="flex items-center justify-between gap-2">
          <span
            className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
              won ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
            }`}
          >
            {won ? 'Settled in profit' : 'Settled at a loss'}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            close {fmtUsd(pos.settlementPrice, pos.decimals)}
          </span>
        </div>
      )}
    </div>
  );
}

export function Positions({
  positions,
  onActive,
  onSettled,
}: {
  positions: DurationPosition[];
  onActive: (p: DurationPosition | null) => void;
  onSettled: (p: DurationPosition) => void;
}) {
  const open = positions.filter((p) => p.status === 'OPEN');
  const recent = positions.filter((p) => p.status !== 'OPEN').slice(0, 6);

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <span className="text-sm font-semibold text-foreground">Positions</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {open.length} open
        </span>
      </div>

      {positions.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-muted-foreground">
          No contracts yet. Open one to watch it run.
        </p>
      ) : (
        <div className="space-y-2 p-3">
          {[...open, ...recent].map((p) => (
            <PositionCard key={p.id} seed={p} onActive={onActive} onSettled={onSettled} />
          ))}
        </div>
      )}
    </div>
  );
}
