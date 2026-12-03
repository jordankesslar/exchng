'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  QrCode as QrIcon,
  RotateCw,
  Search,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { fmtAmount } from '@/lib/format';
import { CryptoIcon } from '../crypto/CryptoIcon';
import { QrCode } from '../ui/QrCode';

/* ------------------------------------------------------------------ *
 * The deposit screen.
 *
 * A trader sending the wrong asset, or the right asset on the wrong
 * chain, loses it permanently — there is no undo at the protocol
 * level. So this screen is built around removing that mistake: the
 * asset and chain are chosen explicitly, the warning names both back,
 * the address is shown as a QR and as selectable text, and a memo
 * chain says plainly that a transfer without the memo cannot be
 * credited.
 * ------------------------------------------------------------------ */

export interface DepositCoin {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  logoUrl: string | null;
  depositEnabled: boolean;
  maintenance?: boolean;
  minDeposit?: string;
}

export interface DepositNetwork {
  id: string;
  name: string;
  chain: string;
  chainId?: string | null;
  contractAddress?: string | null;
  requiredConfirmations: number;
}

export interface DepositAddressInfo {
  address: string;
  memo?: string | null;
}

export interface DepositRow {
  id: string;
  asset: string;
  network: string;
  amount: string;
  confirmations: number;
  requiredConfirmations: number;
  status: string;
  txHash?: string | null;
  createdAt: string;
}

const ADDRESS_ERRORS: Record<string, string> = {
  NO_ADDRESS: 'No deposit address is configured for this network yet',
  ADDRESS_UNAVAILABLE: 'No deposit address is configured for this network yet',
  DEPOSITS_DISABLED: 'Deposits are switched off for this asset',
  NETWORK_NOT_FOUND: 'That network is no longer available',
};

function CopyField({
  label,
  value,
  mono = true,
  tone = 'default',
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'default' | 'warn';
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard denied — the value stays selectable by hand */
    }
  }

  return (
    <div
      className={`rounded-xl border p-3 ${
        tone === 'warn' ? 'border-warning/50 bg-warning/5' : 'border-border bg-muted/30'
      }`}
    >
      <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <div className="flex items-start gap-2">
        <span
          className={`min-w-0 flex-1 break-all text-xs leading-relaxed text-foreground ${
            mono ? 'font-mono' : ''
          }`}
        >
          {value}
        </span>
        <button
          onClick={copy}
          aria-label={`Copy ${label.toLowerCase()}`}
          className="shrink-0 rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
        >
          {copied ? (
            <span className="flex items-center gap-1 text-success">
              <Check size={11} />
              Copied
            </span>
          ) : (
            <span className="flex items-center gap-1">
              <Copy size={11} />
              Copy
            </span>
          )}
        </button>
      </div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-[11px] text-muted-foreground">{k}</span>
      <span className="font-mono text-xs tabular-nums text-foreground">{v}</span>
    </div>
  );
}

/** Confirmation progress for a deposit that is on chain but not yet credited. */
function Confirmations({ row }: { row: DepositRow }) {
  const need = Math.max(1, row.requiredConfirmations || 1);
  const have = Math.min(need, Math.max(0, row.confirmations));
  const done = row.status === 'CREDITED';
  const pct = done ? 100 : (have / need) * 100;

  return (
    <span className="flex items-center gap-2">
      <span className="h-1 w-14 overflow-hidden rounded-full bg-muted">
        <span
          className={`block h-full rounded-full transition-[width] duration-500 ${
            done ? 'bg-success' : 'bg-primary'
          }`}
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
        {done ? 'credited' : `${have}/${need}`}
      </span>
    </span>
  );
}

