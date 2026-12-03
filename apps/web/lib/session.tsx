'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, login as apiLogin, logout as apiLogout, tryRestoreSession } from './api';
import { subscribe, wsStart } from './ws';
import { API_URL } from './config';
import type { Brand, Features, Me } from './types';

interface SessionValue {
  ready: boolean;
  me: Me | null;
  brand: Brand | null;
  /** Operator feature switches, null until the first fetch returns. */
  features: Features | null;
  login: (email: string, password: string, totp?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  refreshBrand: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/** One request carries both halves of /settings/public. */
async function fetchPublic(): Promise<{ brand: Brand; features: Features } | null> {
  try {
    const res = await fetch(`${API_URL}/settings/public`);
    if (!res.ok) return null;
    return (await res.json()) as { brand: Brand; features: Features };
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [features, setFeatures] = useState<Features | null>(null);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api.get<Me>('/auth/me'));
    } catch {
      setMe(null);
    }
  }, []);

  const refreshBrand = useCallback(async () => {
    const next = await fetchPublic();
    if (next?.brand) setBrand(next.brand);
    if (next?.features) setFeatures(next.features);
  }, []);

  /**
   * A brand or feature change in the staff console publishes `settings.changed`
   * on the `system` channel. Picking it up here is what makes a rename or a new
   * primary colour land in every open tab within one frame instead of on the
   * next reload.
   */
  useEffect(() => {
    return subscribe('system', (data) => {
      const frame = data as { type?: string; key?: string } | null;
      if (!frame || frame.type !== 'settings.changed') return;
      // Feature switches ride the same channel, so a console toggling
      // registration or email verification has to land here too -- filtering
      // to `brand.` alone left those stale until the next reload.
      if (frame.key && !frame.key.startsWith('brand.') && frame.key !== 'features') return;
      void refreshBrand();
    });
  }, [refreshBrand]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      wsStart();
      const [pub, restored] = await Promise.all([fetchPublic(), tryRestoreSession()]);
      if (cancelled) return;
      setBrand(pub?.brand ?? null);
      setFeatures(pub?.features ?? null);
      if (restored) {
        try {
          const profile = await api.get<Me>('/auth/me');
          if (!cancelled) setMe(profile);
        } catch {
          /* fall through to unauthenticated */
        }
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string, totp?: string) => {
      await apiLogin(email, password, totp);
      await refreshMe();
    },
    [refreshMe],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    setMe(null);
  }, []);

  const value = useMemo<SessionValue>(
    () => ({ ready, me, brand, features, login, logout, refreshMe, refreshBrand }),
    [ready, me, brand, features, login, logout, refreshMe, refreshBrand],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
