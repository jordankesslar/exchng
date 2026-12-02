'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { fmtAmount, fmtUsd } from '@/lib/format';
import { usePairs } from '../usePairs';
import { useTickers } from '../useLive';
import { useBalances, useValuedBalances } from '../useBalances';
import { CryptoIcon } from '../crypto/CryptoIcon';

interface Coin {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  logoUrl: string | null;
  depositEnabled: boolean;
  withdrawEnabled: boolean;
  minWithdraw: string;
  withdrawFee: string;
}
interface Network {
  id: string;
  name: string;
  chain: string;
  requiredConfirmations: number;
  enabled?: boolean;
}
interface DepositAddress {
  address: string;
  memo?: string | null;
  network?: string;
}
interface Movement {
  id: string;
  asset?: string;
  amount: string;
  status: string;
  txHash?: string | null;
  address?: string | null;
  createdAt: string;
}

const ERRORS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Not enough available balance',
  BELOW_MIN_WITHDRAW: 'Below the minimum withdrawal',
  WITHDRAW_DISABLED: 'Withdrawals are disabled for this coin',
  TOTP_REQUIRED: 'Two-factor code required',
  BAD_TOTP: 'Two-factor code rejected',
  NO_ADDRESS: 'No deposit address is configured for this network',
  ADDRESS_UNAVAILABLE: 'No deposit address is configured for this network',
  CLAIM_DISABLED: 'The demo faucet is disabled here',
};

function codeOf(err: unknown) {
  return err instanceof ApiError ? err.code : 'UNKNOWN';
}

type Tab = 'deposit' | 'withdraw' | 'history';

