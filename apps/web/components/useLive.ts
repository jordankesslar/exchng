'use client';

import { useEffect, useRef, useState } from 'react';
import { subscribe, onWsStatus } from '@/lib/ws';
import { API_URL } from '@/lib/config';
import type { TickerFrame } from '@/lib/types';

/**
 * The API coalesces high-frequency publishes: `EventsService.publishBatched`
 * sends a single payload when one lands in its window and an array when more
 * than one does. Take the newest entry either way.
 */
export function latestFrame<T>(data: unknown): T | null {
  const frame = Array.isArray(data) ? data[data.length - 1] : data;
  return (frame ?? null) as T | null;
}

export interface LiveTicker {
  price: string;
  change24h: string;
  stale: boolean;
  /** Tick direction, so a cell can replay its flash. */
  dir: 'up' | 'down' | 'flat';
  seq: number;
}

/** Latest ticker per pair, with a tick direction for the flash animation. */
export function useTickers(pairIds: string[]): Map<string, LiveTicker> {
  const [map, setMap] = useState<Map<string, LiveTicker>>(new Map());
  const last = useRef<Map<string, number>>(new Map());
  const key = pairIds.join(',');

  useEffect(() => {
    if (pairIds.length === 0) return;
    const unsubs = pairIds.map((id) =>
      subscribe(`ticker:${id}`, (data) => {
        const frame = latestFrame<TickerFrame>(data);
        if (!frame) return;
        const price = Number(frame.price);
        if (!Number.isFinite(price)) return;
        setMap((prev) => {
          const next = new Map(prev);
          const prevPrice = last.current.get(id);
          const dir =
            prevPrice === undefined || price === prevPrice
              ? 'flat'
              : price > prevPrice
                ? 'up'
                : 'down';
          last.current.set(id, price);
          const seq = (prev.get(id)?.seq ?? 0) + 1;
          next.set(id, { price: frame.price, change24h: frame.change24h, stale: frame.stale, dir, seq });
          return next;
        });
      }),
    );
    return () => unsubs.forEach((fn) => fn());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return map;
}

/**
 * 24h change per coin symbol, read once over REST. The ticker socket carries
 * the same figure, but only on its next frame — this keeps a board from showing
 * a column of 0.00% for the first second after it mounts.
 */
export function useCoinChanges(): Map<string, string> {
  const [map, setMap] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/market/tickers`)
      .then((r) => r.json() as Promise<{ items: { symbol: string; change24h: string }[] }>)
      .then((body) => {
        if (!alive) return;
        setMap(new Map((body.items ?? []).map((t) => [t.symbol, t.change24h])));
      })
      .catch(() => {
        /* the socket will fill these in shortly */
      });
    return () => {
      alive = false;
    };
  }, []);
  return map;
}

export function useWsConnected(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => onWsStatus((s) => setOk(s === 'open')), []);
  return ok;
}

/** Tracks a CSS media query, for swapping in the mobile shell. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, [query]);
  return matches;
}
