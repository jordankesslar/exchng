'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RotateCw, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import { fmtAmount, fmtPrice } from '@/lib/format';
import {
  Empty,
  Scroller,
  Side,
  StatusText,
  Tabs,
  td,
  tdMuted,
  tdNum,
  th,
  when,
  type TabSpec,
} from './activity';

/* ------------------------------------------------------------------ *
 * Everything the trader has done on spot: working orders, the full
 * order history and every fill. Three reads, three tabs, one panel
 * under the ticket.
 * ------------------------------------------------------------------ */

type Tab = 'open' | 'orders' | 'trades';

interface PairRef {
  symbol: string;
  priceDecimals: number;
  qtyDecimals: number;
}

interface OrderRow {
  id: string;
  side: 'BUY' | 'SELL';
  type: string;
  tif: string;
  status: string;
  price: string | null;
  qty: string;
  filledQty: string;
  avgPrice: string | null;
  rejectedReason?: string | null;
  createdAt: string;
  pair: PairRef;
}

interface FillRow {
  id: string;
  price: string;
  qty: string;
  notional: string;
  makerFee: string;
  takerFee: string;
  makerUserId: string;
  takerUserId: string;
  feeAsset: string;
  createdAt: string;
  pair: PairRef;
}

/** Share of an order that has been filled, as a percentage for the bar. */
function fillPct(row: OrderRow): number {
  const q = Number(row.qty);
  const f = Number(row.filledQty);
  if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(f)) return 0;
  return Math.max(0, Math.min(100, (f / q) * 100));
}

