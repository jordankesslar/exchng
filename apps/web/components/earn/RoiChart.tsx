'use client';

import { useId, useMemo, useState } from 'react';
import { fmtAmount } from '@/lib/format';

/**
 * What a stake is worth over its term.
 *
 * This is a projection, not a history: there is no stored series of past
 * balances to plot, and inventing one would be a lie dressed as data. What it
 * does show is exact — the stake grown at the product's own rate, drawn as
 * principal plus reward so the two are never confused, with simple interest
 * and compounding both on the chart when the product compounds, because the
 * gap between them is the whole argument for the option.
 *
 * Rendered as inline SVG rather than a chart library: it is one curve over a
 * fixed domain with no zooming, panning or crosshair to inherit, and keeping it
 * in SVG means it takes the theme's own colours.
 */

const PAD = { top: 14, right: 14, bottom: 22, left: 46 };

export interface RoiPoint {
  day: number;
  simple: number;
  compound: number;
}

/**
 * Daily value of `principal` at `aprBps`, `days` long.
 *
 * Simple interest pays the rate on the principal only. Compounding pays it on
 * the balance, credited daily, which is how the engine accrues when
 * auto-compound is on.
 */
export function projectRoi(principal: number, aprBps: number, days: number): RoiPoint[] {
  const rate = aprBps / 10_000;
  const daily = rate / 365;
  const steps = Math.max(2, Math.min(days, 400));
  const out: RoiPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const day = (i / steps) * days;
    out.push({
      day,
      simple: principal * (1 + daily * day),
      compound: principal * (1 + daily) ** day,
    });
  }
  return out;
}

