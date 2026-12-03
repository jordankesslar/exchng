import { z } from 'zod';
import { positiveInt } from './common.js';

/** Branding, SMTP, feature flags and CMS contracts. */

export const brandSchema = z.object({
  name: z.string().trim().min(2).max(40),
  shortName: z.string().trim().min(2).max(12),
  tagline: z.string().trim().max(120),
  logoLight: z.string().trim().max(300).optional(),
  logoDark: z.string().trim().max(300).optional(),
  favicon: z.string().trim().max(300).optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  emailFromName: z.string().trim().max(60),
  supportEmail: z.string().email(),
  legalEntity: z.string().trim().max(120),
  footerText: z.string().trim().max(300),
  socials: z.record(z.string().url().max(300)),
  priceAttribution: z.string().trim().max(120),
});

export const smtpSchema = z.object({
  host: z.string().trim().min(2).max(200),
  port: positiveInt.max(65_535),
  secure: z.boolean(),
  username: z.string().trim().max(200).optional(),
  password: z.string().max(300).optional(),
  fromAddress: z.string().email(),
  fromName: z.string().trim().max(60),
  replyTo: z.string().email().optional(),
  preset: z.enum(['GMAIL', 'SES', 'MAILGUN', 'POSTMARK', 'CUSTOM']).default('CUSTOM'),
});

/**
 * Inbound mail, configured from the console rather than the environment.
 *
 * A white-label deployment changes domain and mail account without a rebuild,
 * so the provider key cannot live only in an env var that needs a redeploy to
 * change. An empty apiKey keeps whatever is already stored, the same way the
 * SMTP screen treats its password.
 */
export const mailInboundSchema = z.object({
  enabled: z.boolean(),
  apiKey: z.string().trim().max(200).optional(),
  baseUrl: z.string().url().max(200),
  pollSeconds: z.coerce.number().int().min(15).max(900),
});

export const mailDomainSchema = z.object({
  // A bare hostname: no scheme, no path, at least one dot.
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^(?=.{3,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, {
      message: 'Enter a bare domain such as example.com',
    }),
});

export const featureFlagsSchema = z.object({
  spot: z.boolean(),
  futures: z.boolean(),
  duration: z.boolean(),
  staking: z.boolean(),
  kycRequired: z.boolean(),
  registrationOpen: z.boolean(),
  // Optional so a console that predates this flag can still save the rest;
  // the service falls back to its default (on) when the key is absent.
  emailVerificationRequired: z.boolean().optional(),
  maintenanceBanner: z.string().max(200).nullable(),
});

export const announcementSchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9-]{3,80}$/),
  title: z.string().trim().min(3).max(140),
  body: z.string().trim().min(3).max(20_000),
  pinned: z.boolean().default(false),
  publish: z.boolean().default(true),
});

export const legalDocSchema = z.object({
  kind: z.enum(['TOS', 'PRIVACY', 'RISK', 'AML']),
  body: z.string().trim().min(20).max(200_000),
  publish: z.boolean().default(true),
});

export const pollIntervalSchema = z.object({ seconds: positiveInt.min(5).max(300) });

export const jobActionSchema = z.object({
  queue: z.enum(['email', 'kyc', 'chain', 'liquidation', 'reconcile', 'snapshot']),
  jobId: z.string().max(120).optional(),
  action: z.enum(['RETRY', 'CANCEL', 'DRAIN']),
});

export const cmsPageSchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9-]{2,80}$/),
  title: z.string().trim().min(2).max(140),
  excerpt: z.string().trim().max(300).optional(),
  body: z.string().trim().min(2).max(100_000),
  visible: z.boolean().default(true),
});

export type BrandInput = z.infer<typeof brandSchema>;
export type SmtpInput = z.infer<typeof smtpSchema>;
export type FeatureFlagsInput = z.infer<typeof featureFlagsSchema>;
