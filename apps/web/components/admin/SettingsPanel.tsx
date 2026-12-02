'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import {
  Field,
  Num,
  Pills,
  Section,
  Spinner,
  Status,
  Text,
  Toggle,
  ghostBtn,
  inputCls,
  primaryBtn,
} from './ui';

/* ------------------------------------------------------------------ *
 * Venue settings: white-label brand, feature switches, outbound mail
 * and the price poll interval. All four are live endpoints under
 * /admin/settings and take effect without a redeploy.
 * ------------------------------------------------------------------ */

interface Brand {
  name: string;
  shortName: string;
  tagline: string;
  primaryColor: string;
  accentColor: string;
  emailFromName: string;
  supportEmail: string;
  legalEntity: string;
  footerText: string;
  priceAttribution: string;
  logoLight?: string | null;
  logoDark?: string | null;
  favicon?: string | null;
  socials?: Record<string, string>;
}

interface Features {
  spot: boolean;
  futures: boolean;
  duration: boolean;
  staking: boolean;
  kycRequired: boolean;
  registrationOpen: boolean;
  maintenanceBanner: string | null;
}

interface Smtp {
  host: string;
  port: number;
  secure: boolean;
  username?: string;
  password?: string;
  fromAddress: string;
  fromName: string;
  replyTo?: string;
  preset: 'GMAIL' | 'SES' | 'MAILGUN' | 'POSTMARK' | 'CUSTOM';
}

const PRESETS = ['CUSTOM', 'GMAIL', 'SES', 'MAILGUN', 'POSTMARK'] as const;

// Host and port for the common providers, so picking one fills the tedious
// part. Credentials still have to be entered by hand.
const PRESET_HOSTS: Record<string, { host: string; port: number; secure: boolean }> = {
  GMAIL: { host: 'smtp.gmail.com', port: 465, secure: true },
  SES: { host: 'email-smtp.us-east-1.amazonaws.com', port: 587, secure: false },
  MAILGUN: { host: 'smtp.mailgun.org', port: 587, secure: false },
  POSTMARK: { host: 'smtp.postmarkapp.com', port: 587, secure: false },
};

function fail(err: unknown, what: string): string {
  return `Failed to ${what}: ${err instanceof ApiError ? err.code : 'unknown'}`;
}