function line(points: { x: number; y: number }[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
}

export function RoiChart({
  principal,
  aprBps,
  days,
  symbol,
  compounds,
  /** Days already elapsed, when charting a stake that is already running. */
  elapsedDays,
  height = 200,
}: {
  principal: number;
  aprBps: number;
  days: number;
  symbol: string;
  compounds: boolean;
  elapsedDays?: number;
  height?: number;
}) {
  const uid = useId();
  const [hover, setHover] = useState<number | null>(null);

  const width = 640; // viewBox units; the SVG scales to its container
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;

  const series = useMemo(
    () => projectRoi(principal, aprBps, Math.max(1, days)),
    [principal, aprBps, days],
  );

  const top = useMemo(() => {
    const max = series.length
      ? Math.max(...series.map((p) => (compounds ? p.compound : p.simple)))
      : principal;
    // A little headroom, and never a flat zero-height band when nothing is
    // staked yet — the axis still has to read sensibly at an amount of 0.
    return max > principal ? max + (max - principal) * 0.12 : principal * 1.02 + 1;
  }, [series, compounds, principal]);

  const floor = principal > 0 ? principal * 0.995 : 0;
  const x = (day: number) => PAD.left + (day / Math.max(1, days)) * plotW;
  const y = (value: number) =>
    PAD.top + plotH - ((value - floor) / Math.max(1e-9, top - floor)) * plotH;

  const simplePts = series.map((p) => ({ x: x(p.day), y: y(p.simple) }));
  const compoundPts = series.map((p) => ({ x: x(p.day), y: y(p.compound) }));
  const main = compounds ? compoundPts : simplePts;

  const area = `${line(main)} L${PAD.left + plotW} ${PAD.top + plotH} L${PAD.left} ${PAD.top + plotH} Z`;

  const end = series[series.length - 1];
  const endValue = end ? (compounds ? end.compound : end.simple) : principal;
  const reward = endValue - principal;

  // Four ticks, including both ends, so the axis is readable without a grid
  // dense enough to compete with the curve.
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    f,
    day: f * days,
    value: floor + (top - floor) * f,
  }));

  const hoverPoint =
    hover === null ? null : (series[Math.round((hover / 100) * (series.length - 1))] ?? null);

  return (
    <div className="rounded-xl border border-border bg-background/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">
          Projected value over {days === 1 ? '1 day' : `${days} days`} at{' '}
          <span className="font-mono tabular-nums text-foreground">
            {(aprBps / 100).toFixed(2)}%
          </span>{' '}
          APR
        </span>
        <span className="font-mono text-xs tabular-nums">
          <span className="text-muted-foreground">reward </span>
          <span className="font-bold text-success">
            +{fmtAmount(reward, 6)} {symbol}
          </span>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={`Projected value of ${fmtAmount(principal, 6)} ${symbol} over ${days} days`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const rel = ((e.clientX - box.left) / box.width) * width;
          const pct = ((rel - PAD.left) / plotW) * 100;
          setHover(pct < 0 || pct > 100 ? null : pct);
        }}
      >
        <defs>
          <linearGradient id={`${uid}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(var(--success))" stopOpacity={0.28} />
            <stop offset="100%" stopColor="hsl(var(--success))" stopOpacity={0.02} />
          </linearGradient>
        </defs>

        {/* Horizontal guides and the value axis. */}
        {ticks.map((t) => (
          <g key={`h${t.f}`}>
            <line
              x1={PAD.left}
              y1={y(t.value)}
              x2={PAD.left + plotW}
              y2={y(t.value)}
              stroke="hsl(var(--border))"
              strokeWidth={1}
              opacity={t.f === 0 ? 1 : 0.45}
            />
            <text
              x={PAD.left - 6}
              y={y(t.value) + 3}
              textAnchor="end"
              className="fill-muted-foreground font-mono"
              fontSize={9}
            >
              {fmtAmount(t.value, t.value >= 1000 ? 0 : 4)}
            </text>
          </g>
        ))}

        {/* Day axis. */}
        {ticks.map((t) => (
          <text
            key={`v${t.f}`}
            x={x(t.day)}
            y={height - 6}
            textAnchor={t.f === 0 ? 'start' : t.f === 1 ? 'end' : 'middle'}
            className="fill-muted-foreground font-mono"
            fontSize={9}
          >
            {t.day === 0 ? 'today' : `d${Math.round(t.day)}`}
          </text>
        ))}

        {/* The principal: the line the reward is measured from. */}
        <line
          x1={PAD.left}
          y1={y(principal)}
          x2={PAD.left + plotW}
          y2={y(principal)}
          stroke="hsl(var(--muted-foreground))"
          strokeWidth={1}
          strokeDasharray="4 3"
          opacity={0.7}
        />

        <path d={area} fill={`url(#${uid}-fill)`} />

        {/* With compounding on, simple interest stays on the chart as the
            dimmer line, so the difference the option makes is visible. */}
        {compounds && (
          <path
            d={line(simplePts)}
            fill="none"
            stroke="hsl(var(--muted-foreground))"
            strokeWidth={1.25}
            strokeDasharray="5 4"
            opacity={0.8}
          />
        )}

        <path
          d={line(main)}
          fill="none"
          stroke="hsl(var(--success))"
          strokeWidth={2}
          strokeLinecap="round"
        />

        {/* How far through the term the stake already is. */}
        {elapsedDays !== undefined && elapsedDays > 0 && elapsedDays < days && (
          <g>
            <rect
              x={PAD.left}
              y={PAD.top}
              width={Math.max(0, x(elapsedDays) - PAD.left)}
              height={plotH}
              fill="hsl(var(--primary))"
              opacity={0.07}
            />
            <line
              x1={x(elapsedDays)}
              y1={PAD.top}
              x2={x(elapsedDays)}
              y2={PAD.top + plotH}
              stroke="hsl(var(--primary))"
              strokeWidth={1}
            />
          </g>
        )}

        {hoverPoint && (
          <g>
            <line
              x1={x(hoverPoint.day)}
              y1={PAD.top}
              x2={x(hoverPoint.day)}
              y2={PAD.top + plotH}
              stroke="hsl(var(--foreground))"
              strokeWidth={1}
              opacity={0.25}
            />
            <circle
              cx={x(hoverPoint.day)}
              cy={y(compounds ? hoverPoint.compound : hoverPoint.simple)}
              r={3.5}
              fill="hsl(var(--success))"
              stroke="hsl(var(--card))"
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded bg-success" />
            {compounds ? 'Compounded daily' : 'Reward'}
          </span>
          {compounds && (
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded bg-muted-foreground/70" />
              Simple interest
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded border-t border-dashed border-muted-foreground" />
            Principal
          </span>
        </span>
        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
          {hoverPoint
            ? `day ${Math.round(hoverPoint.day)} · ${fmtAmount(
                compounds ? hoverPoint.compound : hoverPoint.simple,
                6,
              )} ${symbol}`
            : `at term · ${fmtAmount(endValue, 6)} ${symbol}`}
        </span>
      </div>

      <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
        A projection at today&apos;s rate, not a forecast. The APR can be changed by the venue, and
        redeeming a term product early costs the early-exit penalty.
      </p>
    </div>
  );
}
