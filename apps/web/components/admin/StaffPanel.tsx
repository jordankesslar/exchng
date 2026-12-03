'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, KeyRound, Loader2, Plus, ShieldOff, UserPlus } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { QrCode } from '../ui/QrCode';
import { InfoTip } from './ui';

/* ------------------------------------------------------------------ *
 * Staff accounts. Until this panel existed the only AdminUser row was
 * the one the ADMIN_EMAILS allowlist bootstraps as SUPERADMIN, so the
 * only way to let somebody answer a ticket was to give them the whole
 * venue. A SUPPORT agent reaches the support and user panels and
 * nothing that moves money.
 * ------------------------------------------------------------------ */

interface Staff {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  twoFactorEnabled: boolean;
  enrolled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface Issued {
  email: string;
  name: string;
  password?: string;
  secret?: string;
  otpauth?: string;
}

/** What each role can reach, in the words an operator would use. */
const ROLE_NOTES: Record<string, string> = {
  SUPPORT: 'Answers support threads and reads trader records. Cannot move money or decide KYC.',
  COMPLIANCE: 'Decides KYC applications and views identity documents. Cannot move money.',
  FINANCE: 'Approves withdrawals and reads the ledger. Cannot decide KYC.',
  ADMIN: 'Everything except managing other admins and superadmins.',
  READONLY: 'Reads every panel, changes nothing.',
  SUPERADMIN: 'Full control, including staff. Cannot be created here.',
};

const CREATABLE = ['SUPPORT', 'COMPLIANCE', 'FINANCE', 'ADMIN', 'READONLY'] as const;

const ERRORS: Record<string, string> = {
  STAFF_EXISTS: 'A staff account already uses that email',
  ROLE_ABOVE_YOURS: 'That role is at or above your own — a superadmin has to grant it',
  CANNOT_EDIT_SELF: 'You cannot change your own role or switch yourself off',
  CANNOT_EDIT_SUPERADMIN: 'Only a superadmin can change a superadmin',
  LAST_SUPERADMIN: 'This is the last active superadmin — promote someone else first',
  STAFF_NOT_FOUND: 'That staff account no longer exists',
  FORBIDDEN: 'Your role cannot manage staff',
};

const card = 'rounded-2xl border border-border bg-card shadow-sm';
const input =
  'w-full rounded-xl border border-border bg-input/40 px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60';

function when(value: string | null | undefined) {
  if (!value) return 'never';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">{label}</span>
      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">{value}</code>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              /* clipboard blocked; the value is selectable */
            }
          }}
          aria-label={`Copy ${label.toLowerCase()}`}
          className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
        </button>
      </div>
    </div>
  );
}

