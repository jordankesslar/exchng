'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { subscribe } from './ws';
import { useSession } from './session';

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

/**
 * The trader's notification feed.
 *
 * The stored list is the source of truth, so the count survives a reload. The
 * private `notifications:{userId}` channel only tells us something arrived; the
 * list is refetched rather than patched from the frame, because a broadcast
 * frame carries no row id and a locally invented one would break mark-as-read.
 */
export function useNotifications() {
  const { me } = useSession();
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!me) {
      setItems([]);
      setUnread(0);
      return;
    }
    setLoading(true);
    try {
      const res = await api.get<{ items: Notification[]; unread: number }>('/notifications');
      setItems(res.items ?? []);
      setUnread(res.unread ?? 0);
    } catch {
      /* keep whatever is on screen */
    } finally {
      setLoading(false);
    }
  }, [me]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!me) return;
    return subscribe(`notifications:${me.id}`, () => {
      void reload();
    });
  }, [me, reload]);

  const markRead = useCallback(async (ids: string[]) => {
    const real = ids.filter(Boolean);
    if (real.length === 0) return;
    setItems((prev) =>
      prev.map((n) =>
        real.includes(n.id) && !n.readAt ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    );
    try {
      const res = await api.post<{ unread: number }>('/notifications/read', { ids: real });
      setUnread(res.unread);
    } catch {
      void reload();
    }
  }, [reload]);

  const markAllRead = useCallback(async () => {
    setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: new Date().toISOString() })));
    setUnread(0);
    try {
      await api.post('/notifications/read-all');
    } catch {
      void reload();
    }
  }, [reload]);

  const dismiss = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((n) => n.id !== id));
    try {
      const res = await api.del<{ unread: number }>(`/notifications/${id}`);
      setUnread(res.unread);
    } catch {
      void reload();
    }
  }, [reload]);

  return useMemo(
    () => ({ items, unread, loading, reload, markRead, markAllRead, dismiss }),
    [items, unread, loading, reload, markRead, markAllRead, dismiss],
  );
}
