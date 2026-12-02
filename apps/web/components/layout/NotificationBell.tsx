'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Coins,
  Info,
  Shield,
  ShieldAlert,
  TrendingUp,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useNotifications, type Notification } from '@/lib/useNotifications';

/* Notifications are typed, and the type is what the trader scans for first, so
   each kind gets its own glyph instead of one generic bell per row. */
const KIND_ICON: Record<string, LucideIcon> = {
  SYSTEM: Info,
  TRADE: TrendingUp,
  KYC: Shield,
  DEPOSIT: Wallet,
  WITHDRAWAL: Wallet,
  SECURITY: ShieldAlert,
  STAKING: Coins,
};

function when(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function Row({
  item,
  onDismiss,
  onRead,
}: {
  item: Notification;
  onDismiss: (id: string) => void;
  onRead: (id: string) => void;
}) {
  const Icon = KIND_ICON[item.kind] ?? Info;
  const unread = !item.readAt;

  return (
    <li
      className={`flex gap-3 px-4 py-3 transition-colors hover:bg-muted/50 ${
        unread ? 'bg-primary/[0.04]' : ''
      }`}
    >
      <span
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
          unread ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'
        }`}
      >
        <Icon size={14} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span
            className={`min-w-0 flex-1 truncate text-xs ${
              unread ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground'
            }`}
          >
            {item.title}
          </span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
            {when(item.createdAt)}
          </span>
        </span>
        <span className="mt-0.5 block whitespace-pre-wrap break-words text-[11px] leading-relaxed text-muted-foreground">
          {item.body}
        </span>
      </span>
      <span className="flex shrink-0 flex-col gap-1">
        {unread && (
          <button
            onClick={() => onRead(item.id)}
            aria-label="Mark as read"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Check size={12} />
          </button>
        )}
        <button
          onClick={() => onDismiss(item.id)}
          aria-label="Remove"
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-danger"
        >
          <X size={12} />
        </button>
      </span>
    </li>
  );
}

/**
 * The trader's notification bell.
 *
 * Opening the panel does not mark everything read — a trader who glances at the
 * list and closes it should still see what they have not acted on. Marking is
 * explicit, per row or all at once.
 */
export function NotificationBell({ compact = false }: { compact?: boolean }) {
  const { items, unread, markRead, markAllRead, dismiss } = useNotifications();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        className={`relative rounded-xl text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground ${
          compact ? 'p-2' : 'p-2.5'
        }`}
      >
        <Bell className={compact ? 'h-5 w-5' : 'h-5 w-5'} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 font-mono text-[9px] font-bold leading-none text-danger-foreground">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-[60] mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-popover shadow-xl">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="text-xs font-semibold text-foreground">Notifications</span>
            {unread > 0 && (
              <button
                onClick={() => void markAllRead()}
                className="flex items-center gap-1 text-[11px] font-medium text-primary transition-opacity hover:opacity-80"
              >
                <CheckCheck size={12} />
                Mark all read
              </button>
            )}
          </div>

          <ul className="custom-scrollbar max-h-[24rem] divide-y divide-border overflow-y-auto">
            {items.map((n) => (
              <Row
                key={n.id}
                item={n}
                onRead={(id) => void markRead([id])}
                onDismiss={(id) => void dismiss(id)}
              />
            ))}
          </ul>

          {items.length === 0 && (
            <p className="px-4 py-10 text-center text-xs text-muted-foreground">
              Nothing yet. Account, deposit and contract events show up here.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
