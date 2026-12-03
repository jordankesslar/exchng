'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Mail, RefreshCw, UserCheck } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { InfoTip } from './ui';

/* ------------------------------------------------------------------ *
 * Mail received at the venue's own domain that could not be filed
 * against a trader. Anything from a known address joins that trader's
 * support thread instead, so this list is the remainder: prospects,
 * second addresses, bounces.
 * ------------------------------------------------------------------ */

interface MailRow {
  id: string;
  fromAddress: string;
  fromName: string | null;
  toAddress: string;
  subject: string;
  text: string | null;
  html?: string | null;
  userId: string | null;
  handledAt: string | null;
  receivedAt: string;
  user?: { email: string } | null;
}

const card = 'rounded-2xl border border-border bg-card shadow-sm';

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

export function MailPanel() {
  const [rows, setRows] = useState<MailRow[]>([]);
  const [unhandled, setUnhandled] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<'open' | 'all'>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MailRow | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get<{ items: MailRow[]; unhandled: number }>(
        `/admin/mail?scope=${scope}`,
      );
      setRows(res.items ?? []);
      setUnhandled(res.unhandled ?? 0);
      setError('');
    } catch (err) {
      setRows([]);
      setError(err instanceof ApiError && err.code === 'FORBIDDEN' ? 'Your role cannot read mail' : 'Could not load mail');
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);

  async function open(row: MailRow) {
    if (openId === row.id) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(row.id);
    setDetail(null);
    try {
      setDetail(await adminApi.get<MailRow>(`/admin/mail/${row.id}`));
    } catch {
      setError('Could not open that message');
    }
  }

  async function markHandled(row: MailRow) {
    setBusy(true);
    setMsg('');
    try {
      await adminApi.post(`/admin/mail/${row.id}/handled`);
      setMsg(`Marked handled: ${row.subject}`);
      await load();
    } catch {
      setError('Could not mark that handled');
    } finally {
      setBusy(false);
    }
  }

  async function pollNow() {
    setBusy(true);
    setMsg('');
    try {
      const res = await adminApi.post<{ seen: number; ingested: number }>('/admin/mail/poll');
      setMsg(
        res.ingested > 0
          ? `Pulled ${res.ingested} new message${res.ingested === 1 ? '' : 's'}`
          : `Mailbox checked — nothing new (${res.seen} in the provider inbox)`,
      );
      await load();
    } catch {
      setError('Could not reach the mail provider');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            Inbound mail
            <InfoTip text="Mail sent to your domain. A message from an address that matches a trader is added to that trader's support thread automatically, so you answer it in the Support panel and the reply goes back out as email. What appears here is mail that matched nobody — a question from someone who has not signed up, a trader writing from a different address, or a bounce. The mailbox is read on a timer; Check now reads it immediately." />
          </h2>
          <p className="text-[11px] text-muted-foreground">
            {unhandled} needing attention
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {(['open', 'all'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setScope(s)}
              className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold transition-colors ${
                scope === s
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {s === 'open' ? 'Needs attention' : 'Everything'}
            </button>
          ))}
          <button
            onClick={pollNow}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50"
          >
            {busy ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            Check now
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className={`${card} px-4 py-3 text-xs font-medium text-danger`}>
          {error}
        </p>
      )}
      {msg && <p className="text-xs font-medium text-success">{msg}</p>}

      {loading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {!loading && rows.length === 0 && !error && (
        <p className={`${card} px-4 py-10 text-center text-xs text-muted-foreground`}>
          {scope === 'open' ? 'Nothing needs attention.' : 'No mail has arrived yet.'}
        </p>
      )}

      <div className="space-y-2">
        {rows.map((row) => {
          const expanded = openId === row.id;
          return (
            <div key={row.id} className={card}>
              <button
                onClick={() => open(row)}
                aria-expanded={expanded}
                className="flex w-full flex-wrap items-start justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {row.subject}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {row.fromName ? `${row.fromName} · ` : ''}
                    {row.fromAddress} → {row.toAddress} · {when(row.receivedAt)}
                  </span>
                  {row.text && (
                    <span className="mt-1 block max-w-2xl truncate text-[11px] text-muted-foreground">
                      {row.text.slice(0, 160)}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {row.user?.email ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">
                      <UserCheck size={10} />
                      in support thread
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      <Mail size={10} />
                      no matching trader
                    </span>
                  )}
                  {row.handledAt && (
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      handled
                    </span>
                  )}
                </span>
              </button>

              {expanded && (
                <div className="space-y-3 border-t border-border px-4 py-4">
                  {!detail ? (
                    <div className="flex justify-center py-6">
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    </div>
                  ) : (
                    <>
                      {/* Plain text only. Rendering a stranger's HTML inside
                          the console would be handing an attacker markup
                          execution next to every staff action. */}
                      <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                        {detail.text?.trim() ||
                          (detail.html
                            ? '(this message had no plain-text part; its HTML is stored but not rendered here)'
                            : '(empty message)')}
                      </pre>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`mailto:${detail.fromAddress}?subject=${encodeURIComponent(`Re: ${detail.subject}`)}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                        >
                          <Mail size={13} />
                          Reply in your mail client
                        </a>
                        {!detail.handledAt && (
                          <button
                            onClick={() => markHandled(row)}
                            disabled={busy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                          >
                            <Check size={13} />
                            Mark handled
                          </button>
                        )}
                      </div>
                      {detail.user?.email && (
                        <p className="text-[11px] text-muted-foreground">
                          This sender matches {detail.user.email} — the message is already in their
                          support thread, and replying there emails them back.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