export function SpotActivity({
  /** Bumped by the parent after a ticket submits, to pull the new row in. */
  refresh = 0,
  onChanged,
  /** When set, only this pair's rows are shown; the tabs still count globally. */
  symbol,
}: {
  refresh?: number;
  onChanged?: () => void;
  symbol?: string;
}) {
  const { me } = useSession();
  const [tab, setTab] = useState<Tab>('open');
  const [open, setOpen] = useState<OrderRow[]>([]);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [trades, setTrades] = useState<FillRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [onlyThis, setOnlyThis] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [o, h, t] = await Promise.allSettled([
      api.get<OrderRow[]>('/spot/orders'),
      api.get<OrderRow[]>('/spot/history'),
      api.get<FillRow[]>('/spot/trades'),
    ]);
    if (o.status === 'fulfilled') setOpen(Array.isArray(o.value) ? o.value : []);
    if (h.status === 'fulfilled') setOrders(Array.isArray(h.value) ? h.value : []);
    if (t.status === 'fulfilled') setTrades(Array.isArray(t.value) ? t.value : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  async function cancel(id: string) {
    setBusyId(id);
    setMsg('');
    try {
      await api.post('/spot/orders/cancel', { orderId: id });
      await load();
      onChanged?.();
    } catch (err) {
      setMsg(`Could not cancel: ${err instanceof ApiError ? err.code : 'unknown'}`);
    } finally {
      setBusyId(null);
    }
  }

  const keep = <T extends { pair: PairRef }>(rows: T[]) =>
    onlyThis && symbol ? rows.filter((r) => r.pair.symbol === symbol) : rows;

  const openRows = keep(open);
  const orderRows = keep(orders);
  const tradeRows = keep(trades);

  const tabs: TabSpec<Tab>[] = [
    { id: 'open', label: 'Open orders', count: openRows.length },
    { id: 'orders', label: 'Order history' },
    { id: 'trades', label: 'Trade history' },
  ];

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Tabs
        items={tabs}
        value={tab}
        onChange={setTab}
        right={
          <span className="flex items-center gap-2">
            {symbol && (
              <button
                onClick={() => setOnlyThis((v) => !v)}
                aria-pressed={onlyThis}
                className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  onlyThis
                    ? 'border-primary/50 bg-primary/10 text-primary'
                    : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {symbol} only
              </button>
            )}
            <button
              onClick={() => void load()}
              aria-label="Reload"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {loading ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <RotateCw size={13} />
              )}
            </button>
          </span>
        }
      />

      {msg && (
        <p role="alert" className="px-3 py-2 text-[11px] font-medium text-danger">
          {msg}
        </p>
      )}

      {tab === 'open' &&
        (openRows.length === 0 ? (
          <Empty>No working orders. A limit order that has not filled yet appears here.</Empty>
        ) : (
          <Scroller>
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border">
                <th className={th}>Market</th>
                <th className={th}>Side</th>
                <th className={th}>Type</th>
                <th className={`${th} text-right`}>Price</th>
                <th className={`${th} text-right`}>Amount</th>
                <th className={`${th} text-right`}>Filled</th>
                <th className={th}>Placed</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {openRows.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} font-semibold`}>{r.pair.symbol}</td>
                  <td className={td}>
                    <Side value={r.side} />
                  </td>
                  <td className={`${td} text-muted-foreground`}>
                    {r.type.toLowerCase()}
                    <span className="ml-1 text-[10px] uppercase text-muted-foreground/70">
                      {r.tif}
                    </span>
                  </td>
                  <td className={tdNum}>
                    {r.price ? fmtPrice(r.price, r.pair.priceDecimals) : 'market'}
                  </td>
                  <td className={tdNum}>{fmtAmount(r.qty, r.pair.qtyDecimals)}</td>
                  <td className={tdNum}>
                    <span className="block">{fillPct(r).toFixed(0)}%</span>
                    <span className="mt-1 block h-1 w-16 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-primary transition-[width] duration-300"
                        style={{ width: `${fillPct(r)}%` }}
                      />
                    </span>
                  </td>
                  <td className={tdMuted}>{when(r.createdAt)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      onClick={() => void cancel(r.id)}
                      disabled={busyId === r.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50"
                    >
                      {busyId === r.id ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <X size={11} />
                      )}
                      Cancel
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Scroller>
        ))}

      {tab === 'orders' &&
        (orderRows.length === 0 ? (
          <Empty>No closed orders yet. Filled, cancelled and rejected orders land here.</Empty>
        ) : (
          <Scroller>
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border">
                <th className={th}>Market</th>
                <th className={th}>Side</th>
                <th className={th}>Type</th>
                <th className={`${th} text-right`}>Price</th>
                <th className={`${th} text-right`}>Avg fill</th>
                <th className={`${th} text-right`}>Amount</th>
                <th className={`${th} text-right`}>Filled</th>
                <th className={th}>State</th>
                <th className={th}>Placed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orderRows.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} font-semibold`}>{r.pair.symbol}</td>
                  <td className={td}>
                    <Side value={r.side} />
                  </td>
                  <td className={`${td} text-muted-foreground`}>{r.type.toLowerCase()}</td>
                  <td className={tdMuted}>
                    {r.price ? fmtPrice(r.price, r.pair.priceDecimals) : 'market'}
                  </td>
                  <td className={tdNum}>
                    {r.avgPrice ? fmtPrice(r.avgPrice, r.pair.priceDecimals) : '—'}
                  </td>
                  <td className={tdNum}>{fmtAmount(r.qty, r.pair.qtyDecimals)}</td>
                  <td className={tdMuted}>{fmtAmount(r.filledQty, r.pair.qtyDecimals)}</td>
                  <td className={td}>
                    <StatusText value={r.status} />
                    {r.rejectedReason && (
                      <span className="ml-1 text-[10px] text-muted-foreground">
                        {r.rejectedReason}
                      </span>
                    )}
                  </td>
                  <td className={tdMuted}>{when(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </Scroller>
        ))}

      {tab === 'trades' &&
        (tradeRows.length === 0 ? (
          <Empty>No fills yet. Every execution, maker or taker, is listed here with its fee.</Empty>
        ) : (
          <Scroller>
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border">
                <th className={th}>Market</th>
                <th className={`${th} text-right`}>Price</th>
                <th className={`${th} text-right`}>Amount</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={th}>Role</th>
                <th className={`${th} text-right`}>Fee</th>
                <th className={th}>Filled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tradeRows.map((r) => {
                // A fill carries both sides' fees. Only the trader's own side is
                // theirs to pay, and the venue's house account can sit on the
                // other side of the same row — so the role is read from the ids
                // rather than assumed to be taker.
                const isTaker = r.takerUserId === me?.id;
                return (
                  <tr key={r.id}>
                    <td className={`${td} font-semibold`}>{r.pair.symbol}</td>
                    <td className={tdNum}>{fmtPrice(r.price, r.pair.priceDecimals)}</td>
                    <td className={tdNum}>{fmtAmount(r.qty, r.pair.qtyDecimals)}</td>
                    <td className={tdMuted}>{fmtAmount(r.notional, 2)}</td>
                    <td className={`${td} text-muted-foreground`}>
                      {isTaker ? 'taker' : 'maker'}
                    </td>
                    <td className={tdMuted}>
                      {fmtAmount(isTaker ? r.takerFee : r.makerFee, 8)} {r.feeAsset}
                    </td>
                    <td className={tdMuted}>{when(r.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </Scroller>
        ))}
    </div>
  );
}
