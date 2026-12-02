'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Banknote,
  ChevronRight,
  Coins,
  History,
  ListOrdered,
  PieChart,
  Shield,
  TrendingUp,
  UserPlus,
  Wallet as WalletIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { fmtAmount, fmtPrice, fmtUsd } from '@/lib/format';
import type { ActiveStake, DurationPosition, StakeProduct } from '@/lib/types';
import { usePairs } from '../usePairs';
import { useTickers } from '../useLive';
import { useBalances, useValuedBalances } from '../useBalances';
import { CryptoIcon } from '../crypto/CryptoIcon';
import { MarketTable, Watchlist } from '../market/MarketTable';
import { IlluminatedHero } from './IlluminatedHero';

function greet(): string {
  const h = new Date().getHours();
  const part = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return `${part} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function HomePage() {
  const { brand } = useSession();
  const { pairs } = usePairs();
  const ids = useMemo(() => pairs.map((p) => p.id), [pairs]);
  const tickers = useTickers(ids);
  const { rows } = useBalances();
  const { assets, totalUsd, availableUsd } = useValuedBalances(rows, pairs, tickers);

  const [hide, setHide] = useState(false);
  const [greeting, setGreeting] = useState('Welcome back');
  const [positions, setPositions] = useState<DurationPosition[]>([]);
  const [stakes, setStakes] = useState<ActiveStake[]>([]);
  const [products, setProducts] = useState<StakeProduct[]>([]);

  // The clock is rendered client-side only; formatting it on the server would
  // hydrate against a different minute.
  useEffect(() => {
    setGreeting(greet());
  }, []);

  useEffect(() => {
    let alive = true;
    void Promise.allSettled([
      api.get<{ items: DurationPosition[] }>('/duration/positions'),
      api.get<ActiveStake[]>('/staking/stakes'),
      api.get<StakeProduct[]>('/staking/products'),
    ]).then(([p, s, pr]) => {
      if (!alive) return;
      if (p.status === 'fulfilled') setPositions(p.value.items ?? []);
      if (s.status === 'fulfilled') setStakes(Array.isArray(s.value) ? s.value : []);
      if (pr.status === 'fulfilled') setProducts(Array.isArray(pr.value) ? pr.value : []);
    });
    return () => {
      alive = false;
    };
  }, []);

  const open = positions.filter((p) => p.status === 'OPEN');

  // Unrealised PnL across open contracts, as a share of the portfolio — the
  // one figure that answers "am I up right now".
  const pnlPct = useMemo(() => {
    if (totalUsd <= 0) return 0;
    const pnl = open.reduce((sum, p) => sum + (Number(p.pnl) || 0), 0);
    return (pnl / totalUsd) * 100;
  }, [open, totalUsd]);

  const bestApr = useMemo(
    () => (products.length ? Math.max(...products.map((p) => p.aprBps / 100)) : 0),
    [products],
  );
  const lockRange = useMemo(() => {
    if (!products.length) return '7-180';
    const days = products.map((p) => p.lockDays);
    return `${Math.min(...days)}-${Math.max(...days)}`;
  }, [products]);
  // A product with an unset minimum reads as 0, which would make every tier
  // look free; take the smallest real floor instead.
  const minStake = useMemo(() => {
    const floors = products.map((p) => Number(p.minStake)).filter((n) => Number.isFinite(n) && n > 0);
    return floors.length ? Math.min(...floors) : 10;
  }, [products]);

  return (
    <div className="bg-background">
      <IlluminatedHero
        greeting={greeting}
        headline="TRADE WITH CONFIDENCE"
        tagline={brand?.tagline ?? 'Spot, perpetuals and fixed-time contracts on one venue'}
        totalValue={`$${fmtUsd(totalUsd)}`}
        pnl={pnlPct}
        hideBalances={hide}
        onToggleHideBalances={() => setHide((v) => !v)}
      />

      <div className="mx-auto max-w-[1200px] px-4 py-6 lg:grid lg:grid-cols-[320px_1fr] lg:items-start lg:gap-6 lg:py-8">
        {/* Account rail — the two figures the hero card leaves out, the full
            action grid, and anything already earning. Sticky on desktop so it
            stays put while the market content scrolls beside it. */}
        <aside className="space-y-4 lg:sticky lg:top-24">
          <div className="grid grid-cols-2 gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm">
            <div>
              <p className="mb-0.5 text-[11px] text-muted-foreground">Available balance</p>
              <p className="font-mono text-base font-semibold tabular-nums text-foreground">
                {hide ? '••••' : `$${fmtUsd(availableUsd)}`}
              </p>
            </div>
            <div>
              <p className="mb-0.5 text-[11px] text-muted-foreground">Open contracts</p>
              <p className="font-mono text-base font-semibold tabular-nums text-foreground">
                {open.length}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
            <p className="mb-3 text-xs font-medium text-muted-foreground">Quick actions</p>
            <div className="grid grid-cols-4 gap-2.5">
              <Action icon={WalletIcon} label="Deposit" href="/wallet?action=deposit" />
              <Action icon={Banknote} label="Withdraw" href="/wallet?action=withdraw" />
              <Action icon={ArrowRightLeft} label="Spot" href="/exchange" />
              <Action icon={PieChart} label="Futures" href="/futures" />
              <Action icon={Coins} label="Stake" href="/staking" />
              <Action icon={History} label="History" href="/wallet?tab=history" />
              <Action icon={Shield} label="Verify" href="/profile?tab=kyc" />
              <Action icon={UserPlus} label="Invite" href="/profile?tab=referrals" />
            </div>
          </div>

          {/* Holdings — the actual wallet contents, not a second chart */}
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <span className="flex items-center gap-2">
                <WalletIcon size={14} className="text-muted-foreground" />
                <span className="text-sm font-semibold text-foreground">Holdings</span>
              </span>
              <Link
                href="/wallet"
                className="flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-primary"
              >
                Wallet <ChevronRight size={12} />
              </Link>
            </div>
            {assets.filter((a) => a.total > 0).length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                No funded assets yet
              </p>
            ) : (
              <div className="divide-y divide-border">
                {assets
                  .filter((a) => a.total > 0)
                  .slice(0, 5)
                  .map((a) => (
                    <div
                      key={a.symbol}
                      className="flex items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <CryptoIcon symbol={a.symbol} size="sm" />
                        <span className="truncate text-sm font-medium text-foreground">
                          {a.symbol}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-sm font-semibold tabular-nums text-foreground">
                          {hide ? '••••' : fmtPrice(a.total, a.total >= 1 ? 2 : 6)}
                        </span>
                        <span className="block font-mono text-[11px] tabular-nums text-muted-foreground">
                          {hide ? '••••' : `$${fmtUsd(a.usd)}`}
                        </span>
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </aside>

        {/* Main column — market data leads, personal activity follows */}
        <div className="mt-4 space-y-4 lg:mt-0">
          <div>
            <p className="mb-2 px-0.5 text-xs font-medium text-muted-foreground">Watchlist</p>
            <Watchlist symbols={['BTC', 'ETH', 'SOL']} />
          </div>

          {/* Earn — one accent, real figures from the staking products */}
          <Link
            href="/staking"
            className="group block w-full rounded-2xl border border-border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/40"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10">
                  <TrendingUp size={20} className="text-primary" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">
                    Earn on idle balance
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    Flexible and fixed terms · {lockRange} days · min{' '}
                    {fmtAmount(minStake)} USDT
                  </span>
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-3">
                <span className="text-right">
                  <span className="block font-mono text-lg font-bold leading-none tabular-nums text-success">
                    {bestApr.toFixed(2)}%
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">Max APR</span>
                </span>
                <ChevronRight
                  size={16}
                  className="text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:text-primary"
                />
              </span>
            </div>
          </Link>

          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <span className="flex items-center gap-2">
                <TrendingUp size={14} className="text-muted-foreground" />
                <span className="text-sm font-semibold text-foreground">Market movements</span>
              </span>
              <Link
                href="/market"
                className="flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-primary"
              >
                All markets <ChevronRight size={12} />
              </Link>
            </div>
            <MarketTable limit={8} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* Open contracts */}
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                <ListOrdered size={14} className="text-muted-foreground" />
                <span className="text-sm font-semibold text-foreground">Open contracts</span>
              </div>
              {open.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  No open contracts
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {open.slice(0, 5).map((p) => {
                    const up = p.direction === 'LONG';
                    const pnl = Number(p.pnl) || 0;
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                              up ? 'bg-success/10' : 'bg-danger/10'
                            }`}
                          >
                            <TrendingUp
                              size={14}
                              className={up ? 'text-success' : 'rotate-180 text-danger'}
                            />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {p.symbol}
                            </span>
                            <span
                              className={`block text-[11px] ${up ? 'text-success' : 'text-danger'}`}
                            >
                              {p.direction} · {p.tierLabel}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span
                            className={`block font-mono text-sm font-semibold tabular-nums ${
                              pnl >= 0 ? 'text-success' : 'text-danger'
                            }`}
                          >
                            {pnl >= 0 ? '+' : ''}
                            {fmtUsd(pnl)}
                          </span>
                          <span className="block font-mono text-[11px] tabular-nums text-muted-foreground">
                            {fmtUsd(p.stake)} stake
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active stakes */}
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                <Coins size={14} className="text-muted-foreground" />
                <span className="text-sm font-semibold text-foreground">Active stakes</span>
              </div>
              {stakes.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  Nothing staked yet
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {stakes.slice(0, 5).map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <CryptoIcon symbol={s.asset} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-foreground">
                            {s.label}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {(s.aprBps / 100).toFixed(2)}% APR
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-sm font-semibold tabular-nums text-foreground">
                          {fmtPrice(s.amount, 2)} {s.asset}
                        </span>
                        <span className="block font-mono text-[11px] tabular-nums text-success">
                          +{fmtPrice(s.accrued, 6)}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Action({
  icon: Icon,
  label,
  href,
}: {
  icon: ComponentType<{ size?: number; className?: string }>;
  label: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col items-center gap-1.5 rounded-lg border border-border bg-background p-2 transition-all hover:border-primary/40 hover:bg-muted"
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-muted transition-colors group-hover:border-primary/40">
        <Icon size={14} className="text-muted-foreground transition-colors group-hover:text-primary" />
      </span>
      <span className="text-center text-[10px] font-medium leading-tight text-muted-foreground">
        {label}
      </span>
    </Link>
  );
}
