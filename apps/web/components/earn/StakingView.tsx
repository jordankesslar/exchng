'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { LineChart, Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { ActiveStake, StakeProduct } from '@/lib/types';
import { fmtAmount } from '@/lib/format';
import { useBalances } from '../useBalances';
import { CryptoIcon } from '../crypto/CryptoIcon';
import { RoiChart } from './RoiChart';

const ERRORS: Record<string, string> = {
  BELOW_MIN_STAKE: 'Below this product’s minimum',
  ABOVE_MAX_STAKE: 'Above this product’s maximum',
  CAPACITY_EXCEEDED: 'Product capacity is full',
  INSUFFICIENT_FUNDS: 'Not enough available balance',
  LOCKED: 'Still locked — unstaking early forfeits the penalty',
  NOT_ACTIVE: 'This stake is no longer active',
};

/** Rewards accrue per second server-side; mirror that between reads. */
function useAccrual(stakes: ActiveStake[]) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (stakes.length === 0) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [stakes.length]);

  const base = useMemo(() => {
    const at = Date.now();
    return stakes.map((s) => ({
      id: s.id,
      from: Number(s.accrued),
      at,
      perSec: (Number(s.amount) * s.aprBps) / 10_000 / 31_536_000,
    }));
  }, [stakes]);

  return (id: string) => {
    const row = base.find((b) => b.id === id);
    if (!row) return 0;
    return row.from + row.perSec * ((Date.now() - row.at) / 1000);
  };
}

function Metric({ k, v, tone }: { k: string; v: string; tone?: 'up' | 'down' }) {
  return (
    <div className="rounded-xl border border-border bg-background/40 px-3 py-2">
      <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">{k}</span>
      <span
        className={`block font-mono text-xs font-semibold tabular-nums ${
          tone === 'up' ? 'text-success' : tone === 'down' ? 'text-warning' : 'text-foreground'
        }`}
      >
        {v}
      </span>
    </div>
  );
}

