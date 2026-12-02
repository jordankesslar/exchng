'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { API_URL } from '@/lib/config';
import { subscribe } from '@/lib/ws';
import { useTheme } from '@/lib/theme';
import type { DurationPosition, TickerFrame } from '@/lib/types';
import { latestFrame } from '../useLive';
import { ContractOverlay } from './ContractOverlay';

// TradingView Lightweight Charts (Apache-2.0). The in-chart attribution logo is
// switched off via `attributionLogo`; the library's licence and notice stay with
// the dependency.
//
// History comes from GET /market/pairs/:id/candles, which aggregates the
// backend's tape to the requested timeframe. The forming bar is advanced here
// from the live ticker so the right edge moves between polls.

export const TIMEFRAMES: { label: string; value: string; seconds: number }[] = [
  { label: '2s', value: '2s', seconds: 2 },
  { label: '5s', value: '5s', seconds: 5 },
  { label: '15s', value: '15s', seconds: 15 },
  { label: '1m', value: '1m', seconds: 60 },
  { label: '5m', value: '5m', seconds: 300 },
  { label: '15m', value: '15m', seconds: 900 },
  { label: '1h', value: '1h', seconds: 3600 },
];

const UP = '#22c55e';
const DOWN = '#ef4444';

type Bar = { time: UTCTimestamp; open: number; high: number; low: number; close: number };

