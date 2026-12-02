'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { subscribe } from '@/lib/ws';
import { useSession } from '@/lib/session';
import type { SupportMessage } from '@/lib/types';

/**
 * The full-page support thread — the same conversation the floating bubble
 * shows, with room to read it. Staff replies arrive over the user's own
 * notifications channel, so an open page updates without polling.
 */
export function SupportView() {
  const { me, brand } = useSession();
  const [items, setItems] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ items: SupportMessage[] }>('/support/thread');
      setItems(res.items ?? []);
    } catch {
      /* leave the thread as-is */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!me?.id) return;
    return subscribe(`notifications:${me.id}`, (data) => {
      const frame = data as { type?: string; fromAdmin?: boolean };
      if (frame?.type !== 'support.message' || !frame.fromAdmin) return;
      void load();
    });
  }, [me?.id, load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [items]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      const message = await api.post<SupportMessage>('/support/thread', { body });
      setItems((prev) => [...prev, message]);
      setDraft('');
    } catch {
      /* the draft stays so nothing is lost */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <header className="mb-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Support</h1>
        <p className="text-sm text-muted-foreground">
          {brand?.supportEmail
            ? `Replies land here, or email ${brand.supportEmail}`
            : 'Replies land here in the terminal'}
        </p>
      </header>

      <div className="flex h-[min(70vh,34rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="custom-scrollbar flex-1 space-y-3 overflow-y-auto p-4">
          {!loaded && (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
          {loaded && items.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No messages yet. Ask about an order, a contract or a withdrawal.
            </p>
          )}
          {items.map((m) => (
            <div
              key={m.id}
              className={`max-w-[80%] rounded-2xl px-4 py-2.5 ${
                m.fromAdmin
                  ? 'mr-auto border border-border bg-muted text-foreground'
                  : 'ml-auto bg-primary text-primary-foreground'
              }`}
            >
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.body}</p>
              <span
                className={`mt-1 block font-mono text-[10px] tabular-nums ${
                  m.fromAdmin ? 'text-muted-foreground' : 'text-primary-foreground/70'
                }`}
              >
                {m.fromAdmin ? `${m.authorName ?? 'Support'} · ` : ''}
                {new Date(m.createdAt).toLocaleString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        <form onSubmit={send} className="flex items-center gap-2 border-t border-border p-3">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write a message"
            aria-label="Message"
            maxLength={2000}
            className="min-w-0 flex-1 rounded-xl border border-border bg-input/40 px-3.5 py-2.5 text-sm text-foreground outline-none focus:border-primary/60"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            aria-label="Send"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send size={16} />}
          </button>
        </form>
      </div>
    </div>
  );
}
