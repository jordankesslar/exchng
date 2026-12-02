'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Banknote, Eye, EyeOff, History, Wallet } from 'lucide-react';
import type { ComponentType } from 'react';
import { useTheme } from '@/lib/theme';
import { useSession } from '@/lib/session';
import { accentRamp, type AccentRamp } from '@/lib/accentRamp';
import { Velaris } from '@/components/ui/velaris';
import { Logo } from '../layout/Logo';

/**
 * The hero: a living gradient rather than a banner. A WebGL simplex-noise
 * field in the venue's own accent fills the section edge to edge, the headline
 * sits on the calm left half and the live portfolio card floats on the right —
 * so the first screen shows both the venue and the viewer's own money.
 *
 * Type is unchanged from the rest of the app: Inter for the interface,
 * JetBrains Mono with tabular figures for every number.
 */
export function IlluminatedHero({
  greeting,
  headline,
  tagline,
  totalValue,
  pnl,
  hideBalances,
  onToggleHideBalances,
}: {
  greeting: string;
  headline: string;
  tagline: string;
  totalValue: string;
  pnl: number;
  hideBalances: boolean;
  onToggleHideBalances: () => void;
}) {
  const { isDark, accent } = useTheme();
  const { brand } = useSession();
  const [ramp, setRamp] = useState<AccentRamp | null>(null);
  // The brand's primary colour is what --primary resolves to unless a visitor
  // picked their own accent, so an operator changing it has to re-read the
  // ramp. A microtask defers the read until BrandTheme has written the new
  // variables, since both run from the same brand change.
  const brandPrimary = brand?.primaryColor ?? '';

  // The ramp is read from the live CSS variables, so it has to be computed in
  // the browser and recomputed whenever the theme, accent or brand changes.
  useEffect(() => {
    const id = requestAnimationFrame(() => setRamp(accentRamp(isDark)));
    return () => cancelAnimationFrame(id);
  }, [isDark, accent, brandPrimary]);

  const body = (
    <div className="relative mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-12 md:py-16 lg:grid-cols-[1.1fr_0.9fr]">
      {/* Left — greeting, headline, actions */}
      <div className="text-center lg:text-left">
        <span className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-card/60 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
          {greeting}
        </span>

        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card/80 shadow-sm backdrop-blur lg:mx-0">
          <Logo size={32} />
        </div>

        <h1 className="mb-1 text-3xl font-bold tracking-tight text-balance text-foreground drop-shadow-sm md:text-5xl">
          {headline}
        </h1>
        <p className="mb-5 text-3xl font-bold tracking-tight text-primary md:text-5xl">
          GROW WITH US
        </p>

        {/* Sits directly on the field, so it takes a stronger text role than
            the usual muted one to stay legible over a bright patch of noise. */}
        <p className="mx-auto mb-8 max-w-xl text-sm font-semibold text-balance text-foreground/75 md:text-base lg:mx-0">
          {tagline}
        </p>

        <div className="flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
          <Link
            href="/futures"
            className="group inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-8 py-3.5 text-sm font-semibold text-primary-foreground shadow-lg transition-colors hover:bg-primary/90 sm:w-auto"
          >
            START TRADING
            <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
          </Link>
          <Link
            href="/wallet"
            className="inline-flex w-full items-center justify-center rounded-2xl border border-border bg-card/80 px-8 py-3.5 text-sm font-semibold text-foreground backdrop-blur transition-colors hover:bg-muted sm:w-auto"
          >
            VIEW WALLET
          </Link>
        </div>
      </div>

      {/* Right — the viewer's own money, floating over the field */}
      <div className="rounded-3xl border border-border bg-card/85 p-5 shadow-2xl backdrop-blur-xl md:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Total portfolio value
            </p>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-foreground md:text-3xl">
                {hideBalances ? '••••••' : totalValue}
              </span>
              {!hideBalances && pnl !== 0 && (
                <span
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    pnl >= 0 ? 'text-success' : 'text-danger'
                  }`}
                >
                  {pnl >= 0 ? '+' : ''}
                  {pnl.toFixed(2)}%
                </span>
              )}
            </div>
          </div>
          <button
            onClick={onToggleHideBalances}
            aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
            className="shrink-0 rounded-xl border border-border p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {hideBalances ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <HeroAction icon={Wallet} label="Deposit" href="/wallet?action=deposit" />
          <HeroAction icon={Banknote} label="Withdraw" href="/wallet?action=withdraw" />
          <HeroAction icon={ArrowRightLeft} label="Trade" href="/exchange" />
          <HeroAction icon={History} label="History" href="/wallet?tab=history" />
        </div>
      </div>
    </div>
  );

  // Until the ramp is read the section renders flat rather than flashing a
  // green default, and a browser without WebGL keeps this as its final state.
  if (!ramp) {
    return (
      <section className="flex w-full items-center border-b border-border bg-background">
        {body}
      </section>
    );
  }

  return (
    <Velaris
      key={`${isDark ? 'dark' : 'light'}-${accent}-${brandPrimary}`}
      bg={ramp.bg}
      colors={ramp.colors}
      speed={1.1}
      grain={0.16}
      height="auto"
      className="border-b border-border"
    >
      {/* A wash between the field and the text, weighted to the left where the
          headline sits. The two themes need different amounts: the shader's
          vignette darkens the edges hard at this aspect ratio, which suits a
          black canvas but would leave the light theme as a murky band, so that
          one gets a much heavier lift. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-background/90 via-background/72 to-background/45 dark:from-background/70 dark:via-background/25 dark:to-transparent"
      />
      <div className="dot-grid pointer-events-none absolute inset-0 text-foreground opacity-[0.07]" aria-hidden="true" />
      {body}
    </Velaris>
  );
}

function HeroAction({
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
      className="group flex flex-col items-center gap-1 rounded-xl border border-border bg-background/70 py-2 transition-all hover:border-primary/40 hover:bg-muted"
    >
      <Icon size={14} className="text-muted-foreground transition-colors group-hover:text-primary" />
      <span className="text-center text-[9px] font-medium leading-tight text-muted-foreground">
        {label}
      </span>
    </Link>
  );
}
