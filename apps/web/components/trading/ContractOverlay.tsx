'use client';

import { useEffect, useRef, useState } from 'react';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { DurationPosition } from '@/lib/types';
import { fmtSigned, fmtUsd, mmss } from '@/lib/format';

/**
 * The open contract, drawn over the candles.
 *
 * A duration contract is a bet on which side of one price the market sits when
 * a clock runs out. The old overlay drew only a thin line, which left all three
 * of those facts invisible — which price, which side wins, how long is left. So
 * this layer draws them explicitly:
 *
 *  - the entry price as a labelled line across the whole chart
 *  - the winning half of the chart tinted green and the losing half red,
 *    flipped for a short, so the trader never has to work out the direction
 *  - the contract window shaded between entry and expiry, with a vertical
 *    expiry line and a live countdown
 *  - a pulsing head on the realised path carrying the live return
 *
 * It is an SVG layer positioned from the chart's own coordinate functions
 * rather than a second drawing of the data, so it cannot drift from the series
 * underneath. The frame loop runs only while a contract is open.
 */

const UP = '#22c55e';
const DOWN = '#ef4444';

interface Geometry {
  width: number;
  height: number;
  entryY: number;
  entryX: number | null;
  expiryX: number | null;
  tipX: number | null;
  tipY: number | null;
  remainingMs: number;
}