export function StaffPanel() {
  const [rows, setRows] = useState<Staff[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ email: '', name: '', role: 'SUPPORT' as string });
  // Credentials are returned once and never stored, so they live only here
  // until the operator dismisses the panel.
  const [issued, setIssued] = useState<Issued | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get<Staff[] | { items: Staff[] }>('/admin/staff');
      setRows(Array.isArray(res) ? res : (res.items ?? []));
      setError('');
    } catch (err) {
      setRows([]);
      setError(ERRORS[err instanceof ApiError ? err.code : ''] ?? 'Could not load staff');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function fail(err: unknown, fallback: string) {
    setError(ERRORS[err instanceof ApiError ? err.code : ''] ?? fallback);
  }

  async function create() {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await adminApi.post<{ staff: Staff; credentials: Issued }>('/admin/staff', {
        email: form.email.trim().toLowerCase(),
        name: form.name.trim(),
        role: form.role,
      });
      setIssued({ ...res.credentials, email: res.staff.email, name: res.staff.name });
      setForm({ email: '', name: '', role: 'SUPPORT' });
      setAdding(false);
      await load();
    } catch (err) {
      fail(err, 'Could not create that account');
    } finally {
      setBusy(false);
    }
  }

  async function patch(row: Staff, body: Record<string, unknown>, what: string) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await adminApi.patch(`/admin/staff/${row.id}`, body);
      setMsg(`${row.email}: ${what}`);
      await load();
    } catch (err) {
      fail(err, 'That change was refused');
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(row: Staff) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await adminApi.post<{ password: string }>(`/admin/staff/${row.id}/reset-password`);
      setIssued({ email: row.email, name: row.name, password: res.password });
    } catch (err) {
      fail(err, 'Could not reset the password');
    } finally {
      setBusy(false);
    }
  }

  async function reset2fa(row: Staff) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await adminApi.post<{ secret: string; otpauth: string }>(
        `/admin/staff/${row.id}/reset-2fa`,
      );
      setIssued({ email: row.email, name: row.name, secret: res.secret, otpauth: res.otpauth });
      await load();
    } catch (err) {
      fail(err, 'Could not reset the authenticator');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            Staff accounts
            <InfoTip text="Console logins for your team. A support agent can read trader records and answer threads but cannot move money or decide KYC. Each account gets a password and an authenticator, both shown once at creation — copy them into a password manager before closing the panel, because they cannot be retrieved afterwards." />
          </h2>
          <p className="text-[11px] text-muted-foreground">
            {rows.length} account{rows.length === 1 ? '' : 's'} · sign in at the staff console with
            password and authenticator code
          </p>
        </div>
        <button
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <UserPlus size={14} />
          New staff account
        </button>
      </div>

      {error && (
        <p role="alert" className={`${card} px-4 py-3 text-xs font-medium text-danger`}>
          {error}
        </p>
      )}
      {msg && <p className="text-xs font-medium text-success">{msg}</p>}

      {/* Credentials, shown once. */}
      {issued && (
        <div className={`${card} space-y-3 border-warning/40 p-4`}>
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" />
            <div>
              <p className="text-sm font-semibold text-foreground">
                Credentials for {issued.name} · {issued.email}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Shown once. Nothing here is stored in a form anyone can read back — if this panel
                closes before you copy it, use Reset below to issue new credentials.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
            {issued.otpauth && (
              <QrCode
                value={issued.otpauth}
                size={150}
                label="Staff authenticator setup QR code"
                className="shrink-0"
              />
            )}
            <div className="min-w-0 space-y-2">
              {issued.password && <CopyRow label="Password" value={issued.password} />}
              {issued.secret && <CopyRow label="Authenticator key" value={issued.secret} />}
              <p className="text-[10px] text-muted-foreground">
                Hand these over on a channel the recipient already controls. Ask them to reset the
                authenticator once they are in, so the seed is theirs alone.
              </p>
            </div>
          </div>

          <button
            onClick={() => setIssued(null)}
            className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            I have copied these
          </button>
        </div>
      )}

      {adding && (
        <div className={`${card} space-y-3 p-4`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Work email
              </span>
              <input
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="agent@yourdomain.com"
                className={input}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
                Full name
              </span>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Shown on replies to traders"
                className={input}
              />
            </label>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Role</span>
            <div className="flex flex-wrap gap-1.5">
              {CREATABLE.map((r) => (
                <button
                  key={r}
                  onClick={() => setForm({ ...form, role: r })}
                  className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold transition-colors ${
                    form.role === r
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">{ROLE_NOTES[form.role]}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={create}
              disabled={busy || !form.email.includes('@') || form.name.trim().length < 2}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              Create account
            </button>
            <button
              onClick={() => setAdding(false)}
              className="rounded-2xl px-3 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {loading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {!loading && rows.length === 0 && !error && (
        <p className={`${card} px-4 py-10 text-center text-xs text-muted-foreground`}>
          No staff accounts yet.
        </p>
      )}

      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.id} className={`${card} p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">
                  {row.name}
                  <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                    {row.email}
                  </span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Last signed in {when(row.lastLoginAt)} · added {when(row.createdAt)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">{ROLE_NOTES[row.role]}</p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                    row.role === 'SUPERADMIN'
                      ? 'bg-primary/15 text-primary'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {row.role}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                    row.active ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
                  }`}
                >
                  {row.active ? 'active' : 'disabled'}
                </span>
                {/* An account with the flag on but no secret enrolled is now
                    refused at login, so this is a blocking state, not a nag. */}
                {row.twoFactorEnabled && !row.enrolled && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-warning/15 px-2 py-0.5 text-[10px] font-semibold text-warning">
                    <ShieldOff size={10} />
                    no authenticator
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
              {CREATABLE.filter((r) => r !== row.role && row.role !== 'SUPERADMIN').map((r) => (
                <button
                  key={r}
                  onClick={() => patch(row, { role: r }, `role is now ${r}`)}
                  disabled={busy}
                  className="rounded-lg border border-border px-2.5 py-1.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
                >
                  make {r}
                </button>
              ))}
              <button
                onClick={() => patch(row, { active: !row.active }, row.active ? 'disabled' : 'enabled')}
                disabled={busy}
                className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                  row.active
                    ? 'border-border text-muted-foreground hover:border-danger/40 hover:text-danger'
                    : 'border-border text-muted-foreground hover:border-success/40 hover:text-success'
                }`}
              >
                {row.active ? 'disable' : 'enable'}
              </button>
              <button
                onClick={() => resetPassword(row)}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
              >
                <KeyRound size={11} />
                reset password
              </button>
              <button
                onClick={() => reset2fa(row)}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
              >
                <ShieldOff size={11} />
                reset authenticator
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
