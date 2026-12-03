'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { Field, Num, Section, Text, Toggle, card, ghostBtn, primaryBtn } from './ui';

/* ------------------------------------------------------------------ *
 * Mail for a white-label deployment.
 *
 * Standing up mail on a new domain is otherwise a job split across
 * someone else's dashboard and a DNS editor, with no way to tell from
 * here whether it worked. This reads the provider's requirements and
 * their live status, so the whole thing is one screen: enter the key,
 * add the domain, copy three records, press check.
 * ------------------------------------------------------------------ */

interface InboundConfig {
  enabled: boolean;
  baseUrl: string;
  pollSeconds: number;
  hasKey: boolean;
  source: 'settings' | 'environment' | 'none';
}

interface DnsRecord {
  record: string;
  type: string;
  name: string;
  value: string;
  priority: number | null;
  ttl: string;
  status: string;
}

interface DomainState {
  configured: boolean;
  reason?: string;
  domain?: string;
  status?: string;
  capabilities?: Record<string, string>;
  records?: DnsRecord[];
}

const STATUS_TONE: Record<string, string> = {
  verified: 'bg-success/15 text-success',
  pending: 'bg-warning/15 text-warning',
  not_started: 'bg-muted text-muted-foreground',
  not_added: 'bg-danger/15 text-danger',
  failed: 'bg-danger/15 text-danger',
  temporary_failure: 'bg-warning/15 text-warning',
};

function Copyable({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch {
          /* selectable as a fallback */
        }
      }}
      title="Copy"
      className="inline-flex max-w-full items-start gap-1.5 text-left align-top"
    >
      <code className="min-w-0 break-all font-mono text-[10px] leading-relaxed text-foreground">
        {value}
      </code>
      {copied ? (
        <Check size={11} className="mt-0.5 shrink-0 text-success" />
      ) : (
        <Copy size={11} className="mt-0.5 shrink-0 text-muted-foreground" />
      )}
    </button>
  );
}

