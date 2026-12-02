import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { decryptSecret } from '../common/crypto';
import { PrismaService } from '../common/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { env } from '../config';

export type MailKind =
  | 'VERIFY_EMAIL'
  | 'RESET_PASSWORD'
  | 'LOGIN_ALERT'
  | 'KYC_APPROVED'
  | 'KYC_REJECTED'
  | 'DEPOSIT_CONFIRMED'
  | 'WITHDRAWAL_APPROVED'
  | 'WITHDRAWAL_CONFIRM'
  | 'TWO_FACTOR_CHANGED'
  | 'ADMIN_MESSAGE';

interface MailTemplate {
  subject: (brand: string) => string;
  body: (brand: string, vars: Record<string, string>) => string;
}

/**
 * Transactional email.
 *
 * SMTP comes entirely from admin settings (password encrypted at rest) with the
 * environment as the fallback. Mailpit is the local default so the flow is
 * testable offline. Delivery failures are logged, never thrown into a request.
 */
const TEMPLATES: Record<MailKind, MailTemplate> = {
  VERIFY_EMAIL: {
    subject: (brand) => `${brand}: your verification code`,
    body: (brand, vars) =>
      `<p>Welcome to ${brand}.</p><p>Your verification code is <strong>${vars.code}</strong>. It expires in 10 minutes.</p>`,
  },
  RESET_PASSWORD: {
    subject: (brand) => `${brand}: reset your password`,
    body: (_brand, vars) =>
      `<p>Use this link within 30 minutes to reset your password:</p><p><a href="${vars.link}">${vars.link}</a></p>`,
  },
  LOGIN_ALERT: {
    subject: (brand) => `${brand}: new sign-in`,
    body: (brand, vars) =>
      `<p>A new sign-in to your ${brand} account was detected.</p><p>IP: ${vars.ip}<br/>Device: ${vars.device}</p>`,
  },
  KYC_APPROVED: {
    subject: (brand) => `${brand}: identity verified`,
    body: () => '<p>Your identity has been verified. Deposits and trading are unlocked.</p>',
  },
  KYC_REJECTED: {
    subject: (brand) => `${brand}: verification needs attention`,
    body: (_brand, vars) => `<p>We could not verify your documents.</p><p>Reason: ${vars.reason}</p><p>${vars.note}</p>`,
  },
  DEPOSIT_CONFIRMED: {
    subject: (brand) => `${brand}: deposit credited`,
    body: (_brand, vars) => `<p>Your deposit of ${vars.amount} ${vars.asset} has been credited.</p>`,
  },
  WITHDRAWAL_APPROVED: {
    subject: (brand) => `${brand}: withdrawal approved`,
    body: (_brand, vars) => `<p>Your withdrawal of ${vars.amount} ${vars.asset} has been approved.</p>`,
  },
  WITHDRAWAL_CONFIRM: {
    subject: (brand) => `${brand}: confirm your withdrawal`,
    body: (_brand, vars) =>
      `<p>Confirm the withdrawal of ${vars.amount} ${vars.asset} to ${vars.address} with this code:</p><p><strong>${vars.code}</strong></p>`,
  },
  TWO_FACTOR_CHANGED: {
    subject: (brand) => `${brand}: two-factor authentication changed`,
    body: () => '<p>Two-factor authentication settings changed on your account.</p>',
  },
  ADMIN_MESSAGE: {
    subject: (brand) => `${brand}: a message from support`,
    body: (_brand, vars) => `<p>${vars.body}</p>`,
  },
};

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private transporter: Transporter | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async send(kind: MailKind, to: string, vars: Record<string, string> = {}): Promise<void> {
    const brand = await this.settings.brand();
    const template = TEMPLATES[kind];
    const transporter = await this.transport();
    if (!transporter) {
      this.logger.warn(`mail not sent (no transport): ${kind} to ${to}`);
      return;
    }
    try {
      await transporter.sendMail({
        from: `"${brand.emailFromName}" <${await this.fromAddress(brand.supportEmail)}>`,
        to,
        subject: template.subject(brand.name),
        html: this.layout(brand.name, brand.primaryColor, brand.footerText, template.body(brand.name, vars)),
      });
    } catch (error) {
      this.logger.error(`mail ${kind} to ${to} failed: ${String(error)}`);
    }
  }

  /** Deliver a real message from the admin SMTP screen to prove config. */
  async test(to: string): Promise<{ ok: boolean; error?: string }> {
    const transporter = await this.transport(true);
    if (!transporter) return { ok: false, error: 'SMTP not configured' };
    try {
      const brand = await this.settings.brand();
      await transporter.sendMail({
        from: `"${brand.emailFromName}" <${await this.fromAddress(brand.supportEmail)}>`,
        to,
        subject: `${brand.name}: SMTP test`,
        html: this.layout(brand.name, brand.primaryColor, brand.footerText, '<p>SMTP is configured correctly.</p>'),
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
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
      const transporter = nodemailer.createTransport({ ...options, connectionTimeout: 5_000 });
      this.transporter = transporter;
      return transporter;
    } catch (error) {
      this.logger.warn(`smtp unavailable: ${String(error)}`);
      return null;
    }
  }

  private async fromAddress(fallback: string): Promise<string> {
    const row = await this.prisma.setting.findUnique({ where: { key: 'smtp' } });
    const stored = row?.value as { fromAddress?: string } | undefined;
    return stored?.fromAddress ?? env.MAIL_FROM ?? fallback;
  }

  /** Shared layout: brand tokens only, zero hardcoded copy. */
  private layout(brandName: string, color: string, footer: string, body: string): string {
    return `<!doctype html><html><body style="margin:0;background:#0b0e11;font-family:Inter,Arial,sans-serif;color:#e6e9ee">
      <div style="max-width:560px;margin:0 auto;padding:32px 24px">
        <div style="font-size:20px;font-weight:700;color:${color};margin-bottom:24px">${brandName}</div>
        <div style="background:#141a21;border:1px solid #232b35;border-radius:12px;padding:24px;font-size:14px;line-height:1.6">${body}</div>
        <div style="color:#7b8794;font-size:12px;margin-top:24px;line-height:1.6">${footer}</div>
      </div></body></html>`;
  }
}