export function SettingsPanel() {
  const [brand, setBrand] = useState<Brand | null>(null);
  const [features, setFeatures] = useState<Features | null>(null);
  const [smtp, setSmtp] = useState<Smtp | null>(null);
  const [poll, setPoll] = useState('20');

  const [brandMsg, setBrandMsg] = useState('');
  const [featMsg, setFeatMsg] = useState('');
  const [smtpMsg, setSmtpMsg] = useState('');
  const [priceMsg, setPriceMsg] = useState('');
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const [b, f, s, p] = await Promise.allSettled([
      adminApi.get<Brand>('/admin/settings/brand'),
      adminApi.get<Features>('/admin/settings/features'),
      adminApi.get<Smtp>('/admin/settings/smtp'),
      adminApi.get<{ pollInterval: number }>('/admin/settings/price'),
    ]);
    if (b.status === 'fulfilled') setBrand(b.value);
    if (f.status === 'fulfilled') setFeatures(f.value);
    if (s.status === 'fulfilled' && s.value) setSmtp(s.value);
    if (p.status === 'fulfilled') setPoll(String(p.value.pollInterval ?? 20));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveBrand() {
    if (!brand) return;
    setBusy('brand');
    setBrandMsg('');
    try {
      // socials must be an object of URLs; the contract rejects null.
      await adminApi.post('/admin/settings/brand', { ...brand, socials: brand.socials ?? {} });
      setBrandMsg('Brand saved');
    } catch (err) {
      setBrandMsg(fail(err, 'save brand'));
    } finally {
      setBusy('');
    }
  }

  async function saveFeatures() {
    if (!features) return;
    setBusy('features');
    setFeatMsg('');
    try {
      await adminApi.post('/admin/settings/features', {
        ...features,
        // The contract takes null, not an empty string, for "no banner".
        maintenanceBanner: features.maintenanceBanner?.trim() ? features.maintenanceBanner : null,
      });
      setFeatMsg('Features saved');
    } catch (err) {
      setFeatMsg(fail(err, 'save features'));
    } finally {
      setBusy('');
    }
  }

  async function saveSmtp() {
    if (!smtp) return;
    setBusy('smtp');
    setSmtpMsg('');
    try {
      await adminApi.post('/admin/settings/smtp', {
        ...smtp,
        port: Number(smtp.port) || 587,
        // An unchanged password comes back masked from the API; sending it back
        // would store the mask. Omit it instead and the stored value stands.
        ...(smtp.password && !/^\*+$/.test(smtp.password) ? { password: smtp.password } : {}),
      });
      setSmtpMsg('SMTP saved — send a test to confirm delivery');
      await load();
    } catch (err) {
      setSmtpMsg(fail(err, 'save SMTP'));
    } finally {
      setBusy('');
    }
  }

  async function sendTest() {
    setBusy('test');
    setSmtpMsg('');
    try {
      const res = await adminApi.post<{ ok: boolean; error?: string }>('/admin/settings/smtp/test', {
        to: testTo.trim(),
      });
      setSmtpMsg(res.ok ? `Test message delivered to ${testTo.trim()}` : `Failed: ${res.error}`);
    } catch (err) {
      setSmtpMsg(fail(err, 'send the test'));
    } finally {
      setBusy('');
    }
  }

  async function savePrice() {
    setBusy('price');
    setPriceMsg('');
    try {
      await adminApi.post('/admin/settings/price', { seconds: Number(poll) || 20 });
      setPriceMsg('Poll interval saved');
    } catch (err) {
      setPriceMsg(fail(err, 'save the interval'));
    } finally {
      setBusy('');
    }
  }

  if (!brand || !features) return <Spinner />;

  return (
    <div className="space-y-4">
      <Section
        title="Brand"
        hint="White-label identity. The trader app reads this from /settings/public on every load."
        actions={
          <button onClick={saveBrand} disabled={busy === 'brand'} className={primaryBtn}>
            {busy === 'brand' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save brand'}
          </button>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Text value={brand.name} maxLength={40} onChange={(v) => setBrand({ ...brand, name: v })} />
          </Field>
          <Field label="Short name" hint="2–12 characters, used where space is tight">
            <Text
              value={brand.shortName}
              maxLength={12}
              onChange={(v) => setBrand({ ...brand, shortName: v })}
            />
          </Field>
          <Field label="Tagline">
            <Text
              value={brand.tagline}
              maxLength={120}
              onChange={(v) => setBrand({ ...brand, tagline: v })}
            />
          </Field>
          <Field label="Support email">
            <Text
              type="email"
              value={brand.supportEmail}
              onChange={(v) => setBrand({ ...brand, supportEmail: v })}
            />
          </Field>
          <Field label="Primary colour" hint="Six-digit hex; drives the accent everywhere">
            <span className="flex items-center gap-2">
              <input
                type="color"
                value={brand.primaryColor}
                onChange={(e) => setBrand({ ...brand, primaryColor: e.target.value })}
                className="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-border bg-transparent"
              />
              <Text
                mono
                value={brand.primaryColor}
                onChange={(v) => setBrand({ ...brand, primaryColor: v })}
              />
            </span>
          </Field>
          <Field label="Accent colour">
            <span className="flex items-center gap-2">
              <input
                type="color"
                value={brand.accentColor}
                onChange={(e) => setBrand({ ...brand, accentColor: e.target.value })}
                className="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-border bg-transparent"
              />
              <Text
                mono
                value={brand.accentColor}
                onChange={(v) => setBrand({ ...brand, accentColor: v })}
              />
            </span>
          </Field>
          <Field label="Email from name">
            <Text
              value={brand.emailFromName}
              maxLength={60}
              onChange={(v) => setBrand({ ...brand, emailFromName: v })}
            />
          </Field>
          <Field label="Legal entity">
            <Text
              value={brand.legalEntity}
              maxLength={120}
              onChange={(v) => setBrand({ ...brand, legalEntity: v })}
            />
          </Field>
          <Field label="Price attribution" hint="Shown wherever market data is displayed">
            <Text
              value={brand.priceAttribution}
              maxLength={120}
              onChange={(v) => setBrand({ ...brand, priceAttribution: v })}
            />
          </Field>
          <Field label="Footer text">
            <Text
              value={brand.footerText}
              maxLength={300}
              onChange={(v) => setBrand({ ...brand, footerText: v })}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Status message={brandMsg} />
        </div>
      </Section>

      <Section
        title="Features"
        hint="Switches read by both the trader app and the API. Turning a product off hides it and refuses its endpoints."
        actions={
          <button onClick={saveFeatures} disabled={busy === 'features'} className={primaryBtn}>
            {busy === 'features' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save features'}
          </button>
        }
      >
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <Toggle
            label="Spot trading"
            checked={features.spot}
            onChange={(v) => setFeatures({ ...features, spot: v })}
          />
          <Toggle
            label="Futures"
            checked={features.futures}
            onChange={(v) => setFeatures({ ...features, futures: v })}
          />
          <Toggle
            label="Duration contracts"
            checked={features.duration}
            onChange={(v) => setFeatures({ ...features, duration: v })}
          />
          <Toggle
            label="Staking"
            checked={features.staking}
            onChange={(v) => setFeatures({ ...features, staking: v })}
          />
          <Toggle
            label="KYC required"
            hint="Gates deposits and trading behind verification"
            checked={features.kycRequired}
            onChange={(v) => setFeatures({ ...features, kycRequired: v })}
          />
          <Toggle
            label="Registration open"
            hint="Off refuses every new sign-up"
            checked={features.registrationOpen}
            onChange={(v) => setFeatures({ ...features, registrationOpen: v })}
          />
        </div>
        <div className="mt-4">
          <Field label="Maintenance banner" hint="Leave empty to show nothing. Max 200 characters.">
            <Text
              value={features.maintenanceBanner ?? ''}
              maxLength={200}
              placeholder="Shown across the top of the trader app"
              onChange={(v) => setFeatures({ ...features, maintenanceBanner: v })}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Status message={featMsg} />
        </div>
      </Section>

      <Section
        title="Outbound mail"
        hint="Confirmation codes, password resets and withdrawal confirmations all go through this. Until it is set, registration cannot complete."
        actions={
          <button onClick={saveSmtp} disabled={busy === 'smtp' || !smtp} className={primaryBtn}>
            {busy === 'smtp' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save SMTP'}
          </button>
        }
      >
        {!smtp ? (
          <button
            onClick={() =>
              setSmtp({
                host: '',
                port: 587,
                secure: false,
                fromAddress: brand.supportEmail,
                fromName: brand.emailFromName,
                preset: 'CUSTOM',
              })
            }
            className={primaryBtn}
          >
            Configure SMTP
          </button>
        ) : (
          <>
            <div className="mb-4">
              <Field label="Provider" hint="Picking one fills the host and port; credentials are still yours to enter">
                <Pills
                  options={PRESETS}
                  value={smtp.preset}
                  onChange={(v) => {
                    const host = PRESET_HOSTS[v];
                    setSmtp({
                      ...smtp,
                      preset: v as Smtp['preset'],
                      ...(host ? { host: host.host, port: host.port, secure: host.secure } : {}),
                    });
                  }}
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Host">
                <Text mono value={smtp.host} onChange={(v) => setSmtp({ ...smtp, host: v })} />
              </Field>
              <Field label="Port" hint="465 with TLS on, or 587 with STARTTLS">
                <Num value={smtp.port} onChange={(v) => setSmtp({ ...smtp, port: Number(v) || 0 })} />
              </Field>
              <Field label="Username">
                <Text
                  mono
                  value={smtp.username ?? ''}
                  onChange={(v) => setSmtp({ ...smtp, username: v })}
                />
              </Field>
              <Field label="Password" hint="Stored encrypted; reads back masked">
                <Text
                  type="password"
                  value={smtp.password ?? ''}
                  onChange={(v) => setSmtp({ ...smtp, password: v })}
                />
              </Field>
              <Field label="From address" hint="Must be on a domain whose SPF and DKIM you control">
                <Text
                  type="email"
                  value={smtp.fromAddress}
                  onChange={(v) => setSmtp({ ...smtp, fromAddress: v })}
                />
              </Field>
              <Field label="From name">
                <Text
                  value={smtp.fromName}
                  maxLength={60}
                  onChange={(v) => setSmtp({ ...smtp, fromName: v })}
                />
              </Field>
            </div>

            <div className="mt-3">
              <Toggle
                label="Implicit TLS"
                hint="On for port 465. Off uses STARTTLS, which is right for 587."
                checked={smtp.secure}
                onChange={(v) => setSmtp({ ...smtp, secure: v })}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
              <span className="min-w-[200px] flex-1">
                <Field label="Send a test message to">
                  <input
                    type="email"
                    value={testTo}
                    onChange={(e) => setTestTo(e.target.value)}
                    placeholder="you@example.com"
                    className={inputCls}
                  />
                </Field>
              </span>
              <button
                onClick={sendTest}
                disabled={busy === 'test' || !testTo.includes('@')}
                className={ghostBtn}
              >
                {busy === 'test' ? (
                  <Loader2 className="inline h-3 w-3 animate-spin" />
                ) : (
                  <>
                    <Send size={12} className="mr-1 inline" />
                    Send test
                  </>
                )}
              </button>
            </div>
          </>
        )}
        <div className="mt-3">
          <Status message={smtpMsg} />
        </div>
      </Section>

      <Section
        title="Market data"
        hint="How often the venue polls its upstream price provider."
        actions={
          <button onClick={savePrice} disabled={busy === 'price'} className={primaryBtn}>
            {busy === 'price' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save interval'}
          </button>
        }
      >
        <div className="max-w-xs">
          <Field label="Poll interval (seconds)" hint="Between 5 and 300. Lower means more upstream calls.">
            <Num value={poll} onChange={setPoll} min={5} max={300} />
          </Field>
        </div>
        <div className="mt-3">
          <Status message={priceMsg} />
        </div>
      </Section>
    </div>
  );
}
