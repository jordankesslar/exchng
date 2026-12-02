import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard, CurrentAdmin, Roles, type AuthAdmin } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import {
  NotificationsService,
  type Audience,
  type NotificationKind,
} from '../notifications/notifications.service';

const KINDS = ['SYSTEM', 'TRADE', 'KYC', 'DEPOSIT', 'WITHDRAWAL', 'SECURITY', 'STAKING'] as const;
const AUDIENCES = ['ALL', 'ACTIVE', 'KYC_VERIFIED', 'UNVERIFIED', 'USER'] as const;

const broadcastSchema = z.object({
  audience: z.enum(AUDIENCES),
  userId: z.string().uuid().optional(),
  kind: z.enum(KINDS).default('SYSTEM'),
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(2_000),
});

/**
 * Staff notifications: send one trader a notice, or fan one out to an audience.
 *
 * The class name starts with `Admin` deliberately — the global trader guard
 * skips those controllers, and `AdminGuard` below is what proves access.
 */
@UseGuards(AdminGuard)
@Controller('admin/notifications')
export class AdminNotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  recent(@Query('take') take?: string) {
    return this.notifications.recent(Number(take ?? 50));
  }

  /** How many traders each audience currently holds, shown before sending. */
  @Get('reach')
  async reach() {
    const [all, active, verified, unverified] = await Promise.all([
      this.notifications.reach('ALL'),
      this.notifications.reach('ACTIVE'),
      this.notifications.reach('KYC_VERIFIED'),
      this.notifications.reach('UNVERIFIED'),
    ]);
    return { ALL: all, ACTIVE: active, KYC_VERIFIED: verified, UNVERIFIED: unverified };
  }

  @Roles('SUPERADMIN', 'ADMIN', 'SUPPORT')
  @Post('send')
  async send(
    @Body(zod(broadcastSchema))
    body: {
      audience: Audience;
      userId?: string;
      kind: NotificationKind;
      title: string;
      body: string;
    },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    if (body.audience === 'USER') {
      if (!body.userId) return { sent: 0, error: 'USER audience needs a trader id' };
      await this.notifications.send(body.userId, {
        kind: body.kind,
        title: body.title,
        body: body.body,
      });
      await this.audit.record({
        actorType: 'ADMIN',
        actorEmail: admin.email,
        action: 'notification.send',
        entity: 'User',
        entityId: body.userId,
        after: { kind: body.kind, title: body.title },
      });
      return { sent: 1 };
    }

    const result = await this.notifications.broadcast({
      audience: body.audience,
      kind: body.kind,
      title: body.title,
      body: body.body,
    });
    await this.audit.record({
      actorType: 'ADMIN',
      actorEmail: admin.email,
      action: 'notification.broadcast',
      entity: 'Notification',
      after: { audience: body.audience, kind: body.kind, title: body.title, sent: result.sent },
    });
    return result;
  }
}
