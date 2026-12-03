import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { env } from './config';
import { PrismaService } from './common/prisma.service';
import { RedisService } from './common/redis.service';
import { EventsService } from './common/events.service';
import { AuditService } from './common/audit.service';
import { AdminGuard, JwtAuthGuard } from './common/auth.guard';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { SettingsService } from './settings/settings.service';
import { SettingsController } from './settings/settings.controller';
import { LedgerService } from './ledger/ledger.service';
import { AccountController } from './ledger/account.controller';
import { PriceService } from './price/price.service';
import { MarketService } from './market/market.service';
import { CandleService } from './market/candle.service';
import { MarketController } from './market/market.controller';
import { AuthService } from './auth/auth.service';
import { AuthController } from './auth/auth.controller';
import { MailerService } from './auth/mailer.service';
import { DurationService } from './duration/duration.service';
import { DurationEngine } from './duration/duration.engine';
import { DurationController } from './duration/duration.controller';
import { SpotService } from './spot/spot.service';
import { SpotController } from './spot/spot.controller';
import { PerpService } from './perp/perp.service';
import { PerpController } from './perp/perp.controller';
import { WalletService } from './wallet/wallet.service';
import { WalletController } from './wallet/wallet.controller';
import { KycService } from './kyc/kyc.service';
import { KycController } from './kyc/kyc.controller';
import { StakingService } from './staking/staking.service';
import { StakingController } from './staking/staking.controller';
import { AdminService } from './admin/admin.service';
import { AdminController } from './admin/admin.controller';
import { AdminUsersController } from './admin/admin-users.controller';
import { AdminAuthController } from './admin/admin-auth.controller';
import { AdminSettingsController } from './admin/admin-settings.controller';
import { AdminNotificationsController } from './admin/admin-notifications.controller';
import { AdminStaffController } from './admin/admin-staff.controller';
import { AdminMailController } from './admin/admin-mail.controller';
import { InboundMailService } from './support/inbound-mail.service';
import { MailProviderService } from './support/mail-provider.service';
import { NotificationsService } from './notifications/notifications.service';
import { NotificationsController } from './notifications/notifications.controller';
import { SupportService } from './support/support.service';
import { SupportController, AdminSupportController } from './support/support.controller';
import { HealthController } from './health.controller';

@Module({
  imports: [JwtModule.register({ secret: env.JWT_ACCESS_SECRET })],
  controllers: [
    HealthController,
    SettingsController,
    AccountController,
    MarketController,
    AuthController,
    DurationController,
    SpotController,
    PerpController,
    WalletController,
    KycController,
    StakingController,
    NotificationsController,
    SupportController,
    AdminSupportController,
    AdminAuthController,
    AdminController,
    AdminUsersController,
    AdminSettingsController,
    AdminNotificationsController,
    AdminStaffController,
    AdminMailController,
  ],
  providers: [
    PrismaService,
    RedisService,
    EventsService,
    AuditService,
    SettingsService,
    LedgerService,
    PriceService,
    CandleService,
    MarketService,
    MailerService,
    AuthService,
    DurationService,
    DurationEngine,
    SpotService,
    PerpService,
    WalletService,
    KycService,
    StakingService,
    NotificationsService,
    SupportService,
    InboundMailService,
    MailProviderService,
    AdminService,
    AdminGuard,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
