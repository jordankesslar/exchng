import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { decryptSecret, encryptSecret } from '../common/crypto';
import { env } from '../config';

export interface InboundConfig {
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
  pollSeconds: number;
  /** Where the key came from, so the console can say so. */
  source: 'settings' | 'environment' | 'none';
}

interface StoredInbound {
  enabled?: boolean;
  apiKey?: string;
  baseUrl?: string;
  pollSeconds?: number;
}

/** One DNS record the operator has to add for their own domain. */
export interface DnsRecord {
  record: string;
  type: string;
  name: string;
  value: string;
  priority: number | null;
  ttl: string;
  status: string;
}

/**
 * The mail provider's own configuration and domain state.
 *
 * This exists for white-label deployments. A new installation points at a
 * different domain and a different mail account, and neither should need a
 * rebuild or an environment edit to change: the key is stored encrypted in
 * settings, read fresh on every poll, and the environment is only a fallback
 * for the first boot of a fresh install.
 *
 * It also reads the provider's DNS requirements back, so the console can show
 * an operator exactly which records to add for their domain and whether they
 * have taken effect -- the part of standing up mail on a new domain that
 * otherwise has to be done by hand against someone else's dashboard.
 */
@Injectable()
export class MailProviderService {
  private readonly logger = new Logger(MailProviderService.name);

  constructor(private readonly settings: SettingsService) {}

  async config(): Promise<InboundConfig> {
    const stored = await this.settings.get<StoredInbound | null>('mail.inbound', null);
    const storedKey = stored?.apiKey ? safeDecrypt(stored.apiKey) : '';
    const apiKey = storedKey || env.MAIL_INBOUND_API_KEY;
    return {
      // Explicitly stored value wins; otherwise inbound is on whenever a key
      // exists at all, so a fresh install with the env var set just works.
      enabled: stored?.enabled ?? Boolean(apiKey),
      apiKey,
      baseUrl: stored?.baseUrl || env.MAIL_INBOUND_BASE_URL,
      pollSeconds: stored?.pollSeconds || env.MAIL_INBOUND_POLL_SECONDS,
      source: storedKey ? 'settings' : env.MAIL_INBOUND_API_KEY ? 'environment' : 'none',
    };
  }

  /** What the console shows: never the key itself. */
  async publicConfig() {
    const cfg = await this.config();
    return {
      enabled: cfg.enabled,
      baseUrl: cfg.baseUrl,
      pollSeconds: cfg.pollSeconds,
      hasKey: Boolean(cfg.apiKey),
      source: cfg.source,
    };
  }

  async save(
    body: { enabled: boolean; apiKey?: string; baseUrl: string; pollSeconds: number },
    actorEmail: string,
  ) {
    const current = await this.settings.get<StoredInbound | null>('mail.inbound', null);
    const value: StoredInbound = {
      enabled: body.enabled,
      baseUrl: body.baseUrl,
      pollSeconds: body.pollSeconds,
      // An empty field means "leave the stored key alone", so saving the rest
      // of the form does not wipe the credential.
      apiKey: body.apiKey ? encryptSecret(body.apiKey) : current?.apiKey,
    };
    await this.settings.put('mail.inbound', value, actorEmail);
    return this.publicConfig();
  }

  /**
   * The provider's view of a sending domain: whether it is verified, and the
   * DNS records still needed. Returns null when no key is configured.
   */
  async domain(name?: string): Promise<{
    domain: string;
    status: string;
    capabilities: Record<string, string>;
    records: DnsRecord[];
  } | null> {
    const cfg = await this.config();
    if (!cfg.apiKey) return null;

    const wanted = (name ?? (await this.sendingDomain()))?.toLowerCase();
    const list = await this.call<{ data?: { id: string; name: string }[] }>(cfg, '/domains');
    const match = (list?.data ?? []).find((entry) => entry.name.toLowerCase() === wanted);
    if (!match) {
      return wanted
        ? { domain: wanted, status: 'not_added', capabilities: {}, records: [] }
        : null;
    }

    const detail = await this.call<{
      name: string;
      status: string;
      capabilities?: Record<string, string>;
      records?: {
        record?: string;
        type?: string;
        name?: string;
        value?: string;
        priority?: number;
        ttl?: string;
        status?: string;
      }[];
    }>(cfg, `/domains/${match.id}`);

    return {
      domain: detail?.name ?? wanted ?? '',
      status: detail?.status ?? 'unknown',
      capabilities: detail?.capabilities ?? {},
      records: (detail?.records ?? []).map((row) => ({
        record: row.record ?? '',
        type: row.type ?? '',
        // A bare name means the zone apex, which every DNS editor writes as @.
        name: row.name && row.name.length > 0 ? row.name : '@',
        value: row.value ?? '',
        priority: typeof row.priority === 'number' ? row.priority : null,
        ttl: row.ttl ?? '3600',
        status: row.status ?? 'unknown',
      })),
    };
  }

  /** Register a domain with the provider, for a fresh white-label install. */
  async addDomain(name: string) {
    const cfg = await this.config();
    if (!cfg.apiKey) throw new Error('No mail provider key is configured');
    await this.call(cfg, '/domains', { method: 'POST', body: { name } });
    return this.domain(name);
  }

  /** Ask the provider to re-read DNS now rather than on its own schedule. */
  async verifyDomain(name: string) {
    const cfg = await this.config();
    if (!cfg.apiKey) throw new Error('No mail provider key is configured');
    const list = await this.call<{ data?: { id: string; name: string }[] }>(cfg, '/domains');
    const match = (list?.data ?? []).find((e) => e.name.toLowerCase() === name.toLowerCase());
    if (!match) throw new Error(`${name} is not registered with the mail provider`);
    await this.call(cfg, `/domains/${match.id}/verify`, { method: 'POST' });
    return this.domain(name);
  }

  /**
   * The domain mail is sent from, taken from the configured from-address. That
   * is the domain whose DNS has to carry the provider's records, so it is the
   * one the console should be checking.
   */
  async sendingDomain(): Promise<string | undefined> {
    const smtp = await this.settings.get<{ fromAddress?: string } | null>('smtp', null);
    const from = smtp?.fromAddress || env.MAIL_FROM;
    const at = from?.lastIndexOf('@') ?? -1;
    if (at < 0) return undefined;
    const domain = from.slice(at + 1).trim().toLowerCase();
    return domain.includes('.') ? domain : undefined;
  }

  private async call<T>(
    cfg: InboundConfig,
    path: string,
    init?: { method?: string; body?: unknown },
  ): Promise<T | null> {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      this.logger.warn(`mail provider ${path} -> ${res.status}`);
      throw new Error(`Mail provider returned ${res.status}: ${detail.slice(0, 180)}`);
    }
    return (await res.json().catch(() => null)) as T | null;
  }
}

function safeDecrypt(value: string): string {
  try {
    return decryptSecret(value);
  } catch {
    // A key encrypted under a previous ENCRYPTION_KEY is unreadable rather
    // than fatal: the operator re-enters it in the console.
    return '';
  }
}
