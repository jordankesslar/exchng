'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { Field, Pills, Section, Status, Text, inputCls, primaryBtn, ghostBtn } from './ui';

/* ------------------------------------------------------------------ *
 * Trader notifications. One trader or a whole audience; every send is
 * stored, pushed live to open tabs and written to the audit log.
 * ------------------------------------------------------------------ */

const KINDS = ['SYSTEM', 'TRADE', 'KYC', 'DEPOSIT', 'WITHDRAWAL', 'SECURITY', 'STAKING'] as const;
const AUDIENCES = ['ALL', 'ACTIVE', 'KYC_VERIFIED', 'UNVERIFIED', 'USER'] as const;

const AUDIENCE_LABEL: Record<string, string> = {
  ALL: 'Every account',
  ACTIVE: 'Active accounts only',
  KYC_VERIFIED: 'Verified accounts only',
  UNVERIFIED: 'Not yet verified',
  USER: 'One trader',
};

interface Row {
  id: string;
  email: string;
  kind: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

interface UserHit {
  id: string;
  email: string;
}

function fail(err: unknown, what: string): string {
  return `Failed to ${what}: ${err instanceof ApiError ? err.code : 'unknown'}`;
}

export function NotificationsPanel() {
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>('ALL');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('SYSTEM');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [reach, setReach] = useState<Record<string, number>>({});
  const [rows, setRows] = useState<Row[]>([]);

  // One-trader sends address an account by email; the id is resolved behind the
  // scenes because nobody should have to copy a uuid to send a message.
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<UserHit[]>([]);
  const [target, setTarget] = useState<UserHit | null>(null);

  const load = useCallback(async () => {
    const [r, n] = await Promise.allSettled([
      adminApi.get<Record<string, number>>('/admin/notifications/reach'),
      adminApi.get<Row[]>('/admin/notifications'),
    ]);
    if (r.status === 'fulfilled') setReach(r.value);
    if (n.status === 'fulfilled') setRows(Array.isArray(n.value) ? n.value : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const q = query.trim();
    if (audience !== 'USER' || q.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      void adminApi
        .get<{ items: UserHit[] }>(`/admin/users?page=1&pageSize=8&q=${encodeURIComponent(q)}`)
        .then((res) => setHits(res.items ?? []))
        .catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [query, audience]);

  const count = audience === 'USER' ? (target ? 1 : 0) : (reach[audience] ?? 0);

  async function send() {
    setBusy(true);
    setMsg('');
    try {
      const res = await adminApi.post<{ sent: number; error?: string }>(
        '/admin/notifications/send',
        {
          audience,
          kind,
          title: title.trim(),
          body: body.trim(),
          ...(audience === 'USER' && target ? { userId: target.id } : {}),
        },
      );
      if (res.error) {
        setMsg(`Failed: ${res.error}`);
      } else {
        setMsg(
          res.sent === 1
            ? 'Sent to 1 trader'
            : `Sent to ${res.sent.toLocaleString('en-US')} traders`,
        );
        setTitle('');
        setBody('');
        await load();
      }
    } catch (err) {
      setMsg(fail(err, 'send'));
    } finally {
      setBusy(false);
    }
  }

  const ready = title.trim().length >= 2 && body.trim().length >= 2 && count > 0;

  return (
    <div className="space-y-4">
      <Section
        title="Send a notification"
        hint="Notifications appear under the bell in the trader's top bar, and in any tab they already have open. They are stored, so a trader who is offline sees it on their next visit. Email is not sent — use a trader's Message tab for that."
        actions={
          <button onClick={send} disabled={busy || !ready} className={primaryBtn}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <Send size={14} />
                Send
              </>
            )}
          </button>
        }
      >
        <div className="space-y-4">
          <Field
            label="Audience"
            hint="Who receives it. Every account includes traders who never verified or were suspended; Active accounts only is the usual choice for an announcement."
          >
            <Pills
              options={AUDIENCES}
              value={audience}
              onChange={(v) => setAudience(v as (typeof AUDIENCES)[number])}
            />
          </Field>

          <p className="rounded-xl border border-border bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
            {AUDIENCE_LABEL[audience]} ·{' '}
            <span className="font-mono tabular-nums text-foreground">
              {count.toLocaleString('en-US')}
            </span>{' '}
            {count === 1 ? 'recipient' : 'recipients'}
            {audience !== 'USER' && count > 0 && (
              <>
                {' '}
                · this cannot be recalled once sent, so read the message back before pressing Send
              </>
            )}
          </p>

          {audience === 'USER' && (
            <Field
              label="Trader"
              hint="Type at least two characters of an email address and pick from the matches."
            >
              {target ? (
                <span className="flex items-center gap-2">
                  <span className="flex-1 truncate rounded-xl border border-border bg-background/40 px-3 py-2 font-mono text-xs text-foreground">
                    {target.email}
                  </span>
                  <button className={ghostBtn} onClick={() => setTarget(null)}>
                    Change
                  </button>
                </span>
              ) : (
                <>
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="trader@example.com"
                    className={inputCls}
                  />
                  {hits.length > 0 && (
                    <span className="mt-1.5 block divide-y divide-border overflow-hidden rounded-xl border border-border">
                      {hits.map((h) => (
                        <button
                          key={h.id}
                          onClick={() => {
                            setTarget(h);
                            setQuery('');
                            setHits([]);
                          }}
                          className="block w-full truncate px-3 py-2 text-left font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          {h.email}
                        </button>
                      ))}
                    </span>
                  )}
                </>
              )}
            </Field>
          )}

          <Field
            label="Kind"
            hint="Only changes the icon and colour the trader sees, so they can tell a security notice from a market one at a glance. It does not change who receives it."
          >
            <Pills
              options={KINDS}
              value={kind}
              onChange={(v) => setKind(v as (typeof KINDS)[number])}
            />
          </Field>

          <Field
            label="Title"
            hint="The bold line in the bell. Keep it under about 60 characters or it will be clipped on a phone. 2 to 120 characters."
          >
            <Text value={title} maxLength={120} onChange={setTitle} placeholder="Scheduled maintenance" />
          </Field>

          <Field
            label="Message"
            hint="The body text. Up to 2000 characters. Line breaks are kept; links are shown as plain text, not clickable."
          >
            <textarea
              value={body}
              maxLength={2_000}
              rows={4}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Deposits will pause for about 20 minutes from 02:00 UTC."
              className={`${inputCls} resize-y`}
            />
          </Field>

          <Status message={msg} />
        </div>
      </Section>

      <Section
        title="Recently sent"
        hint="The newest notifications across every account, so you can confirm a send landed and see whether it has been read."
        actions={
          <button onClick={() => void load()} className={ghostBtn}>
            Refresh
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2 font-medium">Trader</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Title</th>
                <th className="px-3 py-2 font-medium">Sent</th>
                <th className="px-3 py-2 font-medium">Read</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="max-w-[180px] truncate px-3 py-2 font-mono text-[11px] text-muted-foreground">
                    {r.email}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-muted-foreground">{r.kind}</td>
                  <td className="max-w-[260px] truncate px-3 py-2 text-xs text-foreground">
                    {r.title}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {new Date(r.createdAt).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-3 py-2 text-[11px] font-semibold">
                    {r.readAt ? (
                      <span className="text-success">read</span>
                    ) : (
                      <span className="text-muted-foreground">unread</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">
              Nothing sent yet.
            </p>
          )}
        </div>
      </Section>
    </div>
  );
}
