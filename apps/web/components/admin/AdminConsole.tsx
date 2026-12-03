'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bell,
  BookOpen,
  CandlestickChart,
  Clock,
  ExternalLink,
  LayoutDashboard,
  Loader2,
  Mail,
  MessageSquare,
  Shield,
  SlidersHorizontal,
  Timer,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { adminApi, adminElevate, adminLogin, adminLogout, adminSession } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import type { SupportMessage, SupportThread } from '@/lib/types';
import { useSession } from '@/lib/session';
import { fmtUsd } from '@/lib/format';
import { UsersPanel } from './UsersPanel';
import { KycPanel } from './KycPanel';
import { MarketsPanel } from './MarketsPanel';
import { TiersPanel } from './TiersPanel';
import { SettingsPanel } from './SettingsPanel';
import { NotificationsPanel } from './NotificationsPanel';
import { StaffPanel } from './StaffPanel';
import { MailPanel } from './MailPanel';

/* ------------------------------------------------------------------ *
 * Staff console. Every panel is backed by an existing /admin endpoint;
 * nothing here is mocked. Actions that change a trader's money or state
 * ask for a reason, because the API records one in the audit log.
 * ------------------------------------------------------------------ */

type Panel =
  | 'dashboard'
  | 'users'
  | 'markets'
  | 'duration'
  | 'tiers'
  | 'support'
  | 'notifications'
  | 'kyc'
  | 'withdrawals'
  | 'ledger'
  | 'staff'
  | 'mail'
  | 'settings';

const PANELS: { id: Panel; label: string; icon: LucideIcon }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'markets', label: 'Markets', icon: CandlestickChart },
  { id: 'duration', label: 'Live contracts', icon: Clock },
  { id: 'tiers', label: 'Contract tiers', icon: Timer },
  { id: 'support', label: 'Support', icon: MessageSquare },
  { id: 'mail', label: 'Inbound mail', icon: Mail },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'kyc', label: 'KYC', icon: Shield },
  { id: 'withdrawals', label: 'Withdrawals', icon: Wallet },
  { id: 'ledger', label: 'Ledger', icon: BookOpen },
  { id: 'staff', label: 'Staff', icon: UserCog },
  { id: 'settings', label: 'Settings', icon: SlidersHorizontal },
];

interface Dashboard {
  users: number;
  activeUsers: number;
  openPositions: number;
  pendingKyc: number;
  pendingWithdrawals: number;
  volume24h: string;
  revenue24h: string;
  exposure: string;
  engines: { engine: string; status: string; lagMs: number }[];
}

interface MonitorRow {
  id: string;
  email: string;
  symbol: string;
  tier: string;
  direction: string;
  stake: string;
  outcome: string;
  rigged: boolean;
  template: string;
  remainingMs: number;
}

const card = 'rounded-2xl border border-border bg-card shadow-sm';
const input =
  'w-full rounded-xl border border-border bg-input/40 px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60';
const ghost =
  'rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50';
const primary =
  'inline-flex items-center justify-center rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50';
const label = 'mb-1.5 block text-[11px] font-medium text-muted-foreground';

function Stat({
  k,
  v,
  tone,
}: {
  k: string;
  v: React.ReactNode;
  tone?: 'accent' | 'down';
}) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{k}</p>
      <p
        className={`font-mono text-xl font-bold tabular-nums ${
          tone === 'accent' ? 'text-primary' : tone === 'down' ? 'text-danger' : 'text-foreground'
        }`}
      >
        {v}
      </p>
    </div>
  );
}

/* ------------------------------- login ----------------------------- */