export function ContractOverlay({
  chart,
  series,
  position,
  /** Seconds per bar, used to place a future expiry on a uniform time scale. */
  timeframeSeconds,
  lastBarTime,
}: {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  position: DurationPosition | null;
  timeframeSeconds: number;
  lastBarTime: UTCTimestamp | null;
}) {
  const [geo, setGeo] = useState<Geometry | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const lastRef = useRef<string>('');

  // The path head is read from the position rather than the series so the head
  // sits exactly on the last realised point, including after a settle.
  const tail = position?.path?.length ? position.path[position.path.length - 1] : null;

  useEffect(() => {
    if (!chart || !series || !position) {
      lastRef.current = '';
      setGeo(null);
      return;
    }

    let frame = 0;
    const measure = () => {
      frame = requestAnimationFrame(measure);
      const host = hostRef.current;
      if (!host) return;

      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width === 0 || height === 0) return;

      const entryPrice = Number(position.entryPrice);
      const entryY = series.priceToCoordinate(entryPrice);
      if (entryY === null) {
        // The entry is outside the visible price range; nothing to anchor to.
        if (lastRef.current !== '') {
          lastRef.current = '';
          setGeo(null);
        }
        return;
      }

      const scale = chart.timeScale();
      const openedSec = Math.floor(new Date(position.opensAt).getTime() / 1000) as UTCTimestamp;
      const expirySec = Math.floor(new Date(position.expiresAt).getTime() / 1000) as UTCTimestamp;

      // A future timestamp is not on the scale yet, so it is extrapolated from
      // the last bar at the current bar spacing. That is exact while the scale
      // is uniform, which it is for every timeframe this chart offers.
      const spacing = scale.options().barSpacing ?? 8;
      const anchorX = lastBarTime === null ? null : scale.timeToCoordinate(lastBarTime);
      const project = (t: number): number | null => {
        const direct = scale.timeToCoordinate(t as UTCTimestamp);
        if (direct !== null) return direct;
        if (anchorX === null || lastBarTime === null) return null;
        return anchorX + ((t - lastBarTime) / timeframeSeconds) * spacing;
      };

      const tipPrice = tail ? Number(tail.p) : Number(position.price);
      const tipTime = tail
        ? Math.floor((new Date(position.opensAt).getTime() + tail.t) / 1000)
        : null;
      const tipY = Number.isFinite(tipPrice) ? series.priceToCoordinate(tipPrice) : null;

      const px = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
      const next: Geometry = {
        width,
        height,
        entryY: Math.round(entryY * 10) / 10,
        entryX: px(project(openedSec)),
        expiryX: px(project(expirySec)),
        tipX: tipTime === null ? null : px(project(tipTime)),
        tipY: px(tipY),
        // Rounded to the second: the countdown only ever shows mm:ss, and a
        // millisecond value here would re-render the overlay every frame.
        remainingMs:
          Math.ceil(Math.max(0, new Date(position.expiresAt).getTime() - Date.now()) / 1000) * 1000,
      };

      // The loop runs at frame rate, but nothing below it needs to; committing
      // only on a real change keeps a still chart at zero renders.
      const key = JSON.stringify(next);
      if (key === lastRef.current) return;
      lastRef.current = key;
      setGeo(next);
    };

    frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [chart, series, position, tail, timeframeSeconds, lastBarTime]);

  if (!position) return <div ref={hostRef} className="pointer-events-none absolute inset-0" />;

  const long = position.direction === 'LONG';
  const roe = Number(position.roeBps) / 100;
  const open = position.status === 'OPEN';
  const winning = open ? roe >= 0 : position.status === 'WON';
  const sideColor = long ? UP : DOWN;

  return (
    <div ref={hostRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      {geo && (
        <svg
          // Keyed on the contract so opening a new one replays the entry
          // animation instead of silently moving the old lines. The suffix
          // matters: the label layer below is a sibling and would otherwise
          // carry the same key.
          key={`${position.id}-draw`}
          width={geo.width}
          height={geo.height}
          className="absolute inset-0"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="contract-win" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={UP} stopOpacity={long ? 0.14 : 0.02} />
              <stop offset="100%" stopColor={UP} stopOpacity={long ? 0.02 : 0.14} />
            </linearGradient>
            <linearGradient id="contract-loss" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={DOWN} stopOpacity={long ? 0.02 : 0.14} />
              <stop offset="100%" stopColor={DOWN} stopOpacity={long ? 0.14 : 0.02} />
            </linearGradient>
          </defs>

          {/* Which half of the chart pays. For a long, above the entry wins. */}
          <g className="contract-zone">
            <rect
              x={0}
              y={0}
              width={geo.width}
              height={Math.max(0, geo.entryY)}
              fill={long ? 'url(#contract-win)' : 'url(#contract-loss)'}
            />
            <rect
              x={0}
              y={geo.entryY}
              width={geo.width}
              height={Math.max(0, geo.height - geo.entryY)}
              fill={long ? 'url(#contract-loss)' : 'url(#contract-win)'}
            />
          </g>

          {/* The contract's own window: from the moment it opened to expiry. */}
          {geo.entryX !== null && geo.expiryX !== null && geo.expiryX > geo.entryX && (
            <rect
              className="contract-zone contract-delay-1"
              x={geo.entryX}
              y={0}
              width={geo.expiryX - geo.entryX}
              height={geo.height}
              fill={sideColor}
              fillOpacity={0.05}
            />
          )}

          {/* The entry price, the line the whole contract is measured against. */}
          <line
            className="contract-sweep"
            x1={0}
            y1={geo.entryY}
            x2={geo.width}
            y2={geo.entryY}
            stroke={sideColor}
            strokeWidth={1.5}
            strokeDasharray={`${geo.width} ${geo.width}`}
            style={{ ['--draw-length' as string]: `${geo.width}` }}
          />

          {/* Expiry: a hard vertical edge, because the clock is the product. */}
          {geo.expiryX !== null && geo.expiryX < geo.width + 40 && (
            <line
              className="contract-entry-line contract-delay-2"
              x1={geo.expiryX}
              y1={0}
              x2={geo.expiryX}
              y2={geo.height}
              stroke="hsl(var(--primary))"
              strokeWidth={1}
              strokeDasharray="3 3"
              opacity={0.85}
            />
          )}

          {/* Direction mark, dropped onto the entry from the winning side. */}
          {geo.entryX !== null && (
            <g
              className="contract-mark contract-delay-1"
              style={{ ['--mark-from' as string]: long ? '16px' : '-16px' }}
            >
              <circle cx={geo.entryX} cy={geo.entryY} r={9} fill={sideColor} opacity={0.18} />
              <circle cx={geo.entryX} cy={geo.entryY} r={4} fill={sideColor} />
              <path
                d={
                  long
                    ? `M${geo.entryX} ${geo.entryY - 22} l5 8 h-10 z`
                    : `M${geo.entryX} ${geo.entryY + 22} l5 -8 h-10 z`
                }
                fill={sideColor}
              />
            </g>
          )}

          {/* The live head of the realised path. */}
          {geo.tipX !== null && geo.tipY !== null && (
            <g>
              {open && (
                <circle
                  className="contract-pulse"
                  cx={geo.tipX}
                  cy={geo.tipY}
                  r={5}
                  fill={winning ? UP : DOWN}
                />
              )}
              <circle
                cx={geo.tipX}
                cy={geo.tipY}
                r={4}
                fill={winning ? UP : DOWN}
                stroke="hsl(var(--card))"
                strokeWidth={1.5}
              />
            </g>
          )}
        </svg>
      )}

      {/* Labels sit in the DOM rather than the SVG so they use the app's type
          and read correctly in both themes. */}
      {geo && (
        <div key={`${position.id}-chips`} className="contents">
          <span
            className="contract-chip absolute flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums shadow-sm"
            style={{
              top: Math.max(2, Math.min(geo.height - 20, geo.entryY - 10)),
              left: 6,
              borderColor: sideColor,
              color: sideColor,
              backgroundColor: 'hsl(var(--card) / 0.92)',
            }}
          >
            {long ? 'LONG' : 'SHORT'} @ {fmtUsd(position.entryPrice, position.decimals)}
          </span>

          {geo.expiryX !== null && geo.expiryX > 40 && geo.expiryX < geo.width - 4 && (
            <span
              className="contract-chip contract-delay-2 absolute -translate-x-1/2 rounded-md border border-primary/60 bg-card/92 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-primary shadow-sm"
              style={{ top: 4, left: geo.expiryX }}
            >
              {open ? mmss(geo.remainingMs) : 'expired'}
            </span>
          )}

          {geo.tipX !== null && geo.tipY !== null && (
            <span
              className="contract-chip contract-delay-3 absolute rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-white shadow-sm"
              style={{
                top: Math.max(2, Math.min(geo.height - 20, geo.tipY - 26)),
                left: Math.max(2, Math.min(geo.width - 68, geo.tipX + 8)),
                backgroundColor: winning ? UP : DOWN,
              }}
            >
              {fmtSigned(roe)}%
            </span>
          )}
        </div>
      )}
    </div>
  );
}
