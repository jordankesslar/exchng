'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, X } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { AuthImage } from '../ui/AuthImage';
import { UserModal } from './UserModal';

/* ------------------------------------------------------------------ *
 * The real verification queue: rows are KycApplication records, not
 * accounts. A trader's own kycStatus column can disagree with their
 * applications, so this panel is the authority on what still needs a
 * decision — the Users panel only filters the account flag.
 * ------------------------------------------------------------------ */

interface Application {
  id: string;
  userId: string;
  status: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: string | null;
  country?: string | null;
  city?: string | null;
  addressLine1?: string | null;
  postalCode?: string | null;
  documentType?: string | null;
  documentNumber?: string | null;
  submittedAt?: string | null;
  createdAt: string;
  user?: { email: string; country?: string | null } | null;
  documents: { id: string; kind: string; contentType: string; sizeBytes: number }[];
}

const REJECT_REASONS = [
  'BLURRY',
  'EXPIRED_DOCUMENT',
  'NAME_MISMATCH',
  'SELFIE_MISMATCH',
  'DUPLICATE',
  'OTHER',
] as const;

const card = 'rounded-2xl border border-border bg-card shadow-sm';
const input =
  'w-full rounded-xl border border-border bg-input/40 px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60';

function kb(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.round(bytes / 1024)} KB`;
}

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

export function KycPanel() {
  const [rows, setRows] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [trader, setTrader] = useState<{ id: string; email: string } | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string>('BLURRY');
  const [note, setNote] = useState('');
  // A thumbnail is enough to tell a passport from a selfie, but a decision
  // needs the document read at full size.
  const [zoom, setZoom] = useState<{ id: string; kind: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get<Application[] | { items: Application[] }>('/admin/kyc/queue');
      setRows(Array.isArray(res) ? res : (res.items ?? []));
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(app: Application, approve: boolean) {
    setBusy(true);
    setMsg('');
    try {
      if (approve) {
        await adminApi.post('/admin/kyc/approve', { applicationId: app.id });
        setMsg(`Approved ${app.user?.email ?? app.id}`);
      } else {
        await adminApi.post('/admin/kyc/reject', {
          applicationId: app.id,
          reasonCode: reason,
          note: note.trim(),
        });
        setMsg(`Rejected ${app.user?.email ?? app.id}`);
        setNote('');
      }
      setOpenId(null);
      await load();
    } catch (err) {
      setMsg(`Failed: ${err instanceof ApiError ? err.code : 'unknown'}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Verification queue</h2>
          <p className="text-[11px] text-muted-foreground">
            Submitted applications awaiting a decision · {rows.length}
          </p>
        </div>
        {msg && (
          <span
            className={`text-xs font-medium ${
              msg.startsWith('Failed') ? 'text-danger' : 'text-success'
            }`}
          >
            {msg}
          </span>
        )}
      </div>

      {loading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {!loading && rows.length === 0 && (
        <p className={`${card} px-4 py-10 text-center text-xs text-muted-foreground`}>
          Nothing is waiting for review.
        </p>
      )}

      <div className="space-y-3">
        {rows.map((app) => {
          const expanded = openId === app.id;
          return (
            <div key={app.id} className={card}>
              <button
                onClick={() => setOpenId(expanded ? null : app.id)}
                aria-expanded={expanded}
                className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {app.user?.email ?? app.userId}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {`${app.firstName} ${app.lastName}`.trim() || 'No name'} ·{' '}
                    {app.documentType?.replace(/_/g, ' ') ?? 'no document'} ·{' '}
                    {app.documents.length} file{app.documents.length === 1 ? '' : 's'} ·{' '}
                    {when(app.submittedAt ?? app.createdAt)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      app.status === 'IN_REVIEW'
                        ? 'bg-primary/15 text-primary'
                        : 'bg-warning/15 text-warning'
                    }`}
                  >
                    {app.status.replace(/_/g, ' ')}
                  </span>
                  <span className="text-[11px] font-semibold text-primary">
                    {expanded ? 'Close' : 'Review'}
                  </span>
                </span>
              </button>

              {expanded && (
                <div className="space-y-4 border-t border-border px-4 py-4">
                  <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                    {[
                      ['Legal name', `${app.firstName} ${app.lastName}`.trim() || '—'],
                      [
                        'Date of birth',
                        app.dateOfBirth ? app.dateOfBirth.slice(0, 10) : '—',
                      ],
                      ['Document', app.documentType?.replace(/_/g, ' ') ?? '—'],
                      ['Document number', app.documentNumber ?? '—'],
                      ['Stated country', app.country ?? '—'],
                      ['Account country', app.user?.country ?? '—'],
                      ['City', app.city ?? '—'],
                      ['Address', app.addressLine1 ?? '—'],
                      ['Postal code', app.postalCode ?? '—'],
                      ['Submitted', when(app.submittedAt ?? app.createdAt)],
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

                  {/* A country mismatch is the single most common reason a
                      reviewer rejects, so it is called out rather than left to
                      be spotted across two rows. */}
                  {app.country && app.user?.country && app.country !== app.user.country && (
                    <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-[11px] text-foreground">
                      The document country ({app.country}) does not match the account country (
                      {app.user.country}).
                    </p>
                  )}

                  <div>
                    <p className="mb-2 text-xs font-semibold text-foreground">
                      Documents · {app.documents.length}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {app.documents.map((d) => (
                        <figure
                          key={d.id}
                          className="overflow-hidden rounded-xl border border-border bg-muted/30"
                        >
                          {/* Clicking opens the image full size in a new tab:
                              a 96px thumbnail is enough to see which document
                              it is and nowhere near enough to read a date of
                              birth off it. */}
                          <button
                            onClick={() => setZoom({ id: d.id, kind: d.kind })}
                            className="block w-full cursor-zoom-in"
                            aria-label={`Enlarge ${d.kind.replace(/_/g, ' ').toLowerCase()}`}
                          >
                            <AuthImage
                              path={`/admin/kyc/documents/${d.id}`}
                              fetcher={adminApi.blob}
                              alt={d.kind.replace(/_/g, ' ').toLowerCase()}
                              className="h-24 w-full"
                            />
                          </button>
                          <figcaption className="flex items-center justify-between gap-2 px-2 py-1.5">
                            <span className="truncate text-[11px] font-medium text-foreground">
                              {d.kind.replace(/_/g, ' ')}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {kb(d.sizeBytes)}
                            </span>
                          </figcaption>
                        </figure>
                      ))}
                      {app.documents.length === 0 && (
                        <span className="text-[11px] text-muted-foreground">
                          Nothing attached.
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    <button
                      onClick={() => decide(app, true)}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-2xl bg-success px-5 py-2.5 text-sm font-semibold text-success-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check size={15} />}
                      Approve
                    </button>
                    <button
                      onClick={() =>
                        setTrader({ id: app.userId, email: app.user?.email ?? app.userId })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                    >
                      <ExternalLink size={13} />
                      Open full record
                    </button>
                  </div>

                  <div className="space-y-2 rounded-xl border border-border p-3">
                    <p className="text-xs font-semibold text-foreground">Reject with a reason</p>
                    <div className="flex flex-wrap gap-1.5">
                      {REJECT_REASONS.map((r) => (
                        <button
                          key={r}
                          onClick={() => setReason(r)}
                          className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold transition-colors ${
                            reason === r
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {r.replace(/_/g, ' ')}
                        </button>
                      ))}
                    </div>
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Note to the trader (required)"
                      className={input}
                    />
                    <button
                      onClick={() => decide(app, false)}
                      disabled={busy || note.trim().length < 3}
                      className="inline-flex items-center gap-1.5 rounded-2xl bg-danger px-5 py-2.5 text-sm font-semibold text-danger-foreground transition-colors hover:bg-danger/90 disabled:opacity-50"
                    >
                      <X size={15} />
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {zoom && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${zoom.kind.replace(/_/g, ' ').toLowerCase()} full size`}
          onClick={() => setZoom(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
        >
          <div className="max-h-full max-w-4xl overflow-auto" onClick={(e) => e.stopPropagation()}>
            <AuthImage
              path={`/admin/kyc/documents/${zoom.id}`}
              fetcher={adminApi.blob}
              alt={zoom.kind.replace(/_/g, ' ').toLowerCase()}
              className="h-auto max-h-[80vh] w-auto !object-contain"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-white">
                {zoom.kind.replace(/_/g, ' ')}
              </span>
              <button
                onClick={() => setZoom(null)}
                className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {trader && (
        <UserModal
          userId={trader.id}
          email={trader.email}
          initialTab="kyc"
          onClose={() => setTrader(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
