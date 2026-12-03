'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, Check, Loader2, MailCheck } from 'lucide-react';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme';
import { accentRamp, type AccentRamp } from '@/lib/accentRamp';
import { channels, hexToHsl, readableOn } from '@/lib/brandColor';
import { API_URL, passwordProblems } from '@/lib/config';
import { ApiError } from '@/lib/api';
import { Velaris } from '@/components/ui/velaris';
import { Logo } from './layout/Logo';

/* ------------------------------------------------------------------ *
 * The whole signed-out surface: sign in, create an account, verify the
 * address, and recover a forgotten password. No demo credentials are
 * shown or pre-filled anywhere — this screen is public.
 * ------------------------------------------------------------------ */

type Mode = 'signin' | 'signup' | 'verify' | 'forgot' | 'reset';

const MESSAGES: Record<string, string> = {
  BAD_CREDENTIALS: 'Email or password is incorrect',
  EMAIL_UNVERIFIED: 'Confirm your email address first',
  ACCOUNT_SUSPENDED: 'This account is suspended',
  TOTP_REQUIRED: 'Enter your two-factor code',
  BAD_TOTP: 'That two-factor code was rejected',
  EMAIL_TAKEN: 'An account already uses that email',
  REGISTRATION_CLOSED: 'Registration is closed right now',
  RATE_LIMITED: 'Too many attempts — wait a minute and try again',
  BAD_CODE: 'That code is wrong or has expired',
  CODE_EXPIRED: 'That code has expired — send a new one',
  INVALID_TOKEN: 'That reset link is invalid or has expired',
  VALIDATION_FAILED: 'Check the details and try again',
};

function messageFor(err: unknown, fallback: string): string {
  const code = err instanceof ApiError ? err.code : 'UNKNOWN';
  return MESSAGES[code] ?? fallback;
}

/** Calls an auth endpoint that needs no session. */
async function post(path: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    try {
      const parsed = (await res.json()) as { code?: string };
      if (parsed.code) code = parsed.code;
    } catch {
      /* no body */
    }
    throw new ApiError(res.status, code);
  }
  return res.status === 204 ? null : res.json();
}

const field =
  'w-full rounded-xl border border-border bg-input/40 px-3.5 py-2.5 text-sm text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-ring/25';
const label = 'mb-1.5 block text-xs font-medium text-muted-foreground';
const submit =
  'inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60';
const quiet =
  'text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline';