export function TradingChart({
  pairId,
  symbol,
  decimals,
  position = null,
  className = '',
}: {
  pairId: string | null;
  symbol: string;
  decimals: number;
  /** When set, the contract's realised path and entry line are overlaid. */
  position?: DurationPosition | null;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const pathRef = useRef<ISeriesApi<'Line'> | null>(null);
  const haloRef = useRef<ISeriesApi<'Line'> | null>(null);
  const formingRef = useRef<Bar | null>(null);

  const { isDark } = useTheme();
  const [tf, setTf] = useState('15s');
  const [loading, setLoading] = useState(true);
  const [generated, setGenerated] = useState(0);
  // The contract overlay needs the live chart objects, not refs, so it
  // re-measures when the chart is rebuilt on a theme change.
  const [apis, setApis] = useState<{
    chart: IChartApi | null;
    candles: ISeriesApi<'Candlestick'> | null;
  }>({ chart: null, candles: null });
  const [lastBar, setLastBar] = useState<UTCTimestamp | null>(null);

  const seconds = TIMEFRAMES.find((t) => t.value === tf)?.seconds ?? 15;
  const secondsRef = useRef(seconds);
  secondsRef.current = seconds;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const grid = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.06)';
    const axis = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.1)';
    const accent = getComputedStyle(document.documentElement)
      .getPropertyValue('--primary')
      .trim();
    const accentColor = accent ? `hsl(${accent})` : '#e0a52a';

    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: isDark ? '#8c8c8c' : '#64748b',
        fontSize: 11,
        fontFamily: "var(--font-jetbrains), ui-monospace, Menlo, Consolas, monospace",
        attributionLogo: false,
      },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      rightPriceScale: { borderColor: axis },
      timeScale: {
        borderColor: axis,
        timeVisible: true,
        secondsVisible: true,
        rightOffset: 6,
        barSpacing: 8,
        minBarSpacing: 1,
      },
      crosshair: {
        vertLine: {
          color: accentColor,
          width: 1,
          style: LineStyle.Dotted,
          labelBackgroundColor: accentColor,
        },
        horzLine: {
          color: accentColor,
          width: 1,
          style: LineStyle.Dotted,
          labelBackgroundColor: accentColor,
        },
      },
    });

    candleRef.current = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      borderVisible: false,
    });

    // The realised path is drawn twice: a wide translucent halo under a solid
    // core, so it stays legible where it crosses the candle bodies. Order
    // matters — the halo is added first so the core sits on top of it.
    haloRef.current = chart.addSeries(LineSeries, {
      color: accentColor,
      lineWidth: 4,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    pathRef.current = chart.addSeries(LineSeries, {
      color: accentColor,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current = chart;
    setApis({ chart, candles: candleRef.current });
    return () => {
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      pathRef.current = null;
      haloRef.current = null;
      formingRef.current = null;
      setApis({ chart: null, candles: null });
    };
    // Re-created on a theme change: the library takes its palette at
    // construction, and re-applying every option piecemeal is more code than
    // one rebuild of a chart that reloads its data anyway.
  }, [isDark]);

  // Load history whenever the pair, timeframe or chart instance changes.
  useEffect(() => {
    if (!pairId) return;
    let alive = true;
    setLoading(true);
    formingRef.current = null;

    candleRef.current?.applyOptions({
      priceFormat: { type: 'price', precision: decimals, minMove: 1 / 10 ** decimals },
    });

    void (async () => {
      try {
        const res = await fetch(`${API_URL}/market/pairs/${pairId}/candles?tf=${tf}&limit=240`);
        const body = (await res.json()) as { items: Bar[]; synthetic: number };
        if (!alive) return;
        const bars = (body.items ?? []).map((b) => ({ ...b, time: b.time as UTCTimestamp }));
        candleRef.current?.setData(bars);
        formingRef.current = bars.length ? (bars[bars.length - 1] as Bar) : null;
        setLastBar(formingRef.current?.time ?? null);
        setGenerated(body.synthetic ?? 0);
        chartRef.current?.timeScale().scrollToRealTime();
      } catch {
        /* keep whatever is drawn */
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [pairId, tf, decimals, isDark]);

  // Advance the forming bar from the live tape.
  useEffect(() => {
    if (!pairId) return;
    return subscribe(`ticker:${pairId}`, (data) => {
      const frame = latestFrame<TickerFrame>(data);
      if (!frame) return;
      const price = Number(frame.price);
      if (!Number.isFinite(price)) return;

      const tfSec = secondsRef.current;
      const slot = (Math.floor(Date.now() / 1000 / tfSec) * tfSec) as UTCTimestamp;
      const current = formingRef.current;

      const next: Bar =
        !current || slot > current.time
          ? { time: slot, open: price, high: price, low: price, close: price }
          : {
              ...current,
              high: Math.max(current.high, price),
              low: Math.min(current.low, price),
              close: price,
            };

      const rolled = next.time !== current?.time;
      formingRef.current = next;
      candleRef.current?.update(next);
      // Only on a bar roll: the overlay anchors a future expiry to this, and
      // setting it per tick would re-render on every frame of the tape.
      if (rolled) setLastBar(next.time);
    });
  }, [pairId]);

  // Draw the open contract's realised path. The entry line, the winning side
  // and the countdown are drawn by ContractOverlay, which reads the chart's own
  // coordinates, because none of them are price series.
  useEffect(() => {
    const line = pathRef.current;
    const halo = haloRef.current;
    if (!line || !halo) return;

    if (!position || position.path.length < 2) {
      line.setData([]);
      halo.setData([]);
      return;
    }

    const opened = new Date(position.opensAt).getTime();
    const seen = new Set<number>();
    const pts = position.path
      .map((p) => ({ time: Math.floor((opened + p.t) / 1000) as UTCTimestamp, value: Number(p.p) }))
      .filter((p) => Number.isFinite(p.value))
      .filter((p) => {
        if (seen.has(p.time as number)) return false;
        seen.add(p.time as number);
        return true;
      })
      .sort((a, b) => (a.time as number) - (b.time as number));

    const winning =
      position.status === 'OPEN' ? Number(position.roeBps) >= 0 : position.status === 'WON';
    const color = winning ? UP : DOWN;
    line.applyOptions({ color });
    halo.applyOptions({ color: winning ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.22)' });
    line.setData(pts);
    halo.setData(pts);
  }, [position]);

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-border bg-card ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor: position
                ? Number(position.roeBps) >= 0
                  ? UP
                  : DOWN
                : 'hsl(var(--success))',
            }}
          />
          {position
            ? `${position.symbol} · ${position.tierLabel} ${position.direction.toLowerCase()} path`
            : symbol}
          {generated > 0 && (
            <span
              title="Bars from before the feed started are generated by the synthetic price provider"
              className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {generated} generated
            </span>
          )}
        </span>

        <span className="flex items-center gap-0.5 rounded-full bg-muted p-0.5">
          {TIMEFRAMES.map((t) => (
            <button
              key={t.value}
              onClick={() => setTf(t.value)}
              aria-pressed={t.value === tf}
              className={`rounded-full px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                t.value === tf
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={hostRef} className="absolute inset-0" />
        <ContractOverlay
          chart={apis.chart}
          series={apis.candles}
          position={position}
          timeframeSeconds={seconds}
          lastBarTime={lastBar}
        />
        {loading && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-xs text-muted-foreground">
            Loading {tf} candles…
          </span>
        )}
      </div>
    </div>
  );
}
