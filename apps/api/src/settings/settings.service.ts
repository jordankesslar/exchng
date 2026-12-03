import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { EventsService } from '../common/events.service';

export interface Brand {
  name: string;
  shortName: string;
  tagline: string;
  logoLight?: string;
  logoDark?: string;
  favicon?: string;
  primaryColor: string;
  accentColor: string;
  emailFromName: string;
  supportEmail: string;
  legalEntity: string;
  footerText: string;
  socials: Record<string, string>;
  priceAttribution: string;
}

export interface Features {
  spot: boolean;
  futures: boolean;
  duration: boolean;
  staking: boolean;
  kycRequired: boolean;
  registrationOpen: boolean;
  /**
   * Whether a confirmed email address is required to sign in.
   *
   * On, the code sent at sign-up has to be entered before the account works;
   * an unverified account is refused at every login attempt until it is. Off,
   * the code is still sent and still works, but it no longer blocks sign-in --
   * which is what an operator wants while mail delivery is being set up, or
   * when onboarding is being handled by hand.
   */
  emailVerificationRequired: boolean;
  maintenanceBanner: string | null;
}

const BRAND_DEFAULTS: Brand = {
  name: 'Exchange',
  shortName: 'XCH',
  tagline: 'Digital asset trading',
  primaryColor: '#1f6feb',
  accentColor: '#22d3a6',
  emailFromName: 'Exchange',
  supportEmail: 'support@exchange.local',
  legalEntity: 'Exchange Markets Ltd.',
  footerText: 'Trading digital assets carries risk.',
  socials: {},
  priceAttribution: 'Data by CoinGecko',
};

const FEATURE_DEFAULTS: Features = {
  spot: true,
  futures: true,
  duration: true,
  staking: true,
  kycRequired: true,
  registrationOpen: true,
  // Defaults on: an account whose address was never confirmed is the one a
  // password reset cannot reach, so turning this off is a deliberate choice.
  emailVerificationRequired: true,
  maintenanceBanner: null,
};

const CACHE_TTL = 60;

/**
 * Branding and settings as data.
 *
 * The brand name lives only in the `settings` table; every surface (titles,
 * meta, emails, 2FA issuer, empty states) reads it from here. Writes drop the
 * cache and broadcast a `system` event so every open tab repaints inside the
 * 60 second propagation budget without a rebuild.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly events: EventsService,
  ) {}

  async brand(): Promise<Brand> {
    const cached = await this.redis.getJson<Brand>('settings:brand');
    if (cached) return cached;
    const rows = await this.prisma.setting.findMany({
      where: { key: { startsWith: 'brand.' } },
    });
    const merged: Brand = { ...BRAND_DEFAULTS };
    for (const row of rows) {
      const field = row.key.slice('brand.'.length) as keyof Brand;
      if (field in merged) {
        (merged as unknown as Record<string, unknown>)[field] = row.value as unknown;
      }
    }
    merged.shortName = (merged.shortName || initials(merged.name)).slice(0, 12);
    await this.redis.setJson('settings:brand', merged, CACHE_TTL);
    return merged;
  }

  async features(): Promise<Features> {
    const cached = await this.redis.getJson<Features>('settings:features');
    if (cached) return cached;
    const row = await this.prisma.setting.findUnique({ where: { key: 'features' } });
    const merged: Features = { ...FEATURE_DEFAULTS, ...((row?.value as Partial<Features>) ?? {}) };
    await this.redis.setJson('settings:features', merged, CACHE_TTL);
    return merged;
  }

  async get<T>(key: string, fallback: T): Promise<T> {
    const cached = await this.redis.getJson<T>(`settings:${key}`);
    if (cached !== null) return cached;
    const row = await this.prisma.setting.findUnique({ where: { key } });
    const value = (row?.value as T | undefined) ?? fallback;
    await this.redis.setJson(`settings:${key}`, value, CACHE_TTL);
    return value;
  }

  async num(key: string, fallback: number): Promise<number> {
    const value = await this.get<number>(key, fallback);
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  async put(key: string, value: unknown, actorEmail?: string): Promise<void> {
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: value as never },
      update: { value: value as never },
    });
    await this.invalidate(key);
    this.events.publish('system', {
      type: 'settings.changed',
      key,
      actor: actorEmail ?? null,
      at: new Date().toISOString(),
    });
  }

  async putMany(entries: Record<string, unknown>, actorEmail?: string): Promise<void> {
    for (const [key, value] of Object.entries(entries)) await this.put(key, value, actorEmail);
  }

  async invalidate(key: string): Promise<void> {
    const namespace = key.split('.')[0];
    await this.redis.del(`settings:${key}`, `settings:${namespace}`);
  }

  async invalidateAll(): Promise<void> {
    await this.redis.delByPrefix('settings:');
  }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'EX';
  if (parts.length === 1) return (parts[0] as string).slice(0, 2).toUpperCase();
  return `${(parts[0] as string)[0] ?? ''}${(parts[1] as string)[0] ?? ''}`.toUpperCase();
}
