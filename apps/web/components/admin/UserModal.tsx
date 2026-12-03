'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Loader2, LogOut } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { fmtAmount, fmtUsd } from '@/lib/format';
import { AuthImage } from '../ui/AuthImage';
import { Modal } from './Modal';
import { InfoTip } from './ui';

/* ------------------------------------------------------------------ *
 * One trader, every lever, in a single dialog — the shape the reference
 * admin uses. Each tab is backed by a real /admin/users/:id endpoint and
 * the payloads match the zod contracts exactly, so a rejected write is a
 * real rejection rather than a schema mismatch.
 * ------------------------------------------------------------------ */

const STATUSES = [
  'PENDING_EMAIL',
  'PENDING_KYC',
  'ACTIVE',
  'SUSPENDED',
  'FROZEN',
  'CLOSED',
] as const;
const BIASES = ['NEUTRAL', 'WIN', 'LOSS'] as const;
const MODES = ['NATURAL', 'FORCED', 'SCRIPTED'] as const;
const TEMPLATES = ['WIN_LOOKING_LOSS', 'SLOW_BLEED', 'SPIKE_AGAINST', 'DOUBLE_FAKE'] as const;
const ACCOUNT_TYPES = ['AVAILABLE', 'LOCKED', 'STAKED'] as const;

type Tab =
  | 'overview'
  | 'kyc'
  | 'control'
  | 'balance'
  | 'activity'
  | 'ledger'
  | 'notes'
  | 'message'
  | 'audit';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'kyc', label: 'KYC' },
  { id: 'control', label: 'Trade control' },
  { id: 'balance', label: 'Balance' },
  { id: 'activity', label: 'Activity' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'notes', label: 'Notes & tags' },
  { id: 'message', label: 'Message' },
  { id: 'audit', label: 'Audit' },
];

/** Exactly the reason codes kycRejectSchema accepts — anything else is a 400. */
const REJECT_REASONS = [
  'BLURRY',
  'EXPIRED_DOCUMENT',
  'NAME_MISMATCH',
  'SELFIE_MISMATCH',
  'DUPLICATE',
  'OTHER',
] as const;

interface Detail {
  user: {
    id: string;
    email: string;
    status: string;
    kycStatus: string;
    kycTier: number;
    vipLevel: number;
    twoFactorEnabled: boolean;
    referralCode: string | null;
    createdAt: string;
    lastLoginAt?: string | null;
    country?: string | null;
    control: {
      bias: string;
      mode: string;
      winProbability: number;
      template: string | null;
      scriptedQueue: string[];
      note: string | null;
    } | null;
    tags: { tag: string }[];
    notes: { id: string; body: string; createdAt: string }[];
    kyc: {
      id: string;
      status: string;
      firstName: string;
      lastName: string;
      dateOfBirth?: string | null;
      country?: string | null;
      addressLine1?: string | null;
      city?: string | null;
      postalCode?: string | null;
      documentType?: string | null;
      documentNumber?: string | null;
      reasonCode?: string | null;
      reviewerNote?: string | null;
      createdAt: string;
      documents: { id: string; kind: string }[];
    }[];
  };
  balances: { asset: string; type: string; balance: string }[];
  orders: {
    id: string;
    side: string;
    type: string;
    qty: string;
    price: string | null;
    status: string;
    createdAt: string;
  }[];
  durations: {
    id: string;
    direction: string;
    stake: string;
    status: string;
    outcome: string;
    rigged: boolean;
    createdAt: string;
    pair?: { symbol: string } | null;
  }[];
  stakes: { id: string; amount: string; status: string; createdAt: string }[];
  ledger: {
    id: string;
    kind: string;
    memo: string | null;
    side: string;
    amount: string;
    asset: string;
    accountType: string;
    at: string;
  }[];
  overrides: {
    id: string;
    entity: string;
    action: string;
    createdAt: string;
  }[];
}

interface AuditRow {
  id: string;
  action: string;
  actorEmail?: string | null;
  createdAt: string;
  ip?: string | null;
}

const input =
  'w-full rounded-xl border border-border bg-input/40 px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60';
const labelCls =
  'mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-muted-foreground';
const ghost =
  'rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50';
const primary =
  'inline-flex items-center justify-center rounded-2xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50';

function Pills({
  options,
  value,
  onChange,
  blankLabel = 'None',
}: {
  options: readonly string[];
  value: string;
  onChange: (v: string) => void;
  /** What the empty-string option reads as, since '' would render a blank pill. */
  blankLabel?: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o || '__blank'}
          type="button"
          onClick={() => onChange(o)}
          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
            value === o
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          {o ? o.replace(/_/g, ' ') : blankLabel}
        </button>
      ))}
    </div>
  );
}

