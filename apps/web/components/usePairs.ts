'use client';

import { useEffect, useState } from 'react';
import { API_URL } from '@/lib/config';
import type { Pair } from '@/lib/types';

// One fetch of the pair list per page load, shared by every component that
// needs it. The list changes only when staff edit a pair, so re-fetching it on
// each mount would be pure waste — prices arrive over the socket instead.
let cache: Pair[] | null = null;
let inflight: Promise<Pair[]> | null = null;
const waiting = new Set<(pairs: Pair[]) => void>();

function load(): Promise<Pair[]> {
  if (cache) return Promise.resolve(cache);
  if (inflight) return inflight;
  inflight = fetch(`${API_URL}/market/pairs`)
    .then((r) => r.json() as Promise<{ items: Pair[] }>)
    .then((body) => {
      cache = body.items ?? [];
      for (const fn of waiting) fn(cache);
      waiting.clear();
      return cache;
    })
    .catch(() => {
      inflight = null;
      return [];
    });
  return inflight;
}

export function usePairs(): { pairs: Pair[]; loading: boolean } {
  const [pairs, setPairs] = useState<Pair[]>(() => cache ?? []);
  const [loading, setLoading] = useState(() => cache === null);

  useEffect(() => {
    let alive = true;
    load().then((items) => {
      if (!alive) return;
      setPairs(items);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  return { pairs, loading };
}
