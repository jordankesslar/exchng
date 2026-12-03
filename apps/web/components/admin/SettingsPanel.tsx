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
import { MailSetup } from './MailSetup';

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
  emailVerificationRequired: boolean;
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
        hint="The venue's white-label identity: name, colours and the addresses email goes out under. Saving takes effect immediately in every open tab — no redeploy, no reload."
        actions={
          <button onClick={saveBrand} disabled={busy === 'brand'} className={primaryBtn}>
            {busy === 'brand' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save brand'}
          </button>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Name"
            hint="The venue's name. Saving it changes the top bar, the browser tab, the sign-in screen and the sender name on every outbound email. 2 to 40 characters."
          >
            <Text value={brand.name} maxLength={40} onChange={(v) => setBrand({ ...brand, name: v })} />
          </Field>
          <Field
            label="Short name"
            hint="2 to 12 characters, used where the full name will not fit: the logo tile, the mobile bar and the installed app icon."
          >
            <Text
              value={brand.shortName}
              maxLength={12}
              onChange={(v) => setBrand({ ...brand, shortName: v })}
            />
          </Field>
          <Field
            label="Tagline"
            hint="One line under the name on the sign-in screen, and the page description search engines show."
          >
            <Text
              value={brand.tagline}
              maxLength={120}
              onChange={(v) => setBrand({ ...brand, tagline: v })}
            />
          </Field>
          <Field
            label="Support email"
            hint="Where traders are told to write, and the Reply-To on every email the venue sends. Use an address somebody reads."
          >
            <Text
              type="email"
              value={brand.supportEmail}
              onChange={(v) => setBrand({ ...brand, supportEmail: v })}
            />
          </Field>
          <Field
            label="Primary colour"
            hint="Six-digit hex. This is the venue's main colour: buttons, active tabs, focus rings, the logo tile and the hero. Saving repaints every open tab. Text on top of it switches between black and white automatically to stay readable."
          >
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
          <Field
            label="Accent colour"
            hint="The second brand colour, used for highlights beside the primary one. It never replaces the green and red of buy and sell, which stay fixed so a trader cannot misread a side."
          >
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
          <Field
            label="Email from name"
            hint="The display name in a trader's inbox, as in “Name <noreply@domain>”. Keep it recognisable: an unfamiliar sender is what gets a verification code marked as spam."
          >
            <Text
              value={brand.emailFromName}
              maxLength={60}
              onChange={(v) => setBrand({ ...brand, emailFromName: v })}
            />
          </Field>
          <Field
            label="Legal entity"
            hint="The registered company name. Used in email footers and legal pages, not in the app chrome."
          >
            <Text
              value={brand.legalEntity}
              maxLength={120}
              onChange={(v) => setBrand({ ...brand, legalEntity: v })}
            />
          </Field>
          <Field
            label="Price attribution"
            hint="Credit line shown wherever market data appears. Most upstream price providers require it in their terms, so check theirs before clearing this."
          >
            <Text
              value={brand.priceAttribution}
              maxLength={120}
              onChange={(v) => setBrand({ ...brand, priceAttribution: v })}
            />
          </Field>
          <Field
            label="Footer text"
            hint="The risk notice at the bottom of the app and of outbound email. Up to 300 characters."
          >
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
            hint="Buying and selling at the current price, settled immediately. Off hides the Exchange tab and refuses new spot orders; orders already placed are unaffected."
            checked={features.spot}
            onChange={(v) => setFeatures({ ...features, spot: v })}
          />
          <Toggle
            label="Futures"
            hint="Leveraged perpetual positions. Off hides the Futures tab and refuses new positions. Open positions stay open, so close or settle them before turning this off for good."
            checked={features.futures}
            onChange={(v) => setFeatures({ ...features, futures: v })}
          />
          <Toggle
            label="Duration contracts"
            hint="Fixed-time up or down contracts that settle after a set number of seconds. Off hides them and refuses new ones; contracts already running still settle."
            checked={features.duration}
            onChange={(v) => setFeatures({ ...features, duration: v })}
          />
          <Toggle
            label="Staking"
            hint="Locking an asset for a yield. Off hides the Staking tab and refuses new stakes. Existing stakes keep accruing and can still be redeemed."
            checked={features.staking}
            onChange={(v) => setFeatures({ ...features, staking: v })}
          />
          <Toggle
            label="KYC required"
            hint="On, a trader must pass identity verification before depositing or trading. Off lets anybody trade straight after sign-up, which is rarely legal for a real venue — check your obligations first."
            checked={features.kycRequired}
            onChange={(v) => setFeatures({ ...features, kycRequired: v })}
          />
          <Toggle
            label="Registration open"
            hint="Off refuses every new sign-up with a clear message. Existing traders sign in as usual. Use it to close the venue to new accounts without taking it down."
            checked={features.registrationOpen}
            onChange={(v) => setFeatures({ ...features, registrationOpen: v })}
          />
          <Toggle
            label="Email verification required"
            hint="On, a trader must enter the six-digit code emailed at sign-up before the account will sign in, and is refused until they do. Off, the code is still sent and still works, but it no longer blocks sign-in — useful while mail delivery is being set up, or when you onboard accounts by hand. Leaving it off means an unverified address can hold funds, and a password reset cannot reach that trader."
            checked={features.emailVerificationRequired !== false}
            onChange={(v) => setFeatures({ ...features, emailVerificationRequired: v })}
          />
        </div>
        <div className="mt-4">
          <Field
            label="Maintenance banner"
            hint="A strip across the top of the trader app, for planned downtime or a known issue. Leave it empty to show nothing. Up to 200 characters. It does not stop trading on its own."
          >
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
              <Field
                label="Provider"
                hint="Picking a provider fills in its host, port and TLS mode. The username and password are still yours to enter — they come from the provider's dashboard. Choose Custom for anything not listed."
              >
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
              <Field
                label="Host"
                hint="The provider's SMTP server name, for example smtp.mailgun.org. Picking a provider above fills this in."
              >
                <Text mono value={smtp.host} onChange={(v) => setSmtp({ ...smtp, host: v })} />
              </Field>
              <Field
                label="Port"
                hint="465 with implicit TLS on, or 587 with STARTTLS. Port 25 is blocked by most hosts and will time out."
              >
                <Num value={smtp.port} onChange={(v) => setSmtp({ ...smtp, port: Number(v) || 0 })} />
              </Field>
              <Field
                label="Username"
                hint="The SMTP login the provider issued. It is usually not the same as the from address, and for an API-key provider it is often a fixed word such as “api”."
              >
                <Text
                  mono
                  value={smtp.username ?? ''}
                  onChange={(v) => setSmtp({ ...smtp, username: v })}
                />
              </Field>
              <Field
                label="Password"
                hint="The SMTP password or API key. Stored encrypted and read back as dots — leave the dots alone to keep the saved value, or type a new one to replace it."
              >
                <Text
                  type="password"
                  value={smtp.password ?? ''}
                  onChange={(v) => setSmtp({ ...smtp, password: v })}
                />
              </Field>
              <Field
                label="From address"
                hint="The address mail is sent from. It must be on a domain whose SPF and DKIM records you control, or inboxes will treat the venue's codes and resets as spam."
              >
                <Text
                  type="email"
                  value={smtp.fromAddress}
                  onChange={(v) => setSmtp({ ...smtp, fromAddress: v })}
                />
              </Field>
              <Field
                label="From name"
                hint="The sender name shown in the inbox. Leave it empty to fall back to the brand's email from name."
              >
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
                hint="On means the connection is encrypted from the first byte, which is right for port 465. Off starts in the clear and upgrades with STARTTLS, which is right for 587. The wrong one here looks like a hanging connection."
                checked={smtp.secure}
                onChange={(v) => setSmtp({ ...smtp, secure: v })}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
              <span className="min-w-[200px] flex-1">
                <Field
                  label="Send a test message to"
                  hint="Sends one real email through the settings above, using the saved values — save first, then test. Check the spam folder too: landing there means SPF or DKIM is still missing."
                >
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

      <MailSetup />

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
          <Field
            label="Poll interval (seconds)"
            hint="How often the venue asks its upstream provider for fresh prices. Between 5 and 300. Lower feels more live but burns through a provider's rate limit, and being rate-limited shows traders stale prices."
          >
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