function Rows({
  head,
  children,
  empty,
  isEmpty,
}: {
  head: string[];
  children: React.ReactNode;
  empty: string;
  isEmpty: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[520px] text-left">
        <thead>
          <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} className={`px-3 py-2 font-medium ${i > 0 ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
      {isEmpty && <p className="px-3 py-6 text-center text-xs text-muted-foreground">{empty}</p>}
    </div>
  );
}

const td = 'px-3 py-2 text-xs text-muted-foreground';
const tdNum = 'px-3 py-2 text-right font-mono text-xs tabular-nums';

function when(value: string | null | undefined) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

export function UserModal({
  userId,
  email,
  initialTab = 'overview',
  onClose,
  onChanged,
}: {
  userId: string;
  email: string;
  /** Which tab opens first, so the KYC queue can land straight on KYC. */
  initialTab?: Tab;
  onClose: () => void;
  /** Lets the list behind refresh once a write lands. */
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await adminApi.get<Detail>(`/admin/users/${userId}`));
    } catch (err) {
      setMsg(`Could not load: ${err instanceof ApiError ? err.code : 'unknown'}`);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (tab !== 'audit') return;
    adminApi
      .get<AuditRow[] | { items: AuditRow[] }>(`/admin/users/${userId}/audit`)
      .then((res) => setAudit(Array.isArray(res) ? res : (res.items ?? [])))
      .catch(() => setAudit([]));
  }, [tab, userId]);

  /** Runs a write, reports its outcome, and refreshes both this panel and the list. */
  const act = useCallback(
    async (fn: () => Promise<unknown>, done: string) => {
      setBusy(true);
      setMsg('');
      try {
        await fn();
        setMsg(done);
        await load();
        onChanged();
      } catch (err) {
        setMsg(`Failed: ${err instanceof ApiError ? err.code : 'unknown'}`);
      } finally {
        setBusy(false);
      }
    },
    [load, onChanged],
  );

  const u = detail?.user;

  const totals = useMemo(() => {
    const map = new Map<string, Record<string, string>>();
    for (const b of detail?.balances ?? []) {
      const row = map.get(b.asset) ?? {};
      row[b.type] = b.balance;
      map.set(b.asset, row);
    }
    return [...map.entries()];
  }, [detail?.balances]);

  return (
    <Modal
      wide
      title={email}
      subtitle={u ? `${u.status} · KYC ${u.kycStatus} · tier ${u.kycTier} · VIP ${u.vipLevel}` : 'Loading…'}
      onClose={onClose}
      header={
        <div className="scrollbar-hide -mb-1 mt-3 flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === t.id
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      }
    >
      {msg && (
        <p
          className={`mb-4 text-xs font-medium ${
            msg.startsWith('Failed') || msg.startsWith('Could not')
              ? 'text-danger'
              : 'text-success'
          }`}
        >
          {msg}
        </p>
      )}

      {!detail || !u ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          {tab === 'overview' && (
            <OverviewTab user={u} totals={totals} busy={busy} act={act} onKyc={() => setTab('kyc')} />
          )}
          {tab === 'kyc' && <KycTab user={u} busy={busy} act={act} />}
          {tab === 'control' && <ControlTab user={u} busy={busy} act={act} />}
          {tab === 'balance' && (
            <BalanceTab assets={totals.map(([a]) => a)} busy={busy} act={act} userId={userId} />
          )}
          {tab === 'activity' && <ActivityTab detail={detail} />}
          {tab === 'ledger' && (
            <Rows
              head={['Entry', 'Amount', 'Account', 'At']}
              empty="No ledger activity."
              isEmpty={detail.ledger.length === 0}
            >
              {detail.ledger.map((l) => (
                <tr key={l.id}>
                  <td className={`${td} max-w-[220px] truncate`}>{l.memo ?? l.kind}</td>
                  <td
                    className={`${tdNum} ${l.side === 'DEBIT' ? 'text-success' : 'text-danger'}`}
                  >
                    {l.side === 'DEBIT' ? '+' : '−'}
                    {fmtAmount(l.amount, 8)} {l.asset}
                  </td>
                  <td className={`${td} text-right`}>{l.accountType}</td>
                  <td className={`${tdNum} text-muted-foreground`}>{when(l.at)}</td>
                </tr>
              ))}
            </Rows>
          )}
          {tab === 'notes' && (
            <NotesTab user={u} busy={busy} act={act} userId={userId} />
          )}
          {tab === 'message' && <MessageTab busy={busy} act={act} userId={userId} />}
          {tab === 'audit' && (
            <div className="space-y-4">
              <Rows
                head={['Action', 'Actor', 'IP', 'At']}
                empty="No audit entries."
                isEmpty={audit.length === 0}
              >
                {audit.map((a) => (
                  <tr key={a.id}>
                    <td className={td}>{a.action}</td>
                    <td className={`${td} max-w-[180px] truncate text-right`}>
                      {a.actorEmail ?? '—'}
                    </td>
                    <td className={`${tdNum} text-muted-foreground`}>{a.ip ?? '—'}</td>
                    <td className={`${tdNum} text-muted-foreground`}>{when(a.createdAt)}</td>
                  </tr>
                ))}
              </Rows>

              <div>
                <p className="mb-2 text-xs font-semibold text-foreground">Trade overrides</p>
                <Rows
                  head={['Action', 'Entity', 'At']}
                  empty="No rig changes recorded."
                  isEmpty={detail.overrides.length === 0}
                >
                  {detail.overrides.map((o) => (
                    <tr key={o.id}>
                      <td className={td}>{o.action}</td>
                      <td className={`${td} text-right`}>{o.entity}</td>
                      <td className={`${tdNum} text-muted-foreground`}>{when(o.createdAt)}</td>
                    </tr>
                  ))}
                </Rows>
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/* ----------------------------- overview ---------------------------- */

function OverviewTab({
  user,
  totals,
  busy,
  act,
  onKyc,
}: {
  user: Detail['user'];
  totals: [string, Record<string, string>][];
  busy: boolean;
  act: (fn: () => Promise<unknown>, done: string) => Promise<void>;
  onKyc: () => void;
}) {
  const [status, setStatus] = useState(user.status);
  const [reason, setReason] = useState('');
  const [tier, setTier] = useState(user.kycTier);
  const latestKyc = user.kyc[0] ?? null;

  return (
    <div className="space-y-5">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {[
          ['Email', user.email],
          ['User id', user.id],
          ['Country', user.country ?? '—'],
          ['Referral code', user.referralCode ?? '—'],
          ['Two-factor', user.twoFactorEnabled ? 'Enabled' : 'Off'],
          ['Registered', when(user.createdAt)],
          ['Last login', when(user.lastLoginAt)],
          ['Tags', user.tags.length ? user.tags.map((t) => t.tag).join(', ') : '—'],
        ].map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-3 border-b border-border py-1.5">
            <dt className="text-[11px] text-muted-foreground">{k}</dt>
            <dd className="min-w-0 truncate font-mono text-xs text-foreground">{v}</dd>
          </div>
        ))}
      </dl>

      <div>
        <p className="mb-2 text-xs font-semibold text-foreground">Balances</p>
        <Rows
          head={['Asset', 'Available', 'Locked', 'Staked']}
          empty="No accounts yet."
          isEmpty={totals.length === 0}
        >
          {totals.map(([asset, byType]) => (
            <tr key={asset}>
              <td className="px-3 py-2 text-xs font-medium text-foreground">{asset}</td>
              <td className={`${tdNum} text-foreground`}>
                {fmtAmount(byType.AVAILABLE ?? '0', 8)}
              </td>
              <td className={`${tdNum} text-muted-foreground`}>
                {fmtAmount(byType.LOCKED ?? '0', 8)}
              </td>
              <td className={`${tdNum} text-muted-foreground`}>
                {fmtAmount(byType.STAKED ?? '0', 8)}
              </td>
            </tr>
          ))}
        </Rows>
      </div>

      <button
        onClick={onKyc}
        className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-3 text-left transition-colors hover:border-primary/40"
      >
        <span className="min-w-0">
          <span className="mb-1 block text-xs font-semibold text-foreground">
            Identity verification
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {latestKyc
              ? `${latestKyc.firstName} ${latestKyc.lastName} · ${latestKyc.status} · ${
                  latestKyc.documents.length
                } document${latestKyc.documents.length === 1 ? '' : 's'} · ${when(latestKyc.createdAt)}`
              : 'No application submitted'}
          </span>
        </span>
        <span className="shrink-0 text-[11px] font-semibold text-primary">Open KYC →</span>
      </button>

      <div className="space-y-3 rounded-xl border border-border p-3">
        <p className="text-xs font-semibold text-foreground">Account state</p>
        <Pills options={STATUSES} value={status} onChange={setStatus} />
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason (required, recorded in the audit log)"
          className={input}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={primary}
            disabled={busy || reason.trim().length < 3 || status === user.status}
            onClick={() =>
              act(
                () => adminApi.post(`/admin/users/${user.id}/state`, { status, reason }),
                `Status set to ${status}`,
              )
            }
          >
            Save status
          </button>
          <button
            className={ghost}
            disabled={busy}
            onClick={() =>
              act(() => adminApi.post(`/admin/users/${user.id}/logout`, {}), 'All sessions revoked')
            }
          >
            <LogOut size={12} className="mr-1 inline" />
            Force logout
          </button>
          <button
            className={ghost}
            disabled={busy}
            onClick={() =>
              act(() => adminApi.post(`/admin/users/${user.id}/reset-2fa`, {}), 'Two-factor reset')
            }
          >
            <KeyRound size={12} className="mr-1 inline" />
            Reset 2FA
          </button>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-border p-3">
        <p className="text-xs font-semibold text-foreground">KYC tier</p>
        <Pills
          options={['0', '1', '2', '3']}
          value={String(tier)}
          onChange={(v) => setTier(Number(v))}
        />
        <button
          className={primary}
          disabled={busy || tier === user.kycTier}
          onClick={() =>
            act(() => adminApi.post(`/admin/users/${user.id}/tier`, { tier }), `Tier set to ${tier}`)
          }
        >
          Save tier
        </button>
      </div>
    </div>
  );
}

/* -------------------------------- KYC ------------------------------- */

function KycTab({
  user,
  busy,
  act,
}: {
  user: Detail['user'];
  busy: boolean;
  act: (fn: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [reason, setReason] = useState<string>('BLURRY');
  const [note, setNote] = useState('');
  const latest = user.kyc[0] ?? null;
  const history = user.kyc.slice(1);

  // Only an application still awaiting a decision can be decided on; the API
  // rejects a second decision on one that is already approved or refused.
  const decidable =
    latest !== null && ['PENDING', 'IN_REVIEW', 'RESUBMIT_REQUIRED'].includes(latest.status);

  if (!latest) {
    // The account carries its own kycStatus column alongside the application
    // rows. When it claims a review is under way but no application exists,
    // say so plainly rather than reporting "not started" against a badge that
    // reads otherwise — the two are genuinely out of step for that account.
    const claimsReview = user.kycStatus !== 'NOT_STARTED';
    return (
      <div className="space-y-3">
        <p
          className={`rounded-xl border p-4 text-xs ${
            claimsReview
              ? 'border-warning/40 bg-warning/10 text-foreground'
              : 'border-border bg-muted/40 text-muted-foreground'
          }`}
        >
          {claimsReview ? (
            <>
              No application row exists for this trader, yet the account is marked{' '}
              <span className="font-semibold">{user.kycStatus.replace(/_/g, ' ')}</span> at tier{' '}
              <span className="font-mono tabular-nums">{user.kycTier}</span>. There is nothing to
              approve or reject here — set the tier or the account state directly on Overview.
            </>
          ) : (
            <>
              This trader has not started verification. Account tier is{' '}
              <span className="font-mono tabular-nums text-foreground">{user.kycTier}</span>.
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">Current application</p>
        <span
          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
            latest.status === 'APPROVED'
              ? 'bg-success/15 text-success'
              : latest.status === 'REJECTED'
                ? 'bg-danger/15 text-danger'
                : 'bg-primary/15 text-primary'
          }`}
        >
          {latest.status.replace(/_/g, ' ')}
        </span>
      </div>

      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {[
          ['Legal name', `${latest.firstName} ${latest.lastName}`.trim() || '—'],
          ['Date of birth', latest.dateOfBirth ? latest.dateOfBirth.slice(0, 10) : '—'],
          ['Country', latest.country ?? '—'],
          ['City', latest.city ?? '—'],
          ['Address', latest.addressLine1 ?? '—'],
          ['Postal code', latest.postalCode ?? '—'],
          ['Document', latest.documentType?.replace(/_/g, ' ') ?? '—'],
          ['Document number', latest.documentNumber ?? '—'],
          ['Submitted', when(latest.createdAt)],
          ['Account tier', String(user.kycTier)],
        ].map(([k, v]) => (
          <div
            key={k}
            className="flex items-center justify-between gap-3 border-b border-border py-1.5"
          >
            <dt className="text-[11px] text-muted-foreground">{k}</dt>
            <dd className="min-w-0 truncate font-mono text-xs text-foreground">{v}</dd>
          </div>
        ))}
      </dl>

      <div>
        <p className="mb-2 text-xs font-semibold text-foreground">
          Documents · {latest.documents.length}
        </p>
        {latest.documents.length === 0 ? (
          <p className="rounded-xl border border-border px-3 py-5 text-center text-xs text-muted-foreground">
            Nothing attached yet.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            {latest.documents.map((d) => (
              <figure
                key={d.id}
                className="overflow-hidden rounded-xl border border-border bg-muted/30"
              >
                <AuthImage
                  path={`/admin/kyc/documents/${d.id}`}
                  fetcher={adminApi.blob}
                  alt={d.kind.replace(/_/g, ' ').toLowerCase()}
                  className="h-24 w-full"
                />
                <figcaption className="px-2 py-1.5 text-[11px] font-medium text-foreground">
                  {d.kind.replace(/_/g, ' ')}
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>

      {latest.reviewerNote && (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-[11px] text-muted-foreground">
          Previous decision{latest.reasonCode ? ` · ${latest.reasonCode}` : ''} —{' '}
          {latest.reviewerNote}
        </p>
      )}

      {decidable ? (
        <div className="space-y-3 rounded-xl border border-border p-3">
          <p className="text-xs font-semibold text-foreground">Decision</p>

          <button
            className={`${primary} w-full sm:w-auto`}
            disabled={busy}
            onClick={() =>
              act(
                () => adminApi.post('/admin/kyc/approve', { applicationId: latest.id }),
                'Application approved',
              )
            }
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Approve'}
          </button>

          <div className="space-y-2 border-t border-border pt-3">
            <span className={labelCls}>Reject with a reason</span>
            <Pills options={REJECT_REASONS} value={reason} onChange={setReason} />
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note to the trader (required)"
              className={input}
            />
            <button
              className="inline-flex w-full items-center justify-center rounded-2xl bg-danger px-5 py-2.5 text-sm font-semibold text-danger-foreground transition-colors hover:bg-danger/90 disabled:opacity-50 sm:w-auto"
              disabled={busy || note.trim().length < 3}
              onClick={() =>
                act(async () => {
                  await adminApi.post('/admin/kyc/reject', {
                    applicationId: latest.id,
                    reasonCode: reason,
                    note: note.trim(),
                  });
                  setNote('');
                }, 'Application rejected')
              }
            >
              Reject
            </button>
          </div>
        </div>
      ) : (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-[11px] text-muted-foreground">
          This application is {latest.status.replace(/_/g, ' ').toLowerCase()} and cannot be decided
          again. The trader has to submit a new one.
        </p>
      )}

      {history.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold text-foreground">
            Earlier applications · {history.length}
          </p>
          <Rows
            head={['Name', 'Status', 'Reason', 'At']}
            empty="None."
            isEmpty={false}
          >
            {history.map((k) => (
              <tr key={k.id}>
                <td className={`${td} max-w-[160px] truncate`}>
                  {k.firstName} {k.lastName}
                </td>
                <td className={`${td} text-right`}>{k.status.replace(/_/g, ' ')}</td>
                <td className={`${td} text-right`}>{k.reasonCode ?? '—'}</td>
                <td className={`${tdNum} text-muted-foreground`}>{when(k.createdAt)}</td>
              </tr>
            ))}
          </Rows>
        </div>
      )}
    </div>
  );
}

/* --------------------------- trade control -------------------------- */

function ControlTab({
  user,
  busy,
  act,
}: {
  user: Detail['user'];
  busy: boolean;
  act: (fn: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const c = user.control;
  const [bias, setBias] = useState(c?.bias ?? 'NEUTRAL');
  const [mode, setMode] = useState(c?.mode ?? 'NATURAL');
  const [win, setWin] = useState(c?.winProbability ?? 50);
  const [template, setTemplate] = useState<string>(c?.template ?? '');
  const [queue, setQueue] = useState<('WIN' | 'LOSS')[]>(
    (c?.scriptedQueue as ('WIN' | 'LOSS')[]) ?? [],
  );
  const [note, setNote] = useState(c?.note ?? '');

  return (
    <div className="space-y-5">
      <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-[11px] leading-relaxed text-foreground">
        These settings decide whether this trader&rsquo;s duration contracts win or lose. Every
        change is written to the per-user override trail and the audit log.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <span className={labelCls}>
            Bias
            <InfoTip
              label="Bias"
              text="Which way this trader's contracts are pushed. NEUTRAL leaves the outcome to the market, WIN makes them settle in profit and LOSS at a loss. It only takes effect in the modes that read it."
            />
          </span>
          <Pills options={BIASES} value={bias} onChange={setBias} />
        </div>
        <div>
          <span className={labelCls}>
            Mode
            <InfoTip
              label="Mode"
              text="How the outcome is decided. NATURAL settles on the real price with no interference. PROBABILITY uses the win probability below. SCRIPTED consumes the queue below, one entry per contract. FORCED applies the bias to every contract."
            />
          </span>
          <Pills options={MODES} value={mode} onChange={setMode} />
        </div>
      </div>

      <div>
        <span className={labelCls}>
          Win probability · <span className="font-mono tabular-nums">{win}%</span>
          <InfoTip
            label="Win probability"
            text="The chance each contract settles in profit, used only when mode is PROBABILITY. 50% is an even coin; it is not the same as NATURAL, which follows the real market instead of a draw."
          />
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={win}
          onChange={(e) => setWin(Number(e.target.value))}
          className="w-full accent-[hsl(var(--primary))]"
        />
      </div>

      <div>
        <span className={labelCls}>
          Path template
          <InfoTip
            label="Path template"
            text="The shape of the price path drawn between entry and settlement when the outcome is forced. It changes only how the move looks on the chart, never the result. None lets the engine choose per contract."
          />
        </span>
        <Pills
          options={['', ...TEMPLATES]}
          value={template}
          onChange={setTemplate}
          blankLabel="None"
        />
        <p className="mt-1.5 text-[10px] text-muted-foreground">
          None clears the template and lets the engine pick.
        </p>
      </div>

      <div>
        <span className={labelCls}>
          Scripted queue · consumed in order when mode is SCRIPTED (
          <span className="font-mono tabular-nums">{queue.length}</span>/64)
          <InfoTip
            label="Scripted queue"
            text="An ordered list of outcomes, one taken per contract this trader opens, left to right. Once it is empty the engine falls back to the mode's own rule. Up to 64 entries."
          />
        </span>
        <div className="mb-2 flex flex-wrap gap-1">
          {queue.length === 0 && (
            <span className="text-[11px] text-muted-foreground">Queue is empty</span>
          )}
          {queue.map((q, i) => (
            <span
              key={`${q}-${i}`}
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                q === 'WIN' ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
              }`}
            >
              {q}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            className={ghost}
            disabled={queue.length >= 64}
            onClick={() => setQueue((q) => [...q, 'WIN'])}
          >
            + Win
          </button>
          <button
            className={ghost}
            disabled={queue.length >= 64}
            onClick={() => setQueue((q) => [...q, 'LOSS'])}
          >
            + Loss
          </button>
          <button className={ghost} disabled={!queue.length} onClick={() => setQueue((q) => q.slice(0, -1))}>
            Undo
          </button>
          <button className={ghost} disabled={!queue.length} onClick={() => setQueue([])}>
            Clear
          </button>
        </div>
      </div>

      <label className="block">
        <span className={labelCls}>Note (max 300 characters)</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 300))}
          rows={2}
          className={input}
        />
      </label>

      <button
        className={primary}
        disabled={busy}
        onClick={() =>
          act(
            () =>
              adminApi.post(`/admin/users/${user.id}/trade-control`, {
                bias,
                mode,
                winProbability: win,
                // The contract accepts null to clear these, not an empty string.
                template: template || null,
                scriptedQueue: queue,
                ...(note.trim() ? { note: note.trim() } : {}),
              }),
            'Trade control saved',
          )
        }
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save trade control'}
      </button>
    </div>
  );
}

/* ------------------------------ balance ----------------------------- */

function BalanceTab({
  assets,
  userId,
  busy,
  act,
}: {
  assets: string[];
  userId: string;
  busy: boolean;
  act: (fn: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [asset, setAsset] = useState(assets[0] ?? 'USDT');
  const [type, setType] = useState<string>('AVAILABLE');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');

  // The contract takes a signed decimal string; anything else is rejected
  // server-side, so the field is validated here rather than after a round trip.
  const valid = /^-?\d{1,24}(\.\d{1,18})?$/.test(amount.trim()) && Number(amount) !== 0;
  const credit = Number(amount) > 0;

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Writes a balanced journal against the house account. A negative amount debits the trader.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <span className={labelCls}>
            Asset
            <InfoTip
              label="Asset"
              text="Which balance to move. The list is the assets this trader already holds; type a ticker to open an account they do not have yet."
            />
          </span>
          {assets.length > 0 ? (
            <Pills options={assets} value={asset} onChange={setAsset} />
          ) : (
            <input value={asset} onChange={(e) => setAsset(e.target.value.toUpperCase())} className={input} />
          )}
        </div>
        <div>
          <span className={labelCls}>
            Account
            <InfoTip
              label="Account"
              text="Which of the trader's sub-balances to touch. AVAILABLE is spendable, LOCKED is held against open orders and withdrawals, STAKED is committed to an earn product. Moving the wrong one leaves the trader's totals right but their spendable balance wrong."
            />
          </span>
          <Pills options={ACCOUNT_TYPES} value={type} onChange={setType} />
        </div>
      </div>

      <label className="block">
        <span className={labelCls}>
          Amount
          <InfoTip
            label="Amount"
            text="A signed figure in units of the asset, up to 18 decimal places. Positive credits the trader, negative debits them. The matching entry is written against the house account, so the ledger stays balanced."
          />
        </span>
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.-]/g, ''))}
          placeholder="0"
          inputMode="decimal"
          className={`${input} font-mono tabular-nums`}
        />
      </label>

      <label className="block">
        <span className={labelCls}>
          Reason
          <InfoTip
            label="Reason"
            text="Why this adjustment was made. It is stored on the audit entry beside your email and cannot be edited afterwards, so write what a dispute would need: a ticket number or a one-line account of the cause."
          />
        </span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Required, recorded in the audit log"
          className={input}
        />
      </label>

      {amount && !valid && (
        <p className="text-xs font-medium text-danger">
          Enter a non-zero decimal, up to 18 decimal places.
        </p>
      )}

      {valid && (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs text-foreground">
          {credit ? 'Credit' : 'Debit'}{' '}
          <span className="font-mono tabular-nums">
            {fmtUsd(Math.abs(Number(amount)), 2)} {asset}
          </span>{' '}
          {credit ? 'to' : 'from'} the trader&rsquo;s {type.toLowerCase()} account.
        </p>
      )}

      <button
        className={primary}
        disabled={busy || !valid || reason.trim().length < 3}
        onClick={() =>
          act(
            () =>
              adminApi.post(`/admin/users/${userId}/balance`, {
                asset,
                type,
                amount: amount.trim(),
                reason: reason.trim(),
              }),
            'Balance adjusted',
          )
        }
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Adjust balance'}
      </button>
    </div>
  );
}

/* ----------------------------- activity ----------------------------- */

function ActivityTab({ detail }: { detail: Detail }) {
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold text-foreground">Spot orders</p>
        <Rows
          head={['Side', 'Type', 'Qty', 'Status', 'At']}
          empty="No spot orders."
          isEmpty={detail.orders.length === 0}
        >
          {detail.orders.map((o) => (
            <tr key={o.id}>
              <td
                className={`px-3 py-2 text-xs font-semibold ${
                  o.side === 'BUY' ? 'text-success' : 'text-danger'
                }`}
              >
                {o.side}
              </td>
              <td className={`${td} text-right`}>{o.type}</td>
              <td className={`${tdNum} text-foreground`}>{fmtAmount(o.qty, 8)}</td>
              <td className={`${td} text-right`}>{o.status}</td>
              <td className={`${tdNum} text-muted-foreground`}>{when(o.createdAt)}</td>
            </tr>
          ))}
        </Rows>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-foreground">Duration contracts</p>
        <Rows
          head={['Market', 'Direction', 'Stake', 'Result', 'At']}
          empty="No duration contracts."
          isEmpty={detail.durations.length === 0}
        >
          {detail.durations.map((d) => (
            <tr key={d.id}>
              <td className="px-3 py-2 text-xs text-foreground">{d.pair?.symbol ?? '—'}</td>
              <td
                className={`px-3 py-2 text-right text-xs font-semibold ${
                  d.direction === 'LONG' ? 'text-success' : 'text-danger'
                }`}
              >
                {d.direction}
              </td>
              <td className={`${tdNum} text-foreground`}>{fmtUsd(d.stake)}</td>
              <td className={`${td} text-right`}>
                {d.status}
                {d.rigged && (
                  <span className="ml-1.5 rounded border border-border px-1 py-0.5 text-[9px] uppercase">
                    rigged
                  </span>
                )}
              </td>
              <td className={`${tdNum} text-muted-foreground`}>{when(d.createdAt)}</td>
            </tr>
          ))}
        </Rows>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-foreground">Stakes</p>
        <Rows
          head={['Amount', 'Status', 'At']}
          empty="No stakes."
          isEmpty={detail.stakes.length === 0}
        >
          {detail.stakes.map((s) => (
            <tr key={s.id}>
              <td className="px-3 py-2 font-mono text-xs tabular-nums text-foreground">
                {fmtAmount(s.amount, 8)}
              </td>
              <td className={`${td} text-right`}>{s.status}</td>
              <td className={`${tdNum} text-muted-foreground`}>{when(s.createdAt)}</td>
            </tr>
          ))}
        </Rows>
      </div>
    </div>
  );
}

/* --------------------------- notes & tags --------------------------- */

function NotesTab({
  user,
  userId,
  busy,
  act,
}: {
  user: Detail['user'];
  userId: string;
  busy: boolean;
  act: (fn: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [tag, setTag] = useState('');

  // The contract takes a slug, so a tag with spaces or capitals is rejected.
  const tagValid = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(tag.trim());

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <span className={labelCls}>Add a note</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 2000))}
          rows={3}
          placeholder="Internal note, visible to staff only"
          className={input}
        />
        <button
          className={primary}
          disabled={busy || note.trim().length < 1}
          onClick={() =>
            act(async () => {
              await adminApi.post(`/admin/users/${userId}/notes`, { body: note.trim() });
              setNote('');
            }, 'Note added')
          }
        >
          Add note
        </button>
      </div>

      <div className="space-y-2">
        <span className={labelCls}>Tags</span>
        <div className="mb-1 flex flex-wrap gap-1.5">
          {user.tags.length === 0 && (
            <span className="text-[11px] text-muted-foreground">No tags</span>
          )}
          {user.tags.map((t) => (
            <span
              key={t.tag}
              className="rounded-md border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {t.tag}
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={tag}
            onChange={(e) => setTag(e.target.value.toLowerCase())}
            placeholder="lower-case-slug"
            className={input}
          />
          <button
            className={ghost}
            disabled={busy || !tagValid}
            onClick={() =>
              act(async () => {
                await adminApi.post(`/admin/users/${userId}/tags`, { tag: tag.trim() });
                setTag('');
              }, 'Tag added')
            }
          >
            Add
          </button>
        </div>
        {tag && !tagValid && (
          <p className="text-[11px] text-danger">
            Tags are lower-case words joined by hyphens, like <code>high-risk</code>.
          </p>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-foreground">
          Note history · {user.notes.length}
        </p>
        {user.notes.length === 0 ? (
          <p className="rounded-xl border border-border px-3 py-6 text-center text-xs text-muted-foreground">
            No notes yet.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border">
            {user.notes.map((n) => (
              <div key={n.id} className="px-3 py-2">
                <p className="whitespace-pre-wrap break-words text-xs text-foreground">{n.body}</p>
                <span className="mt-0.5 block font-mono text-[10px] tabular-nums text-muted-foreground">
                  {when(n.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ message ----------------------------- */

function MessageTab({
  userId,
  busy,
  act,
}: {
  userId: string;
  busy: boolean;
  act: (fn: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [channel, setChannel] = useState<'IN_APP' | 'EMAIL'>('IN_APP');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        An in-app message lands in the trader&rsquo;s notifications. Choosing email also sends it to
        their registered address.
      </p>

      <div>
        <span className={labelCls}>Channel</span>
        <Pills
          options={['IN_APP', 'EMAIL']}
          value={channel}
          onChange={(v) => setChannel(v as 'IN_APP' | 'EMAIL')}
        />
      </div>

      <label className="block">
        <span className={labelCls}>Subject (optional, max 140)</span>
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value.slice(0, 140))}
          placeholder="Message from support"
          className={input}
        />
      </label>

      <label className="block">
        <span className={labelCls}>Body (max 4000)</span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value.slice(0, 4000))}
          rows={5}
          className={input}
        />
      </label>

      <button
        className={primary}
        disabled={busy || body.trim().length < 1}
        onClick={() =>
          act(async () => {
            await adminApi.post(`/admin/users/${userId}/message`, {
              channel,
              ...(subject.trim() ? { subject: subject.trim() } : {}),
              body: body.trim(),
            });
            setBody('');
            setSubject('');
          }, channel === 'EMAIL' ? 'Message sent by email and in-app' : 'Message delivered in-app')
        }
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send message'}
      </button>
    </div>
  );
}
