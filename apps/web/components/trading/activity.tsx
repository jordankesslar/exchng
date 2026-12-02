'use client';

import type { ReactNode } from 'react';

/* Shared chrome for the activity panels under the ticket: open orders, order
   history, trade history, open contracts and settled contracts. One set of
   primitives so the tables line up with each other and with the book above. */

export const th =
  'whitespace-nowrap px-3 py-2 text-left text-[10px] font-medium uppercase tracking-wide text-muted-foreground';
export const td = 'whitespace-nowrap px-3 py-2.5 text-xs text-foreground';
export const tdNum = 'whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums';
export const tdMuted = `${tdNum} text-muted-foreground`;

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  count?: number;
}

/**
 * The tab strip. A count is only rendered when it is meaningful — a zero on
 * "History" says nothing, whereas "Open · 0" is the useful fact that nothing is
 * running, so the caller decides by passing the number or leaving it out.
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  right,
}: {
  items: TabSpec<T>[];
  value: T;
  onChange: (id: T) => void;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-2 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">
        {items.map((t) => {
          const active = t.id === value;
          return (
            <button
              key={t.id}
              onClick={() => onChange(t.id)}
              aria-current={active ? 'true' : undefined}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {t.label}
              {t.count !== undefined && (
                <span
                  className={`rounded px-1 font-mono text-[10px] tabular-nums ${
                    active ? 'bg-primary/15' : 'bg-muted'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {right}
    </div>
  );
}

export function Scroller({ children }: { children: ReactNode }) {
  return (
    <div className="custom-scrollbar max-h-[22rem] overflow-auto">
      <table className="w-full min-w-[640px] border-collapse">{children}</table>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-10 text-center text-xs text-muted-foreground">{children}</p>;
}

/** A side or direction badge. Buy and long are always green, sell and short red. */
export function Side({ value }: { value: string }) {
  const up = value === 'BUY' || value === 'LONG';
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
        up ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
      }`}
    >
      {value === 'BUY' ? 'Buy' : value === 'SELL' ? 'Sell' : value === 'LONG' ? 'Long' : 'Short'}
    </span>
  );
}

const STATUS_TONE: Record<string, string> = {
  FILLED: 'text-success',
  WON: 'text-success',
  CLOSED: 'text-muted-foreground',
  PARTIAL: 'text-warning',
  NEW: 'text-primary',
  OPEN: 'text-primary',
  CANCELLED: 'text-muted-foreground',
  CLOSED_EARLY: 'text-warning',
  EXPIRED: 'text-muted-foreground',
  REJECTED: 'text-danger',
  LOST: 'text-danger',
  LIQUIDATED: 'text-danger',
};

export function StatusText({ value }: { value: string }) {
  return (
    <span className={`text-[11px] font-semibold ${STATUS_TONE[value] ?? 'text-muted-foreground'}`}>
      {value.replace(/_/g, ' ').toLowerCase()}
    </span>
  );
}

export function when(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
