'use client';

import { Clock, Coins, Layers, Shield, Wallet, Zap } from 'lucide-react';
import { useSession } from '@/lib/session';

const FEATURES = [
  {
    icon: Layers,
    title: 'Spot trading',
    body: 'Market and limit orders settled against a double-entry ledger, with balances moved in one transaction so a fill can never half-apply.',
  },
  {
    icon: Clock,
    title: 'Duration contracts',
    body: 'Fixed-length positions on a seeded price path. The entry, the path and the settlement price are all recomputed from the same seed, so a contract reads the same every time it is loaded.',
  },
  {
    icon: Coins,
    title: 'Staking',
    body: 'Flexible and fixed terms. Rewards accrue per second against the staked balance and are paid on redemption.',
  },
  {
    icon: Wallet,
    title: 'Wallet',
    body: 'Per-coin, per-network deposit addresses and withdrawals that pass through email confirmation and staff approval before they leave.',
  },
  {
    icon: Shield,
    title: 'Verification',
    body: 'Tiered KYC with manual review. Approval raises deposit and trading caps.',
  },
  {
    icon: Zap,
    title: 'Live prices',
    body: 'Prices stream over one socket and fan out per market, so every board, chart and ticket on screen reads the same number at the same moment.',
  },
];

export function AboutView() {
  const { brand } = useSession();
  const name = brand?.name ?? 'the exchange';

  return (
    <div className="mx-auto max-w-[1000px] px-4 py-8">
      <header className="mb-8">
        <h1 className="mb-2 text-3xl font-bold tracking-tight text-foreground">About {name}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {brand?.tagline ?? 'Spot, perpetuals and fixed-time duration contracts on one venue.'}
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <section key={title} className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
              <Icon size={18} className="text-primary" />
            </span>
            <h2 className="mb-1.5 text-sm font-semibold text-foreground">{title}</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">{body}</p>
          </section>
        ))}
      </div>

      <section className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold text-foreground">Price data</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {brand?.priceAttribution ??
            'Prices come from the venue’s own feed. When the upstream is unavailable the venue runs a synthetic provider, and anything it generated is labelled as generated on the chart.'}
        </p>
      </section>

      {brand?.footerText && (
        <p className="mt-6 text-center text-[11px] text-muted-foreground">{brand.footerText}</p>
      )}
    </div>
  );
}
