'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, ImagePlus, Loader2, LogOut, Shield } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { adminEligible } from '@/lib/adminApi';
import { useSession } from '@/lib/session';
import { fmtAmount } from '@/lib/format';
import { QrCode } from '../ui/QrCode';
import { AuthImage } from '../ui/AuthImage';

interface KycState {
  kycStatus: string;
  kycTier: number;
  application: {
    id: string;
    status: string;
    firstName: string;
    lastName: string;
    reasonCode?: string | null;
    reviewerNote?: string | null;
    documents: { id: string; kind: string; sizeBytes: number; contentType: string }[];
  } | null;
}
interface SessionRow {
  id: string;
  ip?: string | null;
  userAgent?: string | null;
  createdAt: string;
  current?: boolean;
}
// Matches LedgerService.statement: the amount already carries its sign (a
// client account is debited to increase a holding), and the journal timestamp
// comes back as `at`, not `createdAt`.
interface LedgerLine {
  id: string;
  symbol: string;
  amount: string;
  kind?: string;
  ref?: string | null;
  memo?: string | null;
  at: string;
}

const DOC_TYPES = ['PASSPORT', 'NATIONAL_ID', 'DRIVERS_LICENSE'] as const;

/**
 * Upload failures, worded so the applicant knows what to do differently. A
 * generic "upload failed" on a verification screen is the kind of dead end that
 * makes people give up and open a support ticket.
 */
const UPLOAD_ERRORS: Record<string, string> = {
  FILE_TOO_LARGE: 'That image is over 12 MB. Most phones can email a smaller copy.',
  FILE_EMPTY: 'That file was empty. Pick the image again.',
  FILE_MISSING: 'No file was received. Pick the image again.',
  HEIC_NOT_SUPPORTED:
    'iPhone HEIC photos are not supported. In Settings → Camera → Formats choose “Most Compatible”, or send a screenshot of the photo instead.',
  UNSUPPORTED_FILE_TYPE: 'Only JPEG, PNG and WebP images are accepted — not PDFs.',
  APPLICATION_LOCKED: 'This application is already with a reviewer and cannot be changed.',
  APPLICATION_NOT_FOUND: 'That application is no longer open.',
};

function codeOf(err: unknown) {
  return err instanceof ApiError ? err.code : 'UNKNOWN';
}