export function AuthView() {
  const { brand, features, login } = useSession();
  const { isDark, accent } = useTheme();
  // The same WebGL field the hero runs, read from the live CSS variables so it
  // follows the theme, the visitor's accent and the operator's brand colour.
  // Computed in the browser because it reads computed styles, and re-read on a
  // microtask so BrandTheme has written the new variables first.
  const [ramp, setRamp] = useState<AccentRamp | null>(null);
  const brandPrimary = brand?.primaryColor ?? '';
  useEffect(() => {
    const id = requestAnimationFrame(() => setRamp(accentRamp(isDark, brandPrimary || undefined)));
    return () => cancelAnimationFrame(id);
  }, [isDark, accent, brandPrimary]);

  /**
   * The venue's brand colour, forced onto this screen's own tokens.
   *
   * The brand stylesheet is scoped `:root:not([data-accent])` so a visitor's
   * personal accent wins inside the app. On the signed-out screens that is
   * wrong: there is no accent picker here, so a stored choice would silently
   * replace the operator's branding on the front door with no way to change
   * it. Setting the variables locally keeps the in-app preference intact and
   * still shows the venue's colour where it matters most.
   */
  const brandVars = brandPrimary
    ? ({
        ['--primary']: channels(hexToHsl(brandPrimary) ?? { h: 216, s: 84, l: 52 }),
        ['--ring']: channels(hexToHsl(brandPrimary) ?? { h: 216, s: 84, l: 52 }),
        ['--primary-foreground']: readableOn(brandPrimary),
      } as React.CSSProperties)
    : undefined;
  const [mode, setMode] = useState<Mode>('signin');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [referral, setReferral] = useState('');
  const [terms, setTerms] = useState(false);
  const [totp, setTotp] = useState('');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState('');

  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // A reset link arrives as ?token=... — switch straight into that step.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (token) {
      setResetToken(token);
      setMode('reset');
    }
  }, []);

  function go(next: Mode) {
    setMode(next);
    setError('');
    setNote('');
  }

  const pwProblems = passwordProblems(password);

  async function submitSignIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email.trim(), password, totp);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      if (code === 'EMAIL_UNVERIFIED') {
        setNote('Your address still needs confirming. We have sent a fresh code.');
        await post('/auth/verify/resend', { email: email.trim() }).catch(() => undefined);
        setBusy(false);
        go('verify');
        setNote('Enter the code we just emailed you.');
        return;
      }
      setError(messageFor(err, 'Could not sign in. Try again shortly.'));
      setBusy(false);
    }
  }

  async function submitSignUp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (pwProblems.length) {
      setError(`Password needs: ${pwProblems.join(', ').toLowerCase()}`);
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match');
      return;
    }
    if (!terms) {
      setError('Accept the terms to continue');
      return;
    }
    setBusy(true);
    try {
      await post('/auth/register', {
        email: email.trim(),
        password,
        acceptTerms: true,
        ...(referral.trim() ? { referralCode: referral.trim().toUpperCase() } : {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      // When the operator has waived verification the account works straight
      // away, so parking the new trader on a code screen they do not need
      // would be a dead end. The code is still sent either way.
      if (features?.emailVerificationRequired === false) {
        await login(email.trim(), password);
      } else {
        go('verify');
        setNote(`We emailed a six-digit code to ${email.trim()}.`);
      }
    } catch (err) {
      setError(messageFor(err, 'Could not create the account'));
    } finally {
      setBusy(false);
    }
  }

  async function submitVerify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post('/auth/verify', { email: email.trim(), code: code.trim() });
      setNote('Address confirmed. Signing you in…');
      if (password) {
        await login(email.trim(), password);
      } else {
        go('signin');
        setNote('Address confirmed — sign in to continue.');
      }
    } catch (err) {
      setError(messageFor(err, 'Could not confirm that code'));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    setError('');
    try {
      await post('/auth/verify/resend', { email: email.trim() });
      setNote('A new code is on its way.');
    } catch (err) {
      setError(messageFor(err, 'Could not send a new code'));
    } finally {
      setBusy(false);
    }
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post('/auth/forgot-password', { email: email.trim() });
      // Deliberately not saying whether the address exists.
      setNote('If that address has an account, a reset link is on its way.');
    } catch (err) {
      setError(messageFor(err, 'Could not start a reset'));
    } finally {
      setBusy(false);
    }
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (pwProblems.length) {
      setError(`Password needs: ${pwProblems.join(', ').toLowerCase()}`);
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await post('/auth/reset-password', { token: resetToken, password });
      window.history.replaceState({}, '', window.location.pathname);
      go('signin');
      setNote('Password changed — sign in with it now.');
    } catch (err) {
      setError(messageFor(err, 'Could not reset the password'));
    } finally {
      setBusy(false);
    }
  }

  const name = brand?.name ?? 'Exchange';
  const headings: Record<Mode, { title: string; sub: string }> = {
    signin: { title: 'Sign in', sub: 'Markets are live and prices stream as soon as you are in.' },
    signup: { title: 'Create an account', sub: `Trade spot, futures and timed contracts on ${name}.` },
    verify: { title: 'Confirm your email', sub: 'We sent a six-digit code to your address.' },
    forgot: { title: 'Reset your password', sub: 'We will email you a link to set a new one.' },
    reset: { title: 'Choose a new password', sub: 'This link works once.' },
  };

  return (
    <div
      style={brandVars}
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-12"
    >
      {/* The shader is fixed to the viewport rather than sized to this section,
          so it covers the whole screen on a short sign-in form and on the tall
          sign-up form alike, and does not jump as the form grows between modes.
          `height="100%"` makes the canvas fill that fixed box. */}
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        {ramp && (
          <Velaris
            key={`${isDark ? 'dark' : 'light'}-${accent}-${brandPrimary}`}
            bg={ramp.bg}
            colors={ramp.colors}
            speed={1.1}
            grain={0.16}
            height="100%"
          />
        )}
        {/* A wash between the field and the card. The light theme needs much
            more lift: the shader's vignette suits a black canvas but leaves a
            light background as a murky band. */}
        <div className="absolute inset-0 bg-gradient-to-br from-background/92 via-background/78 to-background/55 dark:from-background/75 dark:via-background/45 dark:to-background/25" />
        <div className="dot-grid absolute inset-0 text-foreground opacity-[0.07]" />
      </div>

      <div className="relative z-10 w-full max-w-sm rounded-3xl border border-border bg-card/90 p-6 shadow-lg backdrop-blur-xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-border bg-background">
            <Logo size={26} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-base font-bold tracking-tight text-foreground">{name}</div>
            <div className="truncate text-xs text-muted-foreground">
              {brand?.tagline ?? 'Digital asset trading'}
            </div>
          </div>
        </div>

        <h1 className="mb-1 text-2xl font-bold tracking-tight text-foreground">
          {headings[mode].title}
        </h1>
        <p className="mb-6 text-sm text-muted-foreground">{headings[mode].sub}</p>

        {mode === 'signin' && (
          <form className="space-y-4" onSubmit={submitSignIn}>
            <div>
              <label className={label} htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={field}
              />
            </div>
            <div>
              <label className={label} htmlFor="password">
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className={field}
              />
            </div>
            <div>
              <label className={label} htmlFor="totp">
                Two-factor code <span className="text-muted-foreground/70">(if enabled)</span>
              </label>
              <input
                id="totp"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className={`${field} font-mono tabular-nums tracking-[0.3em]`}
              />
            </div>

            <Feedback error={error} note={note} />

            <button type="submit" disabled={busy} className={submit}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  Sign in <ArrowRight size={15} />
                </>
              )}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button type="button" onClick={() => go('forgot')} className={quiet}>
                Forgot password
              </button>
              <button type="button" onClick={() => go('signup')} className={quiet}>
                Create an account
              </button>
            </div>
          </form>
        )}

        {mode === 'signup' && (
          <form className="space-y-4" onSubmit={submitSignUp}>
            <div>
              <label className={label} htmlFor="su-email">
                Email
              </label>
              <input
                id="su-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={field}
              />
            </div>
            <div>
              <label className={label} htmlFor="su-password">
                Password
              </label>
              <input
                id="su-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className={field}
              />
              {password.length > 0 && (
                <ul className="mt-2 space-y-0.5">
                  {[
                    { ok: password.length >= 10, label: 'At least 10 characters' },
                    { ok: /[a-z]/.test(password), label: 'A lowercase letter' },
                    { ok: /[A-Z]/.test(password), label: 'An uppercase letter' },
                    { ok: /[0-9]/.test(password), label: 'A digit' },
                  ].map((r) => (
                    <li
                      key={r.label}
                      className={`flex items-center gap-1.5 text-[11px] ${
                        r.ok ? 'text-success' : 'text-muted-foreground'
                      }`}
                    >
                      <Check size={11} className={r.ok ? 'opacity-100' : 'opacity-30'} />
                      {r.label}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <label className={label} htmlFor="su-confirm">
                Confirm password
              </label>
              <input
                id="su-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                className={field}
              />
            </div>
            <div>
              <label className={label} htmlFor="su-ref">
                Referral code <span className="text-muted-foreground/70">(optional)</span>
              </label>
              <input
                id="su-ref"
                value={referral}
                onChange={(e) => setReferral(e.target.value.toUpperCase().slice(0, 24))}
                className={`${field} font-mono`}
              />
            </div>

            <label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
              <input
                type="checkbox"
                checked={terms}
                onChange={(e) => setTerms(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[hsl(var(--primary))]"
              />
              <span>
                I accept the terms and understand that trading digital assets carries risk,
                including the loss of the full amount staked.
              </span>
            </label>

            <Feedback error={error} note={note} />

            <button type="submit" disabled={busy} className={submit}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  Create account <ArrowRight size={15} />
                </>
              )}
            </button>

            <div className="pt-1 text-center">
              <button type="button" onClick={() => go('signin')} className={quiet}>
                Already have an account? Sign in
              </button>
            </div>
          </form>
        )}

        {mode === 'verify' && (
          <form className="space-y-4" onSubmit={submitVerify}>
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-border bg-muted/40 p-3">
              <MailCheck size={15} className="shrink-0 text-primary" />
              <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                {email || 'your address'}
              </span>
            </div>
            <div>
              <label className={label} htmlFor="vc">
                Six-digit code
              </label>
              <input
                id="vc"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                className={`${field} text-center font-mono text-lg tabular-nums tracking-[0.5em]`}
              />
            </div>

            <Feedback error={error} note={note} />

            <button type="submit" disabled={busy || code.length !== 6} className={submit}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Confirm'}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button type="button" onClick={resend} disabled={busy} className={quiet}>
                Send a new code
              </button>
              <button type="button" onClick={() => go('signin')} className={quiet}>
                Back to sign in
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot' && (
          <form className="space-y-4" onSubmit={submitForgot}>
            <div>
              <label className={label} htmlFor="fp-email">
                Email
              </label>
              <input
                id="fp-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={field}
              />
            </div>

            <Feedback error={error} note={note} />

            <button type="submit" disabled={busy} className={submit}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Email me a link'}
            </button>

            <div className="pt-1 text-center">
              <button type="button" onClick={() => go('signin')} className={quiet}>
                Back to sign in
              </button>
            </div>
          </form>
        )}

        {mode === 'reset' && (
          <form className="space-y-4" onSubmit={submitReset}>
            <div>
              <label className={label} htmlFor="rp-password">
                New password
              </label>
              <input
                id="rp-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className={field}
              />
            </div>
            <div>
              <label className={label} htmlFor="rp-confirm">
                Confirm new password
              </label>
              <input
                id="rp-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                className={field}
              />
            </div>

            <Feedback error={error} note={note} />

            <button type="submit" disabled={busy} className={submit}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Set new password'}
            </button>
          </form>
        )}

      </div>
    </div>
  );
}

function Feedback({ error, note }: { error: string; note: string }) {
  if (!error && !note) return null;
  return (
    <p
      role={error ? 'alert' : 'status'}
      className={`text-xs font-medium ${error ? 'text-danger' : 'text-success'}`}
    >
      {error || note}
    </p>
  );
}
