import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { decryptSecret } from '../common/crypto';
import { PrismaService } from '../common/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { env } from '../config';
import { TEMPLATES, type BrandInfo, type MailKind } from './mail-templates';

export type { MailKind } from './mail-templates';

/**
 * Transactional email.
 *
 * SMTP comes entirely from admin settings (password encrypted at rest) with the
 * environment as the fallback. Mailpit is the local default so the flow is
 * testable offline. Delivery failures are logged, never thrown into a request.
 *
 * Every message is sent as multipart with a real plain-text alternative. That
 * is a deliverability requirement as much as a courtesy: HTML-only mail scores
 * badly with spam filters and some gateways refuse it outright.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private transporter: Transporter | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async send(kind: MailKind, to: string, vars: Record<string, string> = {}): Promise<void> {
    const transporter = await this.transport();
    if (!transporter) {
      this.logger.warn(`mail not sent (no transport): ${kind} to ${to}`);
      return;
    }
    try {
      await transporter.sendMail(await this.compose(kind, to, vars));
    } catch (error) {
      this.logger.error(`mail ${kind} to ${to} failed: ${String(error)}`);
    }
  }

  /** Deliver a real message from the admin SMTP screen to prove config. */
  async test(to: string): Promise<{ ok: boolean; error?: string }> {
    const transporter = await this.transport(true);
    if (!transporter) return { ok: false, error: 'SMTP not configured' };
    try {
      await transporter.sendMail(await this.compose('SMTP_TEST', to, {}));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  private async compose(kind: MailKind, to: string, vars: Record<string, string>) {
    const brand = await this.settings.brand();
    const from = await this.fromAddress(brand.supportEmail);
    const info: BrandInfo = {
      name: brand.name,
      primaryColor: brand.primaryColor,
      supportEmail: brand.supportEmail,
      footerText: brand.footerText,
      appUrl: env.APP_URL,
    };
    const content = TEMPLATES[kind](info, vars);

    return {
      from: `"${brand.emailFromName}" <${from}>`,
      // Replies reach a human rather than bouncing off a no-reply address.
      replyTo: brand.supportEmail,
      to,
      subject: content.subject,
      text: content.text,
      html: content.html,
      headers: {
        // Marks the message as transactional so well-behaved filters and
        // autoresponders treat it correctly, and suppresses out-of-office
        // replies to a machine address.
        'Auto-Submitted': 'auto-generated',
        'X-Auto-Response-Suppress': 'All',
        Precedence: 'transactional',
      },
    };
  }

  private async transport(force = false): Promise<Transporter | null> {
    if (this.transporter && !force) return this.transporter;
    const row = await this.prisma.setting.findUnique({ where: { key: 'smtp' } });
    const stored = (row?.value ?? null) as null | {
      host: string;
      port: number;
      secure: boolean;
      username?: string;
      password?: string;
    };

    const options = stored
      ? {
          host: stored.host,
          port: stored.port,
          secure: stored.secure,
          auth: stored.username
            ? { user: stored.username, pass: stored.password ? decryptSecret(stored.password) : '' }
            : undefined,
        }
      : {
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
        };

    try {
      const transporter = nodemailer.createTransport({
        ...options,
        connectionTimeout: 10_000,
        // A visible, resolvable EHLO name matters to receiving servers; the
        // default is the container's random hostname, which looks like a bot.
        // Parsed defensively — a malformed APP_URL must not stop mail entirely.
        name: this.appHostname(),
      });
      this.transporter = transporter;
      return transporter;
    } catch (error) {
      this.logger.warn(`smtp unavailable: ${String(error)}`);
      return null;
    }
  }

  private appHostname(): string | undefined {
    try {
      return new URL(env.APP_URL).hostname;
    } catch {
      return undefined;
    }
  }

  private async fromAddress(fallback: string): Promise<string> {
    const row = await this.prisma.setting.findUnique({ where: { key: 'smtp' } });
    const stored = row?.value as { fromAddress?: string } | undefined;
    return stored?.fromAddress ?? env.MAIL_FROM ?? fallback;
  }
}