/** Byte count as a person would say it, for an upload receipt. */
function fmtFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Card({
  title,
  badge,
  badgeTone,
  children,
}: {
  title: string;
  badge?: string;
  badgeTone?: 'ok' | 'bad' | 'neutral';
  children: React.ReactNode;
}) {
  const tone =
    badgeTone === 'ok'
      ? 'bg-success/15 text-success'
      : badgeTone === 'bad'
        ? 'bg-danger/15 text-danger'
        : 'bg-muted text-muted-foreground';
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {badge && (
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${tone}`}>
            {badge}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

const inputCls =
  'w-full rounded-xl border border-border bg-input/40 px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60';

/* ------------------------------- KYC ------------------------------- */

function Kyc() {
  const [state, setState] = useState<KycState | null>(null);
  // Either a plain "working" flag or the document kind currently uploading, so
  // a slow upload spins on its own tile rather than freezing the whole card.
  const [busy, setBusy] = useState<boolean | string>(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    country: 'DE',
    addressLine1: '',
    city: '',
    postalCode: '',
    documentType: 'PASSPORT' as (typeof DOC_TYPES)[number],
    documentNumber: '',
  });

  const load = useCallback(async () => {
    try {
      setState(await api.get<KycState>('/kyc'));
    } catch {
      setState(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const app = state?.application ?? null;
  const docs = app?.documents ?? [];
  const kinds = new Set(docs.map((d) => d.kind));

  async function startApplication() {
    setBusy(true);
    setError('');
    try {
      await api.post('/kyc', form);
      await load();
    } catch (err) {
      setError(
        codeOf(err) === 'APPLICATION_EXISTS'
          ? 'An application is already open'
          : 'Check the details and try again',
      );
    } finally {
      setBusy(false);
    }
  }

  /**
   * Upload the image itself as multipart. The server reads the real type from
   * the file's magic bytes, so nothing here needs to declare one; uploading the
   * same kind twice replaces it, which is what retaking a blurred photo means.
   */
  async function attach(kind: 'DOCUMENT_FRONT' | 'DOCUMENT_BACK' | 'SELFIE', file: File) {
    if (!app) return;
    setBusy(kind);
    setError('');
    try {
      const form = new FormData();
      form.append('kind', kind);
      form.append('file', file, file.name);
      await api.upload(`/kyc/${app.id}/documents`, form);
      await load();
    } catch (err) {
      setError(UPLOAD_ERRORS[codeOf(err)] ?? 'That file could not be uploaded');
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!app) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/kyc/submit', { applicationId: app.id });
      await load();
    } catch (err) {
      setError(
        codeOf(err) === 'DOCUMENTS_MISSING'
          ? 'A document front and a selfie are required'
          : 'Could not submit',
      );
    } finally {
      setBusy(false);
    }
  }

  const status = state?.kycStatus ?? 'NOT_STARTED';

  return (
    <Card
      title="Identity verification"
      badge={status.replace(/_/g, ' ')}
      badgeTone={status === 'APPROVED' ? 'ok' : status === 'REJECTED' ? 'bad' : 'neutral'}
    >
      <p className="mb-3 text-xs text-muted-foreground">
        Tier {state?.kycTier ?? 0} · verification raises deposit and trading caps. Review is manual.
      </p>

      {status === 'APPROVED' && (
        <p className="text-xs font-medium text-success">Verified. Nothing further is needed.</p>
      )}

      {status === 'REJECTED' && app && (
        <p className="text-xs font-medium text-danger">
          Rejected{app.reasonCode ? ` · ${app.reasonCode}` : ''}
          {app.reviewerNote ? ` — ${app.reviewerNote}` : ''}. You can submit a new application.
        </p>
      )}

      {(status === 'PENDING' || status === 'IN_REVIEW') && !app && (
        <p className="text-xs text-muted-foreground">
          In review. We email you when a reviewer decides.
        </p>
      )}

      {(status === 'NOT_STARTED' || status === 'REJECTED' || status === 'RESUBMIT_REQUIRED') &&
        !app && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['firstName', 'First name'],
                  ['lastName', 'Last name'],
                  ['dateOfBirth', 'Date of birth (YYYY-MM-DD)'],
                  ['country', 'Country (2 letters)'],
                  ['addressLine1', 'Address'],
                  ['city', 'City'],
                  ['postalCode', 'Postal code'],
                  ['documentNumber', 'Document number'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="block">
                  <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                    {label}
                  </span>
                  <input
                    value={form[key]}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        [key]:
                          key === 'country'
                            ? e.target.value.toUpperCase().slice(0, 2)
                            : e.target.value,
                      }))
                    }
                    className={inputCls}
                  />
                </label>
              ))}
            </div>

            <div className="mt-3">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Document type
              </span>
              <div className="flex flex-wrap gap-1.5">
                {DOC_TYPES.map((d) => (
                  <button
                    key={d}
                    onClick={() => setForm((f) => ({ ...f, documentType: d }))}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      form.documentType === d
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {d.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <p role="alert" className="mt-3 text-xs font-medium text-danger">
                {error}
              </p>
            )}

            <button
              onClick={startApplication}
              disabled={!!busy}
              className="mt-3 inline-flex items-center justify-center rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Start verification'}
            </button>
          </>
        )}

      {app && (status === 'PENDING' || status === 'RESUBMIT_REQUIRED') && (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                ['DOCUMENT_FRONT', 'Document front', true, 'All four corners visible'],
                ['DOCUMENT_BACK', 'Document back', false, 'Needed for ID cards'],
                ['SELFIE', 'Selfie', true, 'Your face, holding the document'],
              ] as const
            ).map(([kind, label, required, hint]) => {
              const doc = docs.find((d) => d.kind === kind);
              const uploading = busy === kind;
              return (
                <label
                  key={kind}
                  className={`group relative flex cursor-pointer flex-col items-center gap-1.5 overflow-hidden rounded-xl border border-dashed p-3 text-center transition-colors ${
                    doc ? 'border-success/50 bg-success/5' : 'border-border hover:border-primary/40'
                  }`}
                >
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={!!busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void attach(kind, file);
                      // Cleared so picking the same file again still fires a
                      // change event, which is how a retry after a failure works.
                      e.target.value = '';
                    }}
                  />

                  {/* The applicant sees what the reviewer will see. A photo that
                      is too dark or cropped is obvious here and nowhere else. */}
                  {doc ? (
                    <AuthImage
                      path={`/kyc/documents/${doc.id}`}
                      fetcher={api.blob}
                      alt={`${label} you uploaded`}
                      className="h-20 w-full rounded-lg"
                    />
                  ) : (
                    <div className="flex h-20 w-full items-center justify-center rounded-lg bg-muted/40">
                      {uploading ? (
                        <Loader2 size={16} className="animate-spin text-muted-foreground" />
                      ) : (
                        <ImagePlus size={18} className="text-muted-foreground" />
                      )}
                    </div>
                  )}

                  <span className="text-xs font-semibold text-foreground">{label}</span>
                  <span className="text-[10px] leading-tight text-muted-foreground">
                    {uploading
                      ? 'Uploading…'
                      : doc
                        ? `${fmtFileSize(doc.sizeBytes)} · tap to replace`
                        : required
                          ? hint
                          : `${hint} · optional`}
                  </span>
                </label>
              );
            })}
          </div>

          <p className="mt-2 text-[11px] text-muted-foreground">
            JPEG, PNG or WebP, up to 12 MB each. Your documents are visible only to you and to the
            reviewer handling your application.
          </p>

          {error && (
            <p role="alert" className="mt-3 text-xs font-medium text-danger">
              {error}
            </p>
          )}

          <button
            onClick={finish}
            disabled={!!busy || !kinds.has('DOCUMENT_FRONT') || !kinds.has('SELFIE')}
            className="mt-3 inline-flex items-center justify-center rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit for review'}
          </button>
        </>
      )}
    </Card>
  );
}

/* ----------------------------- security ---------------------------- */

function Security() {
  const { me, refreshMe } = useSession();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [secret, setSecret] = useState<{ secret?: string; otpauth?: string } | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  // Manual entry is a fallback, not the default: most people scan. It stays
  // reachable because a desktop authenticator has no camera.
  const [showSecret, setShowSecret] = useState(false);
  const [copied, setCopied] = useState(false);
  const [off, setOff] = useState<{ password: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<SessionRow[] | { items: SessionRow[] }>('/auth/sessions');
      setSessions(Array.isArray(res) ? res : (res.items ?? []));
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function start2fa() {
    setError('');
    setMsg('');
    setShowSecret(false);
    setBusy(true);
    try {
      setSecret(await api.post<{ secret?: string; otpauth?: string }>('/auth/2fa/start'));
    } catch {
      setError('Could not start enrolment');
    } finally {
      setBusy(false);
    }
  }

  async function enable2fa() {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await api.post('/auth/2fa/enable', { code });
      setMsg('Two-factor is on. You will be asked for a code at every sign-in.');
      setSecret(null);
      setCode('');
      await refreshMe();
    } catch {
      setError('That code was rejected. Codes last 30 seconds — try the current one.');
    } finally {
      setBusy(false);
    }
  }

  async function disable2fa() {
    if (!off) return;
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await api.post('/auth/2fa/disable', { password: off.password, code: off.code });
      setMsg('Two-factor is off.');
      setOff(null);
      await refreshMe();
    } catch (err) {
      setError(
        codeOf(err) === 'BAD_TOTP'
          ? 'That code was rejected'
          : 'Password or code was not accepted',
      );
    } finally {
      setBusy(false);
    }
  }

  async function copySecret() {
    if (!secret?.secret) return;
    try {
      await navigator.clipboard.writeText(secret.secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy — select the secret and copy it manually');
    }
  }

  return (
    <Card
      title="Security"
      badge={me?.twoFactorEnabled ? '2FA on' : '2FA off'}
      badgeTone={me?.twoFactorEnabled ? 'ok' : 'neutral'}
    >
      {!me?.twoFactorEnabled && !secret && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            An authenticator app generates a six-digit code that changes every 30 seconds. With
            two-factor on, a stolen password is not enough to reach your account.
          </p>
          <button
            onClick={start2fa}
            disabled={busy}
            className="rounded-xl border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
          >
            {busy ? 'Starting…' : 'Set up two-factor'}
          </button>
        </div>
      )}

      {secret && (
        <div className="space-y-4">
          <ol className="space-y-1 text-xs text-muted-foreground">
            <li>1. Open your authenticator app — Google Authenticator, Authy, 1Password or similar.</li>
            <li>2. Scan this code.</li>
            <li>3. Enter the six digits it shows.</li>
          </ol>

          <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:flex-row sm:items-start">
            {/* The otpauth:// URI carries the issuer, the account and the
                secret, so one scan completes enrolment with nothing typed. */}
            <QrCode
              value={secret.otpauth ?? ''}
              size={160}
              label="Two-factor setup QR code"
              className="shrink-0"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-[11px] text-muted-foreground">
                Keep this screen private — anyone who scans this code can generate your codes.
              </p>
              {!showSecret ? (
                <button
                  onClick={() => setShowSecret(true)}
                  className="text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                >
                  Can&apos;t scan? Enter the key by hand
                </button>
              ) : (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    Setup key
                  </span>
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-2">
                    <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">
                      {secret.secret ?? '—'}
                    </code>
                    <button
                      onClick={copySecret}
                      aria-label="Copy setup key"
                      className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                    </button>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Account type: time-based (TOTP), 6 digits, 30-second interval.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Code from your app
              </span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                inputMode="numeric"
                autoComplete="one-time-code"
                className={`${inputCls} font-mono tabular-nums tracking-[0.3em]`}
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                onClick={enable2fa}
                disabled={code.length !== 6 || busy}
                className="inline-flex items-center justify-center rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : 'Enable'}
              </button>
              <button
                onClick={() => {
                  setSecret(null);
                  setCode('');
                  setError('');
                }}
                className="rounded-2xl px-3 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {me?.twoFactorEnabled && !off && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Your authenticator is required at every sign-in.
          </p>
          <button
            onClick={() => setOff({ password: '', code: '' })}
            className="rounded-xl border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-danger/40 hover:text-danger"
          >
            Turn off two-factor
          </button>
        </div>
      )}

      {off && (
        <div className="space-y-2">
          <p className="text-xs text-danger">
            Turning this off leaves your password as the only thing protecting your funds. Confirm
            with your password and a current code.
          </p>
          <input
            type="password"
            value={off.password}
            onChange={(e) => setOff((o) => (o ? { ...o, password: e.target.value } : o))}
            placeholder="Password"
            autoComplete="current-password"
            className={inputCls}
          />
          <input
            value={off.code}
            onChange={(e) =>
              setOff((o) => (o ? { ...o, code: e.target.value.replace(/\D/g, '').slice(0, 6) } : o))
            }
            placeholder="000000"
            inputMode="numeric"
            autoComplete="one-time-code"
            className={`${inputCls} font-mono tabular-nums tracking-[0.3em]`}
          />
          <div className="flex items-center gap-2">
            <button
              onClick={disable2fa}
              disabled={!off.password || off.code.length !== 6 || busy}
              className="inline-flex items-center justify-center rounded-2xl bg-danger px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : 'Turn off'}
            </button>
            <button
              onClick={() => {
                setOff(null);
                setError('');
              }}
              className="rounded-2xl px-3 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Keep it on
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-xs font-medium text-danger">
          {error}
        </p>
      )}
      {msg && <p className="mt-3 text-xs font-medium text-success">{msg}</p>}

      <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
        <span className="text-xs font-semibold text-foreground">Active sessions</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {sessions.length}
        </span>
      </div>
      {sessions.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">No other sessions.</p>
      ) : (
        <div className="divide-y divide-border">
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                {s.userAgent ?? 'Unknown device'}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {s.ip ?? '—'}
              </span>
              <button
                onClick={async () => {
                  await api.del(`/auth/sessions/${s.id}`).catch(() => undefined);
                  await load();
                }}
                className="shrink-0 rounded-lg border border-border px-2 py-1 text-[10px] font-medium text-muted-foreground transition-colors hover:border-danger/40 hover:text-danger"
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ------------------------------ ledger ----------------------------- */

function Statement() {
  const [lines, setLines] = useState<LedgerLine[]>([]);
  useEffect(() => {
    api
      .get<{ items: LedgerLine[] }>('/account/ledger?take=25')
      .then((r) => setLines(r.items ?? []))
      .catch(() => setLines([]));
  }, []);

  return (
    <Card title="Statement" badge={`${lines.length} lines`}>
      {lines.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">No ledger activity yet.</p>
      ) : (
        <div className="divide-y divide-border">
          {lines.map((l) => {
            const credit = Number(l.amount) >= 0;
            const at = new Date(l.at);
            return (
              <div key={l.id} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                  {l.memo ?? l.kind ?? 'Journal'}
                </span>
                <span
                  className={`shrink-0 font-mono text-xs tabular-nums ${
                    credit ? 'text-success' : 'text-danger'
                  }`}
                >
                  {credit ? '+' : '−'}
                  {fmtAmount(Math.abs(Number(l.amount)), 8)} {l.symbol}
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                  {Number.isNaN(at.getTime()) ? '—' : at.toLocaleDateString()}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/* ------------------------------ profile ---------------------------- */

export function ProfileView() {
  const { me, logout } = useSession();
  const [copied, setCopied] = useState(false);
  const [staffEligible, setStaffEligible] = useState(false);

  // The console link lives here, not in the navigation bar: the bar only shows
  // an Admin tab once a staff session is actually open, so this is the way in
  // after a reload has cleared it. The answer comes from the API, and /admin
  // proves access again on its own.
  useEffect(() => {
    if (!me) {
      setStaffEligible(false);
      return;
    }
    let alive = true;
    void adminEligible().then((ok) => {
      if (alive) setStaffEligible(ok);
    });
    return () => {
      alive = false;
    };
  }, [me]);

  async function copyCode() {
    if (!me?.referralCode) return;
    try {
      await navigator.clipboard.writeText(me.referralCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard denied — the code is on screen to copy by hand */
    }
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6">
      <header className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Account</h1>
        <p className="text-sm text-muted-foreground">
          Profile, verification, security and the journal behind your balances.
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Profile"
          badge={me?.status}
          badgeTone={me?.status === 'ACTIVE' ? 'ok' : 'neutral'}
        >
          <dl className="divide-y divide-border">
            {[
              ['Email', me?.email ?? '—'],
              ['KYC', `${me?.kycStatus ?? '—'} · tier ${me?.kycTier ?? 0}`],
              ['VIP level', String(me?.vipLevel ?? 0)],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 py-2">
                <dt className="text-[11px] text-muted-foreground">{k}</dt>
                <dd className="truncate font-mono text-xs text-foreground">{v}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[11px] text-muted-foreground">Referral code</dt>
              <dd className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-xs text-foreground">
                  {me?.referralCode ?? '—'}
                </span>
                {me?.referralCode && (
                  <button
                    onClick={copyCode}
                    aria-label="Copy referral code"
                    className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                  </button>
                )}
              </dd>
            </div>
          </dl>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => void logout()}
              className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-danger/40 hover:text-danger"
            >
              <LogOut size={14} />
              Sign out
            </button>
            {staffEligible && (
              <Link
                href="/admin"
                className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
              >
                <Shield size={14} />
                Staff console
              </Link>
            )}
          </div>
        </Card>

        <Kyc />
        <Security />
        <Statement />
      </div>
    </div>
  );
}