export function WalletView() {
  const params = useSearchParams();
  const { pairs } = usePairs();
  const ids = useMemo(() => pairs.map((p) => p.id), [pairs]);
  const tickers = useTickers(ids);

  const [refresh, setRefresh] = useState(0);
  const { rows: balances } = useBalances(refresh);
  const { assets, totalUsd } = useValuedBalances(balances, pairs, tickers);

  const initialTab: Tab =
    params.get('action') === 'withdraw'
      ? 'withdraw'
      : params.get('tab') === 'history'
        ? 'history'
        : 'deposit';

  const [tab, setTab] = useState<Tab>(initialTab);
  const [coins, setCoins] = useState<Coin[]>([]);
  const [coinId, setCoinId] = useState('');
  const [networks, setNetworks] = useState<Network[]>([]);
  const [networkId, setNetworkId] = useState('');
  const [address, setAddress] = useState<DepositAddress | null>(null);
  const [deposits, setDeposits] = useState<Movement[]>([]);
  const [withdrawals, setWithdrawals] = useState<Movement[]>([]);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const [amount, setAmount] = useState('');
  const [dest, setDest] = useState('');
  const [totp, setTotp] = useState('000000');

  const coin = coins.find((c) => c.id === coinId) ?? null;
  const available = Number(balances.find((b) => b.symbol === coin?.symbol)?.available ?? '0');

  const loadMovements = useCallback(async () => {
    const [d, w] = await Promise.all([
      api.get<Movement[] | { items: Movement[] }>('/wallet/deposits').catch(() => []),
      api.get<Movement[] | { items: Movement[] }>('/wallet/withdrawals').catch(() => []),
    ]);
    setDeposits(Array.isArray(d) ? d : (d.items ?? []));
    setWithdrawals(Array.isArray(w) ? w : (w.items ?? []));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const list = await api.get<Coin[]>('/wallet/coins');
        setCoins(list);
        setCoinId((cur) => cur || list[0]?.id || '');
      } catch {
        /* the panel renders its empty state */
      }
      void loadMovements();
    })();
  }, [loadMovements]);

  useEffect(() => {
    if (!coinId) return;
    setAddress(null);
    setNetworkId('');
    api
      .get<Network[]>(`/wallet/networks?coinId=${coinId}`)
      .then((list) => {
        setNetworks(list);
        setNetworkId(list[0]?.id ?? '');
      })
      .catch(() => setNetworks([]));
  }, [coinId]);

  useEffect(() => {
    if (!coinId || !networkId) return;
    setError('');
    api
      .get<DepositAddress>(`/wallet/deposit-address?coinId=${coinId}&networkId=${networkId}`)
      .then(setAddress)
      .catch((err) => {
        setAddress(null);
        setError(ERRORS[codeOf(err)] ?? 'No deposit address available');
      });
  }, [coinId, networkId]);

  const network = networks.find((n) => n.id === networkId) ?? null;

  const withdrawError = useMemo(() => {
    const n = Number(amount) || 0;
    if (!coin) return 'Pick a coin';
    if (!coin.withdrawEnabled) return 'Withdrawals are disabled for this coin';
    if (n <= 0) return 'Enter an amount';
    if (n < Number(coin.minWithdraw)) return `Min ${fmtAmount(coin.minWithdraw)} ${coin.symbol}`;
    if (n > available) return `Only ${fmtAmount(available)} ${coin.symbol} available`;
    if (dest.trim().length < 8) return 'Enter a destination address';
    if (totp.trim().length !== 6) return 'Enter your six-digit code';
    return '';
  }, [coin, amount, available, dest, totp]);

  async function claim() {
    if (!coinId || !networkId) return;
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api.post('/wallet/deposits/claim', {
        coinId,
        networkId,
        txHash: `demo-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`,
        amount: '1',
      });
      setMsg(`Credited 1 ${coin?.symbol ?? ''} from the demo faucet`);
      await loadMovements();
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(ERRORS[codeOf(err)] ?? 'Could not credit');
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    if (withdrawError || !coin || !network) return;
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api.post('/wallet/withdrawals', {
        coinId: coin.id,
        networkId: network.id,
        amount: String(Number(amount)),
        address: dest.trim(),
        totp: totp.trim(),
      });
      setMsg('Withdrawal requested — it now needs email confirmation and staff approval');
      setAmount('');
      setDest('');
      await loadMovements();
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(ERRORS[codeOf(err)] ?? 'Withdrawal rejected');
    } finally {
      setBusy(false);
    }
  }

  async function copyAddress() {
    if (!address?.address) return;
    try {
      await navigator.clipboard.writeText(address.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard denied — the address is visible to select by hand */
    }
  }

  const funded = assets.filter((a) => a.total > 0);

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6">
      <header className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Wallet</h1>
        <p className="text-sm text-muted-foreground">
          Deposit addresses, withdrawals and the movements behind your balances.
        </p>
      </header>

      <div className="mb-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
        <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
          Estimated value
        </p>
        <p className="font-mono text-2xl font-bold tabular-nums text-foreground">
          ${fmtUsd(totalUsd)}
        </p>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {funded.map((b) => (
          <div key={b.symbol} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
            <span className="mb-2 flex items-center gap-2">
              <CryptoIcon symbol={b.symbol} size="md" />
              <span className="text-sm font-semibold text-foreground">{b.symbol}</span>
            </span>
            <span className="block font-mono text-lg font-bold tabular-nums text-foreground">
              {fmtAmount(b.available, 6)}
            </span>
            <span className="block font-mono text-[11px] tabular-nums text-muted-foreground">
              {b.locked > 0 && `${fmtAmount(b.locked, 6)} locked`}
              {b.locked > 0 && b.staked > 0 && ' · '}
              {b.staked > 0 && `${fmtAmount(b.staked, 6)} staked`}
              {b.locked === 0 && b.staked === 0 && 'all available'}
            </span>
          </div>
        ))}
        {funded.length === 0 && (
          <p className="text-xs text-muted-foreground">No funded assets yet.</p>
        )}
      </div>

      <div className="mb-3 inline-flex rounded-full bg-muted p-1">
        {(['deposit', 'withdraw', 'history'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-full px-5 py-1.5 text-sm font-semibold capitalize transition-colors ${
              tab === t
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
        {tab !== 'history' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Coin
              </span>
              <div className="flex flex-wrap gap-1.5">
                {coins.slice(0, 12).map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setCoinId(c.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      c.id === coinId
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {c.symbol}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Network
              </span>
              <div className="flex flex-wrap gap-1.5">
                {networks.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => setNetworkId(n.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      n.id === networkId
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {n.name}
                  </button>
                ))}
                {networks.length === 0 && (
                  <span className="text-xs text-muted-foreground">No networks</span>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'deposit' && (
          <>
            <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[11px] text-muted-foreground">Deposit address</span>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono text-xs text-foreground">
                    {address?.address ?? '—'}
                  </span>
                  {address?.address && (
                    <button
                      onClick={copyAddress}
                      aria-label="Copy address"
                      className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                    </button>
                  )}
                </span>
              </div>
              {address?.memo && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-muted-foreground">Memo</span>
                  <span className="font-mono text-xs text-foreground">{address.memo}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-muted-foreground">Confirmations required</span>
                <span className="font-mono text-xs tabular-nums text-foreground">
                  {network?.requiredConfirmations ?? '—'}
                </span>
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              Send only {coin?.symbol} on {network?.name ?? 'this network'}. Anything else is lost.
            </p>

            <button
              onClick={claim}
              disabled={busy || !address}
              className="inline-flex items-center justify-center rounded-xl border border-border px-4 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                `Credit 1 ${coin?.symbol ?? ''} (demo faucet)`
              )}
            </button>
            <p className="text-[11px] text-muted-foreground">
              There is no chain scanner in this build, so the faucet stands in for an observed
              transfer. It is blocked in production.
            </p>
          </>
        )}

        {tab === 'withdraw' && (
          <>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Amount · <span className="font-mono tabular-nums">{fmtAmount(available)}</span>{' '}
                {coin?.symbol} available
              </span>
              <span className="flex items-center gap-2 rounded-xl border border-border bg-input/40 px-3 py-2.5">
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="0"
                  inputMode="decimal"
                  className="min-w-0 flex-1 bg-transparent font-mono text-sm tabular-nums text-foreground outline-none"
                />
                <span className="shrink-0 text-xs text-muted-foreground">{coin?.symbol}</span>
              </span>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Destination address
              </span>
              <input
                value={dest}
                onChange={(e) => setDest(e.target.value)}
                placeholder="Paste an address"
                className="w-full rounded-xl border border-border bg-input/40 px-3 py-2.5 font-mono text-sm text-foreground outline-none focus:border-primary/60"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Two-factor code
              </span>
              <input
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                className="w-full rounded-xl border border-border bg-input/40 px-3 py-2.5 font-mono text-sm tabular-nums tracking-[0.3em] text-foreground outline-none focus:border-primary/60"
              />
            </label>

            <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Network fee</span>
                <span className="font-mono text-xs tabular-nums text-foreground">
                  {fmtAmount(coin?.withdrawFee ?? '0', 8)} {coin?.symbol}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Minimum</span>
                <span className="font-mono text-xs tabular-nums text-foreground">
                  {fmtAmount(coin?.minWithdraw ?? '0', 8)} {coin?.symbol}
                </span>
              </div>
            </div>

            {(error || (Number(amount) > 0 && withdrawError)) && (
              <p role="alert" className="text-xs font-medium text-danger">
                {error || withdrawError}
              </p>
            )}
            {msg && <p className="text-xs font-medium text-success">{msg}</p>}

            <button
              onClick={withdraw}
              disabled={busy || !!withdrawError}
              className="inline-flex w-full items-center justify-center rounded-2xl bg-primary py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 sm:w-auto sm:px-8"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Request withdrawal'}
            </button>
          </>
        )}

        {tab === 'history' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <MovementList title="Deposits" rows={deposits} credit />
            <MovementList title="Withdrawals" rows={withdrawals} credit={false} />
          </div>
        )}

        {tab === 'deposit' && error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
        {tab === 'deposit' && msg && <p className="text-xs font-medium text-success">{msg}</p>}
      </div>
    </div>
  );
}

function MovementList({
  title,
  rows,
  credit,
}: {
  title: string;
  rows: Movement[];
  credit: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {rows.length}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="px-3 py-6 text-center text-xs text-muted-foreground">No {title.toLowerCase()} yet.</p>
      ) : (
        <div className="divide-y divide-border">
          {rows.slice(0, 10).map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span
                className={`shrink-0 font-mono text-xs tabular-nums ${
                  credit ? 'text-success' : 'text-danger'
                }`}
              >
                {credit ? '+' : '−'}
                {fmtAmount(r.amount, 8)}
              </span>
              <span className="min-w-0 flex-1 truncate text-center font-mono text-[10px] text-muted-foreground">
                {r.txHash ?? r.address ?? '—'}
              </span>
              <span
                className={`shrink-0 text-[10px] font-semibold ${
                  r.status === 'CREDITED' || r.status === 'COMPLETED'
                    ? 'text-success'
                    : 'text-muted-foreground'
                }`}
              >
                {r.status}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