export function MailSetup() {
  const [cfg, setCfg] = useState<InboundConfig | null>(null);
  const [key, setKey] = useState('');
  const [domainInput, setDomainInput] = useState('');
  const [domain, setDomain] = useState<DomainState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const loadDomain = useCallback(async (name?: string) => {
    try {
      const res = await adminApi.get<DomainState>(
        `/admin/settings/mail/domain${name ? `?domain=${encodeURIComponent(name)}` : ''}`,
      );
      setDomain(res);
      if (res.domain && !name) setDomainInput(res.domain);
    } catch {
      setDomain({ configured: false, reason: 'Could not reach the mail provider' });
    }
  }, []);

  const load = useCallback(async () => {
    try {
      setCfg(await adminApi.get<InboundConfig>('/admin/settings/mail/inbound'));
    } catch {
      setCfg(null);
    }
    await loadDomain();
  }, [loadDomain]);

  useEffect(() => {
    void load();
  }, [load]);

  function fail(err: unknown, fallback: string) {
    setError(err instanceof ApiError ? (err.message || err.code) : String((err as Error)?.message ?? fallback));
  }

  async function saveInbound() {
    if (!cfg) return;
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const next = await adminApi.post<InboundConfig>('/admin/settings/mail/inbound', {
        enabled: cfg.enabled,
        baseUrl: cfg.baseUrl,
        pollSeconds: cfg.pollSeconds,
        ...(key.trim() ? { apiKey: key.trim() } : {}),
      });
      setCfg(next);
      setKey('');
      setMsg('Saved. The next poll picks this up — no redeploy needed.');
      await loadDomain(domainInput || undefined);
    } catch (err) {
      fail(err, 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function addDomain() {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      setDomain(
        await adminApi.post<DomainState>('/admin/settings/mail/domain', {
          domain: domainInput.trim().toLowerCase(),
        }),
      );
      setMsg('Domain registered. Add the records below to its DNS, then press Check DNS.');
    } catch (err) {
      fail(err, 'Could not register that domain');
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await adminApi.post<DomainState>('/admin/settings/mail/domain/verify', {
        domain: (domain?.domain ?? domainInput).trim().toLowerCase(),
      });
      setDomain(res);
      setMsg(
        res.status === 'verified'
          ? 'Verified. Mail will send and receive on this domain.'
          : 'Checked — DNS has not propagated yet. It can take up to an hour.',
      );
    } catch (err) {
      fail(err, 'Could not check DNS');
    } finally {
      setBusy(false);
    }
  }

  const records = domain?.records ?? [];

  return (
    <Section
      title="Mail domain and inbound"
      hint="Everything a new deployment needs to send and receive mail on its own domain. The provider key is stored here, encrypted, and read on every poll — changing it takes effect without a redeploy, which is what makes this work for a white-label install. The DNS table is read live from the provider, so it shows the records for your domain and whether each one has taken effect."
    >
      {!cfg ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Provider API key"
              hint="From your mail provider's dashboard. Leave blank to keep the key already stored. It is encrypted at rest and never shown again once saved."
            >
              <Text
                value={key}
                placeholder={
                  cfg.hasKey
                    ? cfg.source === 'environment'
                      ? 'set from the environment — enter one here to manage it from the console'
                      : '•••••••• stored'
                    : 'not set'
                }
                onChange={setKey}
              />
            </Field>
            <Field
              label="Provider API base URL"
              hint="Only change this if your provider is not the default, or you are pointing at a regional endpoint."
            >
              <Text value={cfg.baseUrl} onChange={(v) => setCfg({ ...cfg, baseUrl: v })} />
            </Field>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Toggle
              label="Receive mail into support"
              hint="On, mail sent to your domain is pulled in and filed against the trader it came from, or into the Inbound mail panel when it matches nobody. Off, nothing is read and the mailbox simply fills up at the provider."
              checked={cfg.enabled}
              onChange={(v) => setCfg({ ...cfg, enabled: v })}
            />
            <Field
              label="Check for new mail every (seconds)"
              hint="How often the mailbox is read. 60 is a sensible default: support mail does not need to arrive within a second, and a shorter interval only adds provider calls."
            >
              <Num
                value={cfg.pollSeconds}
                min={15}
                max={900}
                onChange={(v) => setCfg({ ...cfg, pollSeconds: Number(v) || 0 })}
              />
            </Field>
          </div>

          <button onClick={saveInbound} disabled={busy} className={`${primaryBtn} mt-3`}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save mail settings'}
          </button>

          {/* ------------------------------ domain ------------------------------ */}
          <div className="mt-6 border-t border-border pt-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Field
                  label="Sending domain"
                  hint="The domain your mail comes from — the part after the @ in the from-address. Its DNS has to carry the records below. Defaults to whatever the SMTP from-address uses."
                >
                  <Text value={domainInput} placeholder="example.com" onChange={setDomainInput} />
                </Field>
              </div>
              <div className="flex items-center gap-2">
                {domain?.status === 'not_added' && (
                  <button onClick={addDomain} disabled={busy || !domainInput.includes('.')} className={primaryBtn}>
                    Register domain
                  </button>
                )}
                <button
                  onClick={verify}
                  disabled={busy || !domainInput.includes('.')}
                  className={ghostBtn}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  Check DNS
                </button>
              </div>
            </div>

            {domain && !domain.configured && (
              <p className="mt-2 text-[11px] text-muted-foreground">{domain.reason}</p>
            )}

            {domain?.configured && (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-foreground">{domain.domain}</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      STATUS_TONE[domain.status ?? ''] ?? 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {(domain.status ?? 'unknown').replace(/_/g, ' ')}
                  </span>
                  {Object.entries(domain.capabilities ?? {}).map(([k, v]) => (
                    <span
                      key={k}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        v === 'enabled' ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {k} {v}
                    </span>
                  ))}
                </div>

                {domain.status === 'not_added' && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    This domain is not registered with the mail provider yet. Register it to get its
                    DNS records.
                  </p>
                )}

                {records.length > 0 && (
                  <div className={`${card} mt-3 overflow-x-auto`}>
                    <table className="w-full min-w-[40rem] text-left">
                      <thead>
                        <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                          <th className="px-3 py-2 font-medium">Purpose</th>
                          <th className="px-3 py-2 font-medium">Type</th>
                          <th className="px-3 py-2 font-medium">Name</th>
                          <th className="px-3 py-2 font-medium">Value</th>
                          <th className="px-3 py-2 font-medium">Prio</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {records.map((r, i) => (
                          <tr key={`${r.type}-${r.name}-${i}`} className="align-top">
                            <td className="px-3 py-2 text-[11px] font-medium text-foreground">
                              {r.record}
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground">
                              {r.type}
                            </td>
                            <td className="px-3 py-2">
                              <Copyable value={r.name} />
                            </td>
                            <td className="max-w-md px-3 py-2">
                              <Copyable value={r.value} />
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground">
                              {r.priority ?? '—'}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                  STATUS_TONE[r.status] ?? 'bg-muted text-muted-foreground'
                                }`}
                              >
                                {r.status.replace(/_/g, ' ')}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {records.length > 0 && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Add these to the DNS of {domain.domain}, exactly as shown. DKIM proves the mail
                    is yours, SPF says which servers may send it, and the MX record is what makes
                    replies arrive here. Once every row reads verified, set the from-address above to
                    an address on this domain.
                  </p>
                )}
              </>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-3 text-xs font-medium text-danger">
              {error}
            </p>
          )}
          {msg && <p className="mt-3 text-xs font-medium text-success">{msg}</p>}
        </>
      )}
    </Section>
  );
}