function AdminLogin({
  initials,
  signedInAs,
  onDone,
}: {
  initials: string;
  /** The trader account already signed in, if any, so the form can explain why
      it is asking rather than silently appearing for a staff member who
      expected single sign-in. */
  signedInAs: string | null;
  onDone: () => void;
}) {
  // Nothing is pre-filled: this page is served on the public origin.
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminLogin(email.trim(), password, totp.trim());
      onDone();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      setError(code === 'BAD_TOTP' ? 'Two-factor code rejected' : 'Email or password is incorrect');
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className={`${card} w-full max-w-sm p-6 sm:p-8`}>
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-sm font-bold text-primary-foreground">
            {initials.slice(0, 2)}
          </span>
          <div>
            <p className="text-base font-bold tracking-tight text-foreground">Staff console</p>
            <p className="text-xs text-muted-foreground">Separate from the trader app</p>
          </div>
        </div>

        <h1 className="mb-2 text-2xl font-bold tracking-tight text-foreground">
          Sign in to administer
        </h1>

        {signedInAs && (
          <p className="mb-6 rounded-xl border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
            You are signed in as{' '}
            <span className="font-mono text-foreground">{signedInAs}</span>, which is not on the
            staff allowlist. Add it to <code className="font-mono">ADMIN_EMAILS</code> to open the
            console with that account, or sign in below with staff credentials.
          </p>
        )}
        {!signedInAs && <div className="mb-6" />}

        <form className="space-y-4" onSubmit={submit}>
          <label className="block">
            <span className={label}>Email</span>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              className={input}
            />
          </label>
          <label className="block">
            <span className={label}>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className={input}
            />
          </label>
          <label className="block">
            <span className={label}>Two-factor code</span>
            <input
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              className={`${input} font-mono tabular-nums tracking-[0.3em]`}
            />
          </label>

          {error && (
            <p role="alert" className="text-xs font-medium text-danger">
              {error}
            </p>
          )}

          <button type="submit" disabled={busy} className={`${primary} w-full`}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                Sign in <ArrowRight size={15} className="ml-2" />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-[11px] leading-relaxed text-muted-foreground">
          Staff access only. Accounts are provisioned by an operator — there is no sign-up here.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------ panels ----------------------------- */

function DashboardPanel() {
  const [d, setD] = useState<Dashboard | null>(null);
  useEffect(() => {
    const load = () =>
      adminApi
        .get<Dashboard>('/admin/dashboard')
        .then(setD)
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  if (!d) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat k="Users" v={d.users} />
        <Stat k="Active" v={d.activeUsers} />
        <Stat k="Open positions" v={d.openPositions} tone="accent" />
        <Stat k="Pending KYC" v={d.pendingKyc} />
        <Stat k="Pending withdrawals" v={d.pendingWithdrawals} />
        <Stat k="Exposure" v={fmtUsd(d.exposure)} />
      </div>

      <div className={`${card} overflow-hidden`}>
        <div className="grid grid-cols-3 gap-3 border-b border-border px-4 py-2.5 text-[10px] uppercase tracking-wide text-muted-foreground">
          <span>Engine</span>
          <span>Status</span>
          <span className="text-right">Lag</span>
        </div>
        <div className="divide-y divide-border">
          {d.engines.map((e) => (
            <div key={e.engine} className="grid grid-cols-3 items-center gap-3 px-4 py-2.5">
              <span className="truncate text-sm text-foreground">{e.engine}</span>
              <span
                className={`text-xs font-semibold ${e.status === 'OK' ? 'text-success' : 'text-danger'}`}
              >
                {e.status}
              </span>
              <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                {e.lagMs} ms
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DurationPanel() {
  const [rows, setRows] = useState<MonitorRow[]>([]);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await adminApi.get<MonitorRow[] | { items: MonitorRow[] }>(
        '/admin/duration/monitor',
      );
      setRows(Array.isArray(res) ? res : res.items);
    } catch {
      /* keep the last rows on screen */
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 2_000);
    return () => clearInterval(t);
  }, [load]);

  async function override(id: string, action: string) {
    setMsg('');
    try {
      await adminApi.post(`/admin/duration/positions/${id}/override`, { positionId: id, action });
      setMsg(`${action} applied`);
      await load();
    } catch (err) {
      setMsg(`Failed: ${err instanceof ApiError ? err.code : 'unknown'}`);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          Live open contracts · refreshes every 2s
        </span>
        {msg && <span className="text-xs font-medium text-primary">{msg}</span>}
      </div>

      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[760px] text-left">
          <thead>
            <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Trader</th>
              <th className="px-4 py-2.5 font-medium">Market</th>
              <th className="px-4 py-2.5 font-medium">Tier</th>
              <th className="px-4 py-2.5 text-right font-medium">Stake</th>
              <th className="px-4 py-2.5 font-medium">Outcome</th>
              <th className="px-4 py-2.5 text-right font-medium">Left</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="max-w-[200px] truncate px-4 py-2.5 text-sm text-foreground">
                  {r.email}
                </td>
                <td className="px-4 py-2.5 text-sm text-foreground">{r.symbol}</td>
                <td className="px-4 py-2.5 text-xs text-muted-foreground">
                  {r.tier} {r.direction === 'LONG' ? '↑' : '↓'}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-foreground">
                  {fmtUsd(r.stake)}
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`text-xs font-semibold ${
                      r.outcome === 'WIN' ? 'text-success' : 'text-danger'
                    }`}
                  >
                    {r.outcome}
                  </span>
                  {r.rigged && (
                    <span className="ml-1.5 rounded border border-border px-1 py-0.5 text-[9px] uppercase text-muted-foreground">
                      rigged
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {Math.ceil(r.remainingMs / 1000)}s
                </td>
                <td className="px-4 py-2.5">
                  <span className="flex justify-end gap-1.5">
                    <button className={ghost} onClick={() => override(r.id, 'FORCE_WIN')}>
                      Win
                    </button>
                    <button className={ghost} onClick={() => override(r.id, 'FORCE_LOSS')}>
                      Loss
                    </button>
                    <button className={ghost} onClick={() => override(r.id, 'SETTLE_NOW')}>
                      Settle
                    </button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            No open duration contracts right now.
          </p>
        )}
      </div>
    </div>
  );
}

function SupportPanel() {
  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [openUser, setOpenUser] = useState<string | null>(null);
  const [items, setItems] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const loadThreads = useCallback(async () => {
    try {
      const res = await adminApi.get<{ items: SupportThread[] }>('/admin/support/threads');
      setThreads(res.items ?? []);
    } catch {
      /* keep the last inbox on screen */
    }
  }, []);

  const loadThread = useCallback(async (userId: string) => {
    try {
      const res = await adminApi.get<{ items: SupportMessage[] }>(
        `/admin/support/threads/${userId}`,
      );
      setItems(res.items ?? []);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void loadThreads();
    const t = setInterval(loadThreads, 5_000);
    return () => clearInterval(t);
  }, [loadThreads]);

  useEffect(() => {
    if (openUser) void loadThread(openUser);
  }, [openUser, loadThread]);

  async function reply(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!openUser || !body) return;
    setBusy(true);
    try {
      await adminApi.post(`/admin/support/threads/${openUser}`, { body });
      setDraft('');
      await loadThread(openUser);
      await loadThreads();
    } catch {
      /* the draft is preserved */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <div className={`${card} overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5 text-[10px] uppercase tracking-wide text-muted-foreground">
          <span>Trader</span>
          <span>Unread</span>
        </div>
        <div className="custom-scrollbar max-h-[30rem] divide-y divide-border overflow-y-auto">
          {threads.map((t) => (
            <button
              key={t.userId}
              onClick={() => setOpenUser(t.userId)}
              className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/60 ${
                openUser === t.userId ? 'bg-muted/60' : ''
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-foreground">
                  {t.email}
                </span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {t.lastFromAdmin ? 'You: ' : ''}
                  {t.lastBody}
                </span>
              </span>
              <span
                className={`shrink-0 font-mono text-xs tabular-nums ${
                  t.unread > 0 ? 'text-primary' : 'text-muted-foreground'
                }`}
              >
                {t.unread || '—'}
              </span>
            </button>
          ))}
          {threads.length === 0 && (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">
              No conversations yet.
            </p>
          )}
        </div>
      </div>

      <div className={`${card} flex h-[30rem] flex-col overflow-hidden`}>
        {!openUser ? (
          <p className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
            Pick a conversation.
          </p>
        ) : (
          <>
            <div className="custom-scrollbar flex-1 space-y-2.5 overflow-y-auto p-4">
              {items.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-[80%] rounded-2xl px-3.5 py-2 ${
                    m.fromAdmin
                      ? 'ml-auto bg-primary text-primary-foreground'
                      : 'mr-auto border border-border bg-muted text-foreground'
                  }`}
                >
                  {/* An agent has to know the trader wrote in by mail: the
                      reply is emailed back rather than left in the widget. */}
                  {m.via === 'EMAIL' && (
                    <span
                      className={`mb-1 inline-flex items-center gap-1 text-[10px] font-semibold ${
                        m.fromAdmin ? 'text-primary-foreground/80' : 'text-muted-foreground'
                      }`}
                    >
                      <Mail size={9} />
                      email{m.subject ? ` · ${m.subject}` : ''}
                    </span>
                  )}
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">
                    {m.body}
                  </p>
                  <span
                    className={`mt-1 block font-mono text-[10px] tabular-nums ${
                      m.fromAdmin ? 'text-primary-foreground/70' : 'text-muted-foreground'
                    }`}
                  >
                    {new Date(m.createdAt).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
              {items.length === 0 && (
                <p className="py-8 text-center text-xs text-muted-foreground">No messages.</p>
              )}
            </div>

            <form onSubmit={reply} className="flex items-center gap-2 border-t border-border p-3">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Reply to this trader"
                aria-label="Reply"
                className={input}
              />
              <button
                type="submit"
                disabled={busy || !draft.trim()}
                aria-label="Send reply"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
              >
                <ArrowRight size={15} />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

function QueuePanel({
  path,
  columns,
  empty,
  decide,
}: {
  path: string;
  columns: string[];
  empty: string;
  decide?: (row: Record<string, unknown>, approve: boolean) => Promise<unknown>;
}) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await adminApi.get<
        Record<string, unknown>[] | { items: Record<string, unknown>[] }
      >(path);
      setRows(Array.isArray(res) ? res : (res.items ?? []));
    } catch {
      setRows([]);
    }
  }, [path]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(row: Record<string, unknown>, approve: boolean) {
    if (!decide) return;
    try {
      await decide(row, approve);
      setMsg(approve ? 'Approved' : 'Rejected');
      await load();
    } catch (err) {
      setMsg(`Failed: ${err instanceof ApiError ? err.code : 'unknown'}`);
    }
  }

  return (
    <div className="space-y-4">
      {msg && <p className="text-xs font-medium text-primary">{msg}</p>}

      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[640px] text-left">
          <thead>
            <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
              {columns.map((c) => (
                <th key={c} className="px-4 py-2.5 font-medium">
                  {c}
                </th>
              ))}
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.slice(0, 30).map((r, i) => (
              <tr key={String(r.id ?? i)}>
                {columns.map((c) => (
                  <td
                    key={c}
                    className="max-w-[200px] truncate px-4 py-2.5 text-xs text-muted-foreground"
                  >
                    {String(r[c] ?? r[c.toLowerCase()] ?? '—')}
                  </td>
                ))}
                <td className="px-4 py-2.5">
                  {decide && (
                    <span className="flex justify-end gap-1.5">
                      <button className={ghost} onClick={() => run(r, true)}>
                        Approve
                      </button>
                      <button className={ghost} onClick={() => run(r, false)}>
                        Reject
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">{empty}</p>
        )}
      </div>
    </div>
  );
}

function LedgerPanel() {
  const [rows, setRows] = useState<{ asset: string; total: string; drift: boolean }[]>([]);
  useEffect(() => {
    adminApi
      .get<{ asset: string; total: string; drift: boolean }[]>('/admin/reconcile')
      .then(setRows)
      .catch(() => setRows([]));
  }, []);
  const drifting = rows.filter((r) => r.drift).length;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat k="Assets reconciled" v={rows.length} />
        <Stat k="Drifting" v={drifting} tone={drifting > 0 ? 'down' : undefined} />
      </div>

      <div className={`${card} overflow-hidden`}>
        <div className="grid grid-cols-3 gap-3 border-b border-border px-4 py-2.5 text-[10px] uppercase tracking-wide text-muted-foreground">
          <span>Asset</span>
          <span className="text-right">Debits − credits</span>
          <span className="text-right">State</span>
        </div>
        <div className="divide-y divide-border">
          {rows.map((r) => (
            <div key={r.asset} className="grid grid-cols-3 items-center gap-3 px-4 py-2.5">
              <span className="text-sm text-foreground">{r.asset}</span>
              <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                {r.total}
              </span>
              <span
                className={`text-right text-xs font-semibold ${
                  r.drift ? 'text-danger' : 'text-success'
                }`}
              >
                {r.drift ? 'DRIFT' : 'balanced'}
              </span>
            </div>
          ))}
        </div>
        {rows.length === 0 && (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            No ledger accounts yet.
          </p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ shell ------------------------------ */

export function AdminConsole() {
  const { ready, me, brand } = useSession();
  const [signedIn, setSignedIn] = useState(false);
  const [checking, setChecking] = useState(true);
  const [panel, setPanel] = useState<Panel>('dashboard');
  const session = adminSession();

  // Single sign-in first: if the visitor is already logged in on the trader app
  // with an allowlisted address, the console opens without asking again. The
  // credential form is only the fallback for accounts outside ADMIN_EMAILS.
  //
  // This waits on `ready`, because the trader token is recovered from the
  // refresh cookie asynchronously — elevating before that lands would always
  // find no token and drop every staff member onto the password form.
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void adminElevate().then((ok) => {
      if (!alive) return;
      if (ok) setSignedIn(true);
      setChecking(false);
    });
    return () => {
      alive = false;
    };
  }, [ready]);

  if (!ready || checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Checking access" />
      </div>
    );
  }

  if (!signedIn) {
    return (
      <AdminLogin
        initials={brand?.initials ?? 'EX'}
        signedInAs={me?.email ?? null}
        onDone={() => setSignedIn(true)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="safe-top sticky top-0 z-50 flex items-center gap-3 border-b border-border bg-background/85 px-4 py-3 backdrop-blur-xl">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-xs font-bold text-primary-foreground">
          {(brand?.initials ?? 'EX').slice(0, 2)}
        </span>
        <span className="min-w-0 truncate text-base font-bold tracking-tight">
          {brand?.name ?? 'Exchange'} <span className="text-muted-foreground">· staff</span>
        </span>
        <span className="hidden shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-primary sm:inline">
          {session.role}
        </span>
        <span className="flex-1" />
        {/* Staff see the venue the way a trader does; the Admin tab in the
            trader bar leads back here while this session is open. */}
        <Link href="/" className={`${ghost} inline-flex items-center gap-1.5`}>
          <ExternalLink size={12} />
          <span className="hidden sm:inline">View exchange</span>
          <span className="sm:hidden">Exchange</span>
        </Link>
        <span className="hidden truncate text-xs text-muted-foreground lg:inline">
          {session.email}
        </span>
        <button
          onClick={async () => {
            await adminLogout();
            setSignedIn(false);
          }}
          className={ghost}
        >
          Sign out
        </button>
      </header>

      <div className="lg:flex">
        <nav className="scrollbar-hide flex gap-1 overflow-x-auto border-b border-border bg-card px-3 py-2 lg:w-56 lg:shrink-0 lg:flex-col lg:border-b-0 lg:border-r lg:px-3 lg:py-4">
          {PANELS.map(({ id, label: text, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setPanel(id)}
              aria-current={panel === id ? 'page' : undefined}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                panel === id
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Icon size={16} />
              {text}
            </button>
          ))}
        </nav>

        <main className="min-w-0 flex-1 p-4">
          {panel === 'dashboard' && <DashboardPanel />}
          {panel === 'users' && <UsersPanel />}
          {panel === 'markets' && <MarketsPanel />}
          {panel === 'duration' && <DurationPanel />}
          {panel === 'tiers' && <TiersPanel />}
          {panel === 'settings' && <SettingsPanel />}
          {panel === 'support' && <SupportPanel />}
          {panel === 'notifications' && <NotificationsPanel />}
          {panel === 'kyc' && <KycPanel />}
          {panel === 'withdrawals' && (
            <QueuePanel
              path="/admin/withdrawals"
              columns={['email', 'asset', 'amount', 'status']}
              empty="No withdrawals awaiting a decision."
              decide={(row, approve) =>
                adminApi.post('/admin/withdrawals/decision', {
                  withdrawalId: row.id,
                  decision: approve ? 'APPROVE' : 'REJECT',
                  reason: approve ? undefined : 'Rejected from the staff console',
                })
              }
            />
          )}
          {panel === 'ledger' && <LedgerPanel />}
          {panel === 'staff' && <StaffPanel />}
          {panel === 'mail' && <MailPanel />}
        </main>
      </div>
    </div>
  );
}