export function StakingView() {
  const [products, setProducts] = useState<StakeProduct[]>([]);
  const [stakes, setStakes] = useState<ActiveStake[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [openStake, setOpenStake] = useState<string | null>(null);

  const { rows: balances } = useBalances(refresh);

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([
        api.get<StakeProduct[]>('/staking/products'),
        api.get<ActiveStake[]>('/staking/stakes').catch(() => [] as ActiveStake[]),
      ]);
      setProducts(Array.isArray(p) ? p : []);
      setStakes(Array.isArray(s) ? s : []);
    } catch {
      /* keep the last figures on screen */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const accrualOf = useAccrual(stakes);
  const product = products.find((p) => p.id === selected) ?? products[0] ?? null;
  const available = Number(
    balances.find((b) => b.symbol === product?.coin.symbol)?.available ?? '0',
  );
  const amountNum = Number(amount) || 0;

  const validation = useMemo(() => {
    if (!product) return 'No products available';
    if (amountNum <= 0) return 'Enter an amount';
    if (amountNum < Number(product.minStake))
      return `Min ${fmtAmount(product.minStake)} ${product.coin.symbol}`;
    if (amountNum > Number(product.maxStake))
      return `Max ${fmtAmount(product.maxStake)} ${product.coin.symbol}`;
    if (amountNum > available)
      return `Only ${fmtAmount(available)} ${product.coin.symbol} available`;
    return '';
  }, [product, amountNum, available]);

  async function stake() {
    if (!product || validation) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      await api.post('/staking/stakes', {
        productId: product.id,
        amount: String(amountNum),
        autoCompound: product.autoCompound,
      });
      setNote(`Staked ${fmtAmount(amountNum)} ${product.coin.symbol}`);
      setAmount('');
      await load();
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(ERRORS[err instanceof ApiError ? err.code : ''] ?? 'Could not stake');
    } finally {
      setBusy(false);
    }
  }

  async function redeem(stakeId: string) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      // Term products refuse early redemption server-side; flexible ones allow
      // it at any time. The LOCKED code is surfaced as-is.
      await api.del(`/staking/stakes/${stakeId}`);
      setNote('Unstaked');
      await load();
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(ERRORS[err instanceof ApiError ? err.code : ''] ?? 'Could not unstake');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-6">
        <div className="shimmer h-10 w-48 rounded-lg" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="shimmer h-36 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6">
      <header className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Earn</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Staking moves balance from available to staked through the ledger. Rewards accrue per
          second and are paid on redemption.
        </p>
      </header>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {products.map((p) => {
          const on = p.id === product?.id;
          return (
            <button
              key={p.id}
              onClick={() => setSelected(p.id)}
              aria-pressed={on}
              className={`rounded-2xl border bg-card p-4 text-left shadow-sm transition-colors ${
                on ? 'border-primary' : 'border-border hover:border-primary/40'
              }`}
            >
              <span className="mb-3 flex items-center gap-2.5">
                <CryptoIcon symbol={p.coin.symbol} url={p.coin.logoUrl} size="md" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    {p.label}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {p.lockDays === 0 ? 'Flexible' : `${p.lockDays}-day lock`}
                  </span>
                </span>
              </span>
              <span className="block font-mono text-2xl font-bold tabular-nums text-success">
                {(p.aprBps / 100).toFixed(2)}
                <span className="text-sm font-medium text-muted-foreground"> % APR</span>
              </span>
              <span className="mt-1 block font-mono text-[11px] tabular-nums text-muted-foreground">
                min {fmtAmount(p.minStake)} {p.coin.symbol}
              </span>
            </button>
          );
        })}
        {products.length === 0 && (
          <p className="text-xs text-muted-foreground">No staking products are open.</p>
        )}
      </div>

      {product && (
        <div className="mb-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Stake {product.coin.symbol} ·{' '}
                <span className="font-mono tabular-nums">{fmtAmount(available)}</span> available
              </span>
              <span className="flex items-center gap-2 rounded-xl border border-border bg-input/40 px-3 py-2.5">
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="0"
                  className="min-w-0 flex-1 bg-transparent font-mono text-sm tabular-nums text-foreground outline-none"
                />
                <span className="shrink-0 text-xs text-muted-foreground">
                  {product.coin.symbol}
                </span>
              </span>
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {[0.25, 0.5, 0.75, 1].map((f) => (
                  <button
                    key={f}
                    onClick={() =>
                      setAmount(String(Math.min(available * f, Number(product.maxStake))))
                    }
                    className="rounded-lg border border-border py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  >
                    {f === 1 ? 'Max' : `${f * 100}%`}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Reward / year</span>
                <span className="font-mono text-xs font-semibold tabular-nums text-success">
                  {fmtAmount((amountNum * product.aprBps) / 10_000, 6)} {product.coin.symbol}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Unlocks</span>
                <span className="font-mono text-xs tabular-nums text-foreground">
                  {product.lockDays === 0 ? 'Anytime' : `${product.lockDays} days`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Early penalty</span>
                <span className="font-mono text-xs tabular-nums text-foreground">
                  {(product.earlyPenaltyBps / 100).toFixed(2)}%
                </span>
              </div>
            </div>
          </div>

          {/* The return curve for whatever is typed. Before anything is typed
              it charts the product's minimum, so the shape of the product is
              visible without having to commit a figure first. */}
          <div className="mt-4">
            <RoiChart
              principal={amountNum > 0 ? amountNum : Number(product.minStake) || 1}
              aprBps={product.aprBps}
              days={product.lockDays > 0 ? product.lockDays : 365}
              symbol={product.coin.symbol}
              compounds={product.autoCompound}
            />
            {amountNum <= 0 && (
              <p className="mt-1.5 text-[10px] text-muted-foreground">
                Showing the minimum stake of {fmtAmount(product.minStake)} {product.coin.symbol}.
                Enter an amount to chart your own.
              </p>
            )}
          </div>

          {(error || (amountNum > 0 && validation)) && (
            <p role="alert" className="mt-3 text-xs font-medium text-danger">
              {error || validation}
            </p>
          )}
          {note && <p className="mt-3 text-xs font-medium text-success">{note}</p>}

          <button
            onClick={stake}
            disabled={busy || !!validation}
            className="mt-3 inline-flex w-full items-center justify-center rounded-2xl bg-primary py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 lg:w-auto lg:px-8"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : `Stake ${product.coin.symbol}`}
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-sm font-semibold text-foreground">Active stakes</span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {stakes.length}
          </span>
        </div>
        {stakes.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">Nothing staked yet.</p>
        ) : (
          <div className="divide-y divide-border">
            {stakes.map((s) => {
              const locked = new Date(s.unlocksAt).getTime() > Date.now();
              const expanded = openStake === s.id;
              const started = new Date(s.startedAt).getTime();
              const termDays = s.lockDays > 0 ? s.lockDays : 365;
              const elapsedDays = Number.isFinite(started)
                ? Math.max(0, (Date.now() - started) / 86_400_000)
                : 0;
              return (
                <div key={s.id}>
                  <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <CryptoIcon symbol={s.asset} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{s.label}</p>
                      <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {fmtAmount(s.amount)} {s.asset} · {(s.aprBps / 100).toFixed(2)}% APR
                        {s.autoCompound && ' · compounding'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm font-semibold tabular-nums text-success">
                        +{accrualOf(s.id).toFixed(8)}
                      </p>
                      <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {locked
                          ? `unlocks ${new Date(s.unlocksAt).toLocaleDateString()}`
                          : 'unlocked'}
                      </p>
                    </div>
                    <button
                      onClick={() => setOpenStake(expanded ? null : s.id)}
                      aria-expanded={expanded}
                      className="flex items-center gap-1 rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                    >
                      <LineChart size={13} />
                      {expanded ? 'Hide' : 'Chart'}
                    </button>
                    <button
                      onClick={() => redeem(s.id)}
                      disabled={busy}
                      className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
                    >
                      Unstake
                    </button>
                  </div>

                  {expanded && (
                    <div className="px-4 pb-4">
                      <RoiChart
                        principal={Number(s.amount)}
                        aprBps={s.aprBps}
                        days={termDays}
                        symbol={s.asset}
                        compounds={s.autoCompound}
                        elapsedDays={Math.min(elapsedDays, termDays)}
                      />
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        <Metric
                          k="Earned so far"
                          v={`${accrualOf(s.id).toFixed(8)} ${s.asset}`}
                          tone="up"
                        />
                        <Metric
                          k="Day of term"
                          v={`${Math.floor(elapsedDays)} / ${termDays}`}
                        />
                        <Metric
                          k={locked ? 'Early exit penalty' : 'Early exit penalty'}
                          v={
                            locked
                              ? `${(s.earlyPenaltyBps / 100).toFixed(2)}% of the reward`
                              : 'none — unlocked'
                          }
                          tone={locked && s.earlyPenaltyBps > 0 ? 'down' : undefined}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
