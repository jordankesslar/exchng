'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, X, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { subscribe } from '@/lib/ws';
import type { SupportMessage } from '@/lib/types';

/**
 * Trader-side support thread.
 *
 * Messages are persisted by the API; new staff replies arrive on the owner's
 * `notifications:{userId}` channel, so an open panel updates without polling.
 */
export function SupportChat({ userId, supportEmail }: { userId: string; supportEmail?: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ items: SupportMessage[] }>('/support/thread');
      setItems(res.items ?? []);
      setUnread(0);
    } catch {
      /* leave the thread as-is */
    } finally {
      setLoaded(true);
    }
  }, []);

  // New staff replies push onto the personal channel.
  useEffect(() => {
    if (!userId) return;
    return subscribe(`notifications:${userId}`, (data) => {
      const frame = data as { type?: string; fromAdmin?: boolean };
      if (frame?.type !== 'support.message' || !frame.fromAdmin) return;
      if (open) void load();
      else setUnread((n) => n + 1);
    });
  }, [userId, open, load]);

  useEffect(() => {
    if (open && !loaded) void load();
  }, [open, loaded, load]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: 'end' });
  }, [items, open]);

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
    <>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? 'Close support' : 'Open support'}
        aria-expanded={open}
        className="fixed bottom-20 right-4 z-50 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 lg:bottom-6"
      >
        {open ? <X size={18} /> : <MessageSquare size={18} />}
        {!open && unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 font-mono text-[10px] font-bold text-destructive-foreground">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <section
          aria-label="Support conversation"
          className="animate-in slide-in-from-bottom-4 fade-in fixed bottom-36 right-4 z-50 flex h-[26rem] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-border bg-popover shadow-2xl lg:bottom-22"
        >
          <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Support</p>
              <p className="truncate text-[11px] text-muted-foreground">
                {supportEmail ? `or email ${supportEmail}` : 'We reply in the terminal'}
              </p>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X size={16} />
            </button>
          </header>

          <div className="custom-scrollbar flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
            {!loaded && <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>}
            {loaded && items.length === 0 && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No messages yet. Ask about an order, a contract or a withdrawal.
              </p>
            )}
            {items.map((m) => (
              <div
                key={m.id}
                className={`max-w-[85%] rounded-2xl px-3 py-2 ${
                  m.fromAdmin
                    ? 'mr-auto border border-border bg-muted text-foreground'
                    : 'ml-auto bg-primary text-primary-foreground'
                }`}
              >
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{m.body}</p>
                <span
                  className={`mt-1 block font-mono text-[10px] tabular-nums ${
                    m.fromAdmin ? 'text-muted-foreground' : 'text-primary-foreground/70'
                  }`}
                >
                  {m.fromAdmin ? `${m.authorName ?? 'Support'} · ` : ''}
                  {new Date(m.createdAt).toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <form onSubmit={send} className="flex items-center gap-2 border-t border-border px-3 py-2.5">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a message"
              aria-label="Message"
              maxLength={2000}
              className="min-w-0 flex-1 rounded-xl border border-border bg-input/40 px-3 py-2 text-xs text-foreground outline-none focus:border-primary/60"
            />
            <button
              type="submit"
              disabled={busy || !draft.trim()}
              aria-label="Send"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
            >
              <Send size={15} />
            </button>
          </form>
        </section>
      )}
    </>
  );
}
