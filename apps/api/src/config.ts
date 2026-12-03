import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

// Local dev keeps one `.env` at the repo root; the container sets real vars.
loadEnv({ path: resolve(process.cwd(), '.env') });
loadEnv({ path: resolve(process.cwd(), '../../.env') });

/**
 * Typed, validated environment. The process refuses to boot when a required
 * invariant is broken, so misconfiguration fails loudly at deploy time rather
 * than quietly at the first request.
 */
/**
 * A boolean read from the environment.
 *
 * `z.coerce.boolean()` is `Boolean(value)`, and every environment variable is a
 * string, so `SMTP_SECURE=false` parses as `true` -- implicit TLS on a STARTTLS
 * port, which hangs until the connection times out and silently stops all mail.
 * The same inversion hits every other flag, so they all parse the string.
 */
const boolish = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((raw) => {
      const value = raw?.trim().toLowerCase();
      if (!value) return fallback;
      return value === '1' || value === 'true' || value === 'yes' || value === 'on';
    });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  ADMIN_URL: z.string().url().default('http://localhost:3001'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  ACCESS_TOKEN_TTL: z.coerce.number().int().default(900),
  REFRESH_TOKEN_TTL: z.coerce.number().int().default(2_592_000),
  ENCRYPTION_KEY: z.string().min(16).default('dev-encryption-key-32-bytes-long!!'),
  ADMIN_IP_ALLOWLIST: z.string().default(''),
  // Comma-separated emails that may hold the staff console. An account signing
  // in on the trader app with one of these addresses can elevate to staff
  // without a second set of credentials, and the first elevation creates the
  // AdminUser row. Left empty, elevation is off entirely and the console only
  // accepts its own credentials — so forgetting to set it fails closed.
  ADMIN_EMAILS: z.string().default(''),
  // `binance` is a continuous full-precision exchange ticker; `coingecko` is
  // an aggregator cache that refreshes about once a minute and rounds a
  // high-priced asset to whole units, which leaves a candle chart flat between
  // refreshes. `mock` is the offline synthetic feed.
  // `auto` tries the continuous exchange feeds and falls back to the
  // aggregator, which is the right default for a deployment whose hosting
  // region is unknown: some regions get HTTP 451 from a public exchange API.
  // The others pin one feed: `binance` and `bybit` quote continuously at full
  // precision, `coingecko` is an aggregator cache that refreshes about once a
  // minute and rounds a high-priced asset to whole units, and `mock` is the
  // offline synthetic feed.
  PRICE_PROVIDER: z.enum(['mock', 'coingecko', 'binance', 'bybit', 'kraken', 'auto']).default('mock'),
  EXCHANGE_TICKER_BASE_URL: z.string().url().default('https://api.binance.com'),
  BYBIT_BASE_URL: z.string().url().default('https://api.bybit.com'),
  KRAKEN_BASE_URL: z.string().url().default('https://api.kraken.com'),
  COINGECKO_BASE_URL: z.string().url().default('https://api.coingecko.com/api/v3'),
  COINGECKO_API_KEY: z.string().default(''),
  PRICE_POLL_INTERVAL: z.coerce.number().int().min(5).max(300).default(20),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_SECURE: boolish(false),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  MAIL_FROM: z.string().default('no-reply@exchange.local'),
  // Inbound mail. The provider's REST API is a separate surface from SMTP, so
  // it needs the API key rather than the SMTP credentials -- which for Resend
  // happen to be the same string, but need not be. Left empty, the inbound
  // poller never starts and nothing else changes.
  MAIL_INBOUND_API_KEY: z.string().default(''),
  MAIL_INBOUND_BASE_URL: z.string().url().default('https://api.resend.com'),
  // How often the inbox is read, in seconds. Support mail does not need
  // webhook latency, and polling keeps the API free of a public unauthenticated
  // endpoint that would have to verify provider signatures.
  MAIL_INBOUND_POLL_SECONDS: z.coerce.number().int().min(15).max(900).default(60),
  DURATION_TICK_MS: z.coerce.number().int().default(250),
  ENGINE_INLINE_DURATION: boolish(true),
  ENGINE_INLINE_PRICES: boolish(true),
  METRICS_ENABLED: boolish(true),
  LOG_LEVEL: z.string().default('info'),
});

export type Env = z.infer<typeof schema>;

export const env: Env = (() => {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Invalid environment: ${detail}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      if (parsed.data[key].startsWith('dev-')) {
        console.warn(`[config] ${key} still uses the development default`);
      }
    }
  }
  return parsed.data;
})();

/** Normalised staff allowlist; empty means elevation from a trader session is off. */
export const adminEmails: string[] = env.ADMIN_EMAILS.split(',')
  .map((entry) => entry.trim().toLowerCase())
  .filter((entry) => entry.length > 0);

export function isAllowlistedAdmin(email: string): boolean {
  if (adminEmails.length === 0) return false;
  return adminEmails.includes(email.trim().toLowerCase());
}

export const isProduction = env.NODE_ENV === 'production';
export const accessTokenTtlMs = env.ACCESS_TOKEN_TTL * 1000;
export const refreshTokenTtlMs = env.REFRESH_TOKEN_TTL * 1000;
