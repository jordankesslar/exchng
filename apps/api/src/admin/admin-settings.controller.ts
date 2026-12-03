import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import {
  brandSchema,
  featureFlagsSchema,
  mailDomainSchema,
  mailInboundSchema,
  pollIntervalSchema,
  smtpSchema,
} from '@exchange/contracts';
import { AdminGuard, CurrentAdmin, Roles, type AuthAdmin } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { SettingsService, type Brand, type Features } from '../settings/settings.service';
import { MailerService } from '../auth/mailer.service';
import { MailProviderService } from '../support/mail-provider.service';
import { encryptSecret } from '../common/crypto';
import { env } from '../config';

@UseGuards(AdminGuard)
@Controller('admin/settings')
export class AdminSettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly mailer: MailerService,
    private readonly mail: MailProviderService,
  ) {}

  @Get('brand')
  brand() {
    return this.settings.brand();
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('brand')
  async updateBrand(@Body(zod(brandSchema)) body: Brand, @CurrentAdmin() admin: AuthAdmin) {
    await this.settings.putMany(
      Object.fromEntries(Object.entries(body).map(([key, value]) => [`brand.${key}`, value])),
      admin.email,
    );
    return this.settings.brand();
  }

  @Get('features')
  features() {
    return this.settings.features();
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('features')
  async updateFeatures(@Body(zod(featureFlagsSchema)) body: Features, @CurrentAdmin() admin: AuthAdmin) {
    await this.settings.put('features', body, admin.email);
    return this.settings.features();
  }

  @Get('smtp')
  async smtp() {
    const row = await this.settings.get<Record<string, unknown>>('smtp', {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      fromAddress: env.MAIL_FROM,
      fromName: '',
      preset: 'CUSTOM',
    });
    return { ...row, password: row.password ? '••••••••' : undefined };
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('smtp')
  async updateSmtp(@Body(zod(smtpSchema)) body: Record<string, unknown>, @CurrentAdmin() admin: AuthAdmin) {
    const value = { ...body };
    if (typeof value.password === 'string' && value.password.length > 0) {
      value.password = encryptSecret(value.password);
    } else {
      delete value.password;
    }
    await this.settings.put('smtp', value, admin.email);
    return { ok: true };
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('smtp/test')
  test(@Body('to') to: string) {
    return this.mailer.test(to);
  }

  /* ------------------------- inbound mail ------------------------- */

  @Get('mail/inbound')
  mailInbound() {
    return this.mail.publicConfig();
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('mail/inbound')
  updateMailInbound(
    @Body(zod(mailInboundSchema))
    body: { enabled: boolean; apiKey?: string; baseUrl: string; pollSeconds: number },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    return this.mail.save(body, admin.email);
  }

  /**
   * The DNS a white-label deployment needs for its own domain, read live from
   * the mail provider together with whether each record has taken effect. The
   * domain defaults to the one the configured from-address belongs to, which is
   * the one that has to carry the records.
   */
  @Get('mail/domain')
  async mailDomain(@Query('domain') domain?: string) {
    try {
      const result = await this.mail.domain(domain);
      if (!result) {
        return { configured: false, reason: 'No mail provider key and no sending domain are set' };
      }
      return { configured: true, ...result };
    } catch (error) {
      return { configured: false, reason: String((error as Error).message ?? error) };
    }
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('mail/domain')
  async addMailDomain(
    @Body(zod(mailDomainSchema)) body: { domain: string },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    const result = await this.mail.addDomain(body.domain);
    await this.settings.put('mail.domain', body.domain, admin.email);
    return { configured: true, ...result };
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('mail/domain/verify')
  async verifyMailDomain(@Body(zod(mailDomainSchema)) body: { domain: string }) {
    const result = await this.mail.verifyDomain(body.domain);
    return { configured: true, ...result };
  }

  @Get('price')
  async price() {
    return { pollInterval: await this.settings.num('price.pollInterval', env.PRICE_POLL_INTERVAL) };
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('price')
  async setPrice(@Body(zod(pollIntervalSchema)) body: { seconds: number }, @CurrentAdmin() admin: AuthAdmin) {
    await this.settings.put('price.pollInterval', body.seconds, admin.email);
    return { ok: true };
  }
}
