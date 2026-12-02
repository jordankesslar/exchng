'use client';

import { useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { useSession } from '@/lib/session';
import { DEMO_LOGIN } from '@/lib/config';
import { ApiError } from '@/lib/api';
import { Logo } from './layout/Logo';

const MESSAGES: Record<string, string> = {
  BAD_CREDENTIALS: 'Email or password is incorrect',
  EMAIL_UNVERIFIED: 'This account has not verified its email',
  ACCOUNT_SUSPENDED: 'This account is suspended',
  TOTP_REQUIRED: 'Enter your two-factor code',
};

export function LoginView() {
  const { brand, login } = useSession();
  const [email, setEmail] = useState(DEMO_LOGIN.email);
  const [password, setPassword] = useState(DEMO_LOGIN.password);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      // On success the session context flips to authenticated and the shell
      // swaps this view for the app — no client navigation needed.
      await login(email.trim(), password);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      setError(MESSAGES[code] ?? 'Could not sign in. Check the API is running.');
      setBusy(false);
    }
  }

  const name = brand?.name ?? 'Exchange';

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-12">
      {/* The same eclipse glow the home hero uses, so signing in and arriving
          read as one product rather than two. */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="sphere-dark sphere-glow-dark-top absolute left-1/2 hidden h-[700px] w-[700px] rounded-full opacity-0 animate-[onloadbgt_1s_ease-in-out_forwards] dark:block" />
        <div className="sphere-light sphere-glow-light-top absolute left-1/2 h-[700px] w-[700px] rounded-full opacity-0 animate-[onloadbgt_1s_ease-in-out_forwards] dark:hidden" />
      </div>

      <div className="relative z-10 w-full max-w-sm rounded-3xl border border-border bg-card/90 p-6 shadow-lg backdrop-blur-xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-border bg-background">
            <Logo size={26} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-base font-bold tracking-tight text-foreground">{name}</div>
            <div className="truncate text-xs text-muted-foreground">
              {brand?.tagline ?? 'Spot and duration contracts, live'}
            </div>
          </div>
        </div>

        <h1 className="mb-1 text-2xl font-bold tracking-tight text-foreground">Sign in to trade</h1>
        <p className="mb-6 text-sm text-muted-foreground">
          Markets are live and prices stream as soon as you are in.
        </p>

        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-1.5">
            <label htmlFor="email" className="text-xs font-medium text-muted-foreground">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-xl border border-border bg-input/40 px-3.5 py-2.5 text-sm text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-ring/25"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="text-xs font-medium text-muted-foreground">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-xl border border-border bg-input/40 px-3.5 py-2.5 text-sm text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-ring/25"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                Sign in
                <ArrowRight size={15} />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 rounded-xl border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
          Seeded demo trader, funded and verified
          <br />
          <code className="font-mono text-foreground">{DEMO_LOGIN.email}</code>
          {' · '}
          <code className="font-mono text-foreground">{DEMO_LOGIN.password}</code>
        </div>

        {brand?.footerText && (
          <p className="mt-4 text-center text-[10px] text-muted-foreground">{brand.footerText}</p>
        )}
      </div>
    </div>
  );
}
