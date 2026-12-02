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
import type { Brand, Me } from './types';

interface SessionValue {
  ready: boolean;
  me: Me | null;
  brand: Brand | null;
  login: (email: string, password: string, totp?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  refreshBrand: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

async function fetchBrand(): Promise<Brand | null> {
  try {
    const res = await fetch(`${API_URL}/settings/public`);
    if (!res.ok) return null;
    const body = (await res.json()) as { brand: Brand };
    return body.brand;
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api.get<Me>('/auth/me'));
    } catch {
      setMe(null);
    }
  }, []);

  const refreshBrand = useCallback(async () => {
    const next = await fetchBrand();
    if (next) setBrand(next);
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
      if (frame.key && !frame.key.startsWith('brand.')) return;
      void refreshBrand();
    });
  }, [refreshBrand]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      wsStart();
      const [b, restored] = await Promise.all([fetchBrand(), tryRestoreSession()]);
      if (cancelled) return;
      setBrand(b);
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
    () => ({ ready, me, brand, login, logout, refreshMe, refreshBrand }),
    [ready, me, brand, login, logout, refreshMe, refreshBrand],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
