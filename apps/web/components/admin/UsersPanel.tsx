'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Search, ShieldAlert, X } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { UserModal } from './UserModal';

/* ------------------------------------------------------------------ *
 * The trader directory. Status and KYC are the two things staff scan
 * for, so both are coloured badges and both are one click to filter —
 * the review queue in particular, since that is the daily job.
 * ------------------------------------------------------------------ */

export interface AdminUser {
  id: string;
  email: string;
  status: string;
  kycStatus: string;
  kycTier: number;
  vipLevel: number;
  bias: string;
  mode: string;
  createdAt?: string;
  lastLoginAt?: string | null;
  tags: string[];
}

interface Meta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const STATUSES = [
  'PENDING_EMAIL',
  'PENDING_KYC',
  'ACTIVE',
  'SUSPENDED',
  'FROZEN',
  'CLOSED',
] as const;

const KYC_STATUSES = [
  'NOT_STARTED',
  'PENDING',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
  'RESUBMIT_REQUIRED',
] as const;

const BIASES = ['NEUTRAL', 'WIN', 'LOSS'] as const;

/** Badge palettes, so a scan down the column reads without the labels. */
function statusTone(s: string) {
  if (s === 'ACTIVE') return 'bg-success/15 text-success';
  if (s === 'SUSPENDED' || s === 'FROZEN' || s === 'CLOSED') return 'bg-danger/15 text-danger';
  return 'bg-warning/15 text-warning';
}

function kycTone(s: string) {
  if (s === 'APPROVED') return 'bg-success/15 text-success';
  if (s === 'REJECTED') return 'bg-danger/15 text-danger';
  if (s === 'PENDING' || s === 'IN_REVIEW' || s === 'RESUBMIT_REQUIRED')
    return 'bg-primary/15 text-primary';
  return 'bg-muted text-muted-foreground';
}

function biasTone(s: string) {
  if (s === 'WIN') return 'text-success';
  if (s === 'LOSS') return 'text-danger';
  return 'text-muted-foreground';
}

function Badge({ text, tone }: { text: string; tone: string }) {
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-semibold ${tone}`}>
      {text.replace(/_/g, ' ')}
    </span>
  );
}

function FilterRow({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 w-14 shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <button
        onClick={() => onChange('')}
        className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
          value === ''
            ? 'border-primary bg-primary/10 text-primary'
            : 'border-border text-muted-foreground hover:text-foreground'
        }`}
      >
        ALL
      </button>
      {options.map((o) => (
        <button
          key={o}
          onClick={() => onChange(value === o ? '' : o)}
          className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
            value === o
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          {o.replace(/_/g, ' ')}
        </button>
      ))}
    </div>
  );
}

function when(value: string | null | undefined) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
}

export function UsersPanel() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<AdminUser | null>(null);

  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [kycStatus, setKycStatus] = useState('');
  const [bias, setBias] = useState('');
  const [page, setPage] = useState(1);

  // Typing shouldn't fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const query = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    if (kycStatus) p.set('kycStatus', kycStatus);
    if (bias) p.set('bias', bias);
    return p.toString();
  }, [q, status, kycStatus, bias, page]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get<{ items: AdminUser[]; meta: Meta }>(`/admin/users?${query}`);
      setUsers(res.items ?? []);
      setMeta(res.meta ?? null);
    } catch {
      /* keep the last page on screen */
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = Boolean(q || status || kycStatus || bias);
  const reviewing = kycStatus === 'IN_REVIEW';

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-xl border border-border bg-input/40 px-3 py-2">
            <Search size={14} className="shrink-0 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by email"
              aria-label="Search users by email"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* This filters the account's own kycStatus column, which is not the
              same thing as the application queue — the two can name different
              people — so the label says exactly what it does and points at the
              KYC panel for the real queue. */}
          <button
            onClick={() => {
              setKycStatus(reviewing ? '' : 'IN_REVIEW');
              setPage(1);
            }}
            title="Filters accounts flagged IN_REVIEW. The queue of submitted applications lives in the KYC panel."
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
              reviewing
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground'
            }`}
          >
            <ShieldAlert size={14} />
            Flagged in review
          </button>

          {filtered && (
            <button
              onClick={() => {
                setSearch('');
                setStatus('');
                setKycStatus('');
                setBias('');
                setPage(1);
              }}
              className="rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <FilterRow
            label="Status"
            options={STATUSES}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          />
          <FilterRow
            label="KYC"
            options={KYC_STATUSES}
            value={kycStatus}
            onChange={(v) => {
              setKycStatus(v);
              setPage(1);
            }}
          />
          <FilterRow
            label="Bias"
            options={BIASES}
            value={bias}
            onChange={(v) => {
              setBias(v);
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[820px] text-left">
          <thead>
            <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Trader</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">KYC</th>
              <th className="px-4 py-2.5 text-right font-medium">Tier</th>
              <th className="px-4 py-2.5 text-right font-medium">VIP</th>
              <th className="px-4 py-2.5 font-medium">Rig</th>
              <th className="px-4 py-2.5 text-right font-medium">Joined</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {users.map((u) => (
              <tr
                key={u.id}
                onClick={() => setOpen(u)}
                className="cursor-pointer transition-colors hover:bg-muted/50"
              >
                <td className="px-4 py-2.5">
                  <span className="block max-w-[240px] truncate text-sm text-foreground">
                    {u.email}
                  </span>
                  {u.tags.length > 0 && (
                    <span className="mt-0.5 flex flex-wrap gap-1">
                      {u.tags.slice(0, 3).map((t) => (
                        <span
                          key={t}
                          className="rounded border border-border px-1 py-0.5 font-mono text-[9px] text-muted-foreground"
                        >
                          {t}
                        </span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <Badge text={u.status} tone={statusTone(u.status)} />
                </td>
                <td className="px-4 py-2.5">
                  <Badge text={u.kycStatus} tone={kycTone(u.kycStatus)} />
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {u.kycTier}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {u.vipLevel}
                </td>
                <td className="px-4 py-2.5">
                  <span className={`text-xs font-semibold ${biasTone(u.bias)}`}>{u.bias}</span>
                  <span className="ml-1.5 text-[10px] text-muted-foreground">{u.mode}</span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                  {when(u.createdAt)}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(u);
                    }}
                    className="rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  >
                    Manage
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {loading && (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
        {!loading && users.length === 0 && (
          <p className="px-4 py-10 text-center text-xs text-muted-foreground">
            No trader matches these filters.
          </p>
        )}
      </div>

      {/* Pagination */}
      {meta && meta.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {(meta.page - 1) * meta.pageSize + 1}–
            {Math.min(meta.page * meta.pageSize, meta.total)} of {meta.total}
          </span>
          <span className="flex items-center gap-1.5">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={meta.page <= 1}
              aria-label="Previous page"
              className="rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="px-2 font-mono text-[11px] tabular-nums text-muted-foreground">
              {meta.page} / {meta.totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
              disabled={meta.page >= meta.totalPages}
              aria-label="Next page"
              className="rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              <ChevronRight size={14} />
            </button>
          </span>
        </div>
      )}

      {open && (
        <UserModal
          userId={open.id}
          email={open.email}
          onClose={() => setOpen(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