export function DepositPanel({
  coins,
  onCredited,
}: {
  coins: DepositCoin[];
  /** Called when a deposit appears as credited, so balances refresh. */
  onCredited?: () => void;
}) {
  const depositable = useMemo(() => coins.filter((c) => c.depositEnabled), [coins]);

  const [coinId, setCoinId] = useState('');
  const [query, setQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [networks, setNetworks] = useState<DepositNetwork[]>([]);
  const [networkId, setNetworkId] = useState('');
  const [address, setAddress] = useState<DepositAddressInfo | null>(null);
  const [addressError, setAddressError] = useState('');
  const [loadingAddress, setLoadingAddress] = useState(false);
  const [rows, setRows] = useState<DepositRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [credited, setCredited] = useState(0);

  useEffect(() => {
    setCoinId((current) =>
      current && depositable.some((c) => c.id === current) ? current : (depositable[0]?.id ?? ''),
    );
  }, [depositable]);

  const coin = depositable.find((c) => c.id === coinId) ?? null;
  const network = networks.find((n) => n.id === networkId) ?? null;

  useEffect(() => {
    if (!coinId) return;
    setAddress(null);
    setAddressError('');
    setNetworkId('');
    let alive = true;
    void api
      .get<DepositNetwork[]>(`/wallet/networks?coinId=${coinId}`)
      .then((list) => {
        if (!alive) return;
        setNetworks(list ?? []);
        setNetworkId(list?.[0]?.id ?? '');
      })
      .catch(() => {
        if (alive) setNetworks([]);
      });
    return () => {
      alive = false;
    };
  }, [coinId]);

  useEffect(() => {
    if (!coinId || !networkId) return;
    let alive = true;
    setLoadingAddress(true);
    setAddressError('');
    void api
      .get<DepositAddressInfo>(`/wallet/deposit-address?coinId=${coinId}&networkId=${networkId}`)
      .then((res) => {
        if (alive) setAddress(res);
      })
      .catch((err) => {
        if (!alive) return;
        setAddress(null);
        const code = err instanceof ApiError ? err.code : 'UNKNOWN';
        setAddressError(ADDRESS_ERRORS[code] ?? 'No deposit address available');
      })
      .finally(() => {
        if (alive) setLoadingAddress(false);
      });
    return () => {
      alive = false;
    };
  }, [coinId, networkId]);

  const loadRows = useCallback(async () => {
    setLoadingRows(true);
    try {
      const res = await api.get<DepositRow[] | { items: DepositRow[] }>('/wallet/deposits');
      const items = Array.isArray(res) ? res : (res.items ?? []);
      setRows(items);
      // A newly credited deposit means the balance changed; tell the parent
      // rather than polling balances separately.
      const done = items.filter((r) => r.status === 'CREDITED').length;
      setCredited((prev) => {
        if (prev !== 0 && done > prev) onCredited?.();
        return done;
      });
    } catch {
      /* keep whatever is on screen */
    } finally {
      setLoadingRows(false);
    }
  }, [onCredited]);

  useEffect(() => {
    void loadRows();
    // A deposit lands when the chain says so, not when the trader clicks, so
    // the list polls while the screen is open.
    const t = setInterval(loadRows, 15_000);
    return () => clearInterval(t);
  }, [loadRows]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return depositable;
    return depositable.filter(
      (c) => c.symbol.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    );
  }, [depositable, query]);

  const mine = rows.filter((r) => !coin || r.asset === coin.symbol);

  if (depositable.length === 0) {
    return (
      <p className="rounded-2xl border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
        No asset is open for deposits right now.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* ---------------------------- choose ---------------------------- */}
        <div className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
              Step 1 · Choose the asset
            </span>
            <button
              onClick={() => setPickerOpen((v) => !v)}
              aria-expanded={pickerOpen}
              className="flex w-full items-center gap-3 rounded-xl border border-border bg-input/30 px-3 py-2.5 text-left transition-colors hover:border-primary/40"
            >
              {coin ? (
                <>
                  <CryptoIcon symbol={coin.symbol} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground">
                      {coin.symbol}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {coin.name}
                    </span>
                  </span>
                </>
              ) : (
                <span className="flex-1 text-sm text-muted-foreground">Pick an asset</span>
              )}
              <ChevronDown
                size={16}
                className={`shrink-0 text-muted-foreground transition-transform ${
                  pickerOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {pickerOpen && (
              <div className="mt-2 overflow-hidden rounded-xl border border-border bg-popover">
                <label className="flex items-center gap-2 border-b border-border px-3 py-2">
                  <Search size={13} className="shrink-0 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search asset"
                    aria-label="Search asset"
                    className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                  />
                </label>
                <div className="custom-scrollbar max-h-56 overflow-y-auto">
                  {matches.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => {
                        setCoinId(c.id);
                        setPickerOpen(false);
                        setQuery('');
                      }}
                      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-muted ${
                        c.id === coinId ? 'bg-muted/60' : ''
                      }`}
                    >
                      <CryptoIcon symbol={c.symbol} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-foreground">
                          {c.symbol}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {c.name}
                        </span>
                      </span>
                      {c.maintenance && (
                        <span className="shrink-0 rounded border border-warning/40 px-1 py-0.5 text-[9px] font-semibold uppercase text-warning">
                          paused
                        </span>
                      )}
                    </button>
                  ))}
                  {matches.length === 0 && (
                    <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                      Nothing matches “{query}”.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
              Step 2 · Choose the network
            </span>
            {networks.length === 0 ? (
              <p className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                No network is enabled for {coin?.symbol ?? 'this asset'}.
              </p>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {networks.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => setNetworkId(n.id)}
                    aria-pressed={n.id === networkId}
                    className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                      n.id === networkId
                        ? 'border-primary bg-primary/10'
                        : 'border-border hover:border-primary/40'
                    }`}
                  >
                    <span
                      className={`block text-xs font-semibold ${
                        n.id === networkId ? 'text-primary' : 'text-foreground'
                      }`}
                    >
                      {n.name}
                    </span>
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      {n.chain}
                      {n.chainId ? ` · chain ${n.chainId}` : ''} · {n.requiredConfirmations} conf
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* The warning names both the asset and the chain back, because that
              pairing is exactly what gets mistaken. */}
          {coin && network && (
            <div className="flex gap-2.5 rounded-xl border border-warning/50 bg-warning/5 p-3">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" />
              <p className="text-[11px] leading-relaxed text-foreground">
                Send <span className="font-semibold">{coin.symbol}</span> only, on the{' '}
                <span className="font-semibold">{network.name}</span> network. Sending any other
                asset, or {coin.symbol} on a different chain, loses the funds permanently — a
                transfer cannot be reversed or recovered by support.
              </p>
            </div>
          )}

          {coin && network && (
            <div className="divide-y divide-border rounded-xl border border-border px-3 py-1">
              <Fact
                k="Minimum deposit"
                v={
                  Number(coin.minDeposit ?? 0) > 0
                    ? `${fmtAmount(coin.minDeposit, 8)} ${coin.symbol}`
                    : 'none'
                }
              />
              <Fact k="Credited after" v={`${network.requiredConfirmations} confirmations`} />
              {network.contractAddress && (
                <Fact
                  k="Token contract"
                  v={`${network.contractAddress.slice(0, 10)}…${network.contractAddress.slice(-6)}`}
                />
              )}
            </div>
          )}
        </div>

        {/* ----------------------------- the code ------------------------- */}
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <QrIcon size={13} />
            Step 3 · Send to this address
          </span>

          <div className="flex justify-center">
            {loadingAddress ? (
              <div className="flex h-[168px] w-[168px] items-center justify-center rounded-xl border border-border bg-muted/30">
                <Loader2 size={18} className="animate-spin text-muted-foreground" />
              </div>
            ) : address?.address ? (
              <QrCode
                value={address.address}
                size={168}
                label={`${coin?.symbol ?? ''} deposit address QR code`}
              />
            ) : (
              <div className="flex h-[168px] w-[168px] items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-4 text-center text-[11px] leading-relaxed text-muted-foreground">
                {addressError || 'Pick an asset and network'}
              </div>
            )}
          </div>

          {address?.address && (
            <>
              <CopyField label={`${coin?.symbol ?? ''} address`} value={address.address} />

              {address.memo && (
                <>
                  <CopyField label="Memo / tag" value={address.memo} tone="warn" />
                  <p className="text-[11px] leading-relaxed text-warning">
                    This chain needs the memo. A transfer that arrives without it cannot be matched
                    to your account automatically.
                  </p>
                </>
              )}

              <p className="text-[11px] leading-relaxed text-muted-foreground">
                The balance appears on its own once the network reaches{' '}
                {network?.requiredConfirmations ?? '—'} confirmations. Nothing to submit here.
              </p>
            </>
          )}
        </div>
      </div>

      {/* ---------------------------- history ----------------------------- */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <span className="text-xs font-semibold text-foreground">
            {coin ? `${coin.symbol} deposits` : 'Deposits'}
          </span>
          <button
            onClick={() => void loadRows()}
            aria-label="Reload deposits"
            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {loadingRows ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <RotateCw size={13} />
            )}
          </button>
        </div>

        {mine.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            No {coin?.symbol ?? ''} deposits yet. Incoming transfers show here while they confirm.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {mine.slice(0, 12).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <span className="font-mono text-xs font-bold tabular-nums text-success">
                  +{fmtAmount(r.amount, 8)} {r.asset}
                </span>
                <span className="text-[10px] text-muted-foreground">{r.network}</span>
                <Confirmations row={r} />
                <span className="min-w-0 flex-1 truncate text-right font-mono text-[10px] text-muted-foreground">
                  {r.txHash ?? '—'}
                </span>
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                  {new Date(r.createdAt).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
