import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  adminBalanceAdjustSchema,
  adminNoteSchema,
  adminUserListFilters,
  messageSchema,
  pagination,
  tagSchema,
  tradeControlSchema,
  userStateSchema,
} from '@exchange/contracts';
import { AdminGuard, ClientMeta, CurrentAdmin, Roles, type AuthAdmin } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { AdminService } from './admin.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { MailerService } from '../auth/mailer.service';

@UseGuards(AdminGuard)
@Controller('admin/users')
export class AdminUsersController {
  constructor(
    private readonly admin: AdminService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mailer: MailerService,
  ) {}

  @Get()
  list(
    @Query(zod(pagination)) page: { page: number; pageSize: number },
    @Query(zod(adminUserListFilters)) filters: Record<string, string | undefined>,
  ) {
    return this.admin.users({
      ...page,
      q: filters.q,
      status: filters.status,
      kycStatus: filters.kycStatus,
      bias: filters.bias,
    });
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.admin.user(id);
  }

  @Roles('SUPERADMIN', 'ADMIN', 'FINANCE')
  @Post(':id/balance')
  async adjust(
    @Param('id') id: string,
    @Body(zod(adminBalanceAdjustSchema)) body: { asset: string; type: 'AVAILABLE' | 'LOCKED' | 'STAKED'; amount: string; reason: string },
    @CurrentAdmin() admin: AuthAdmin,
    @ClientMeta() meta: { ip: string },
  ) {
    const result = await this.admin.adjustBalance(id, body, admin.email);
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'user.balanceAdjust',
      entity: 'User',
      entityId: id,
      after: body,
      ip: meta.ip,
      userId: id,
    });
    return result;
  }

  @Roles('SUPERADMIN', 'ADMIN', 'COMPLIANCE', 'SUPPORT')
  @Post(':id/state')
  async setState(
    @Param('id') id: string,
    @Body(zod(userStateSchema)) body: { status: string; reason: string },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    const before = await this.admin.requireUser(id);
    const updated = await this.prisma.user.update({ where: { id }, data: { status: body.status as never } });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'user.state',
      entity: 'User',
      entityId: id,
      before: { status: before.status },
      after: { status: updated.status, reason: body.reason },
      userId: id,
    });
    return updated;
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post(':id/trade-control')
  async control(
    @Param('id') id: string,
    @Body(zod(tradeControlSchema)) body: Record<string, unknown>,
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    const before = await this.prisma.tradeControl.findUnique({ where: { userId: id } });
    const updated = await this.prisma.tradeControl.upsert({
      where: { userId: id },
      create: { userId: id, updatedById: admin.id, ...(body as object) } as never,
      update: { updatedById: admin.id, ...(body as object) } as never,
    });
    // Every rig switch lands in the per-user override trail the admin trade
    // control panel reads, so changes are attributable and replayable.
    await this.prisma.tradeOverride.create({
      data: {
        userId: id,
        entity: 'TradeControl',
        entityId: updated.id,
        action: 'control.update',
        before: before as never,
        after: updated as never,
        actorId: admin.id,
      },
    });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'user.tradeControl',
      entity: 'User',
      entityId: id,
      before,
      after: updated,
      userId: id,
    });
    return updated;
  }

  @Roles('SUPERADMIN', 'ADMIN', 'COMPLIANCE', 'SUPPORT')
  @Post(':id/logout')
  async forceLogout(@Param('id') id: string, @CurrentAdmin() admin: AuthAdmin) {
    await this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'user.forceLogout',
      entity: 'User',
      entityId: id,
      userId: id,
    });
    return { ok: true };
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post(':id/reset-2fa')
  async reset2fa(@Param('id') id: string, @CurrentAdmin() admin: AuthAdmin) {
    await this.prisma.user.update({ where: { id }, data: { twoFactorEnabled: false, twoFactorSecret: null } });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'user.reset2fa',
      entity: 'User',
      entityId: id,
      userId: id,
    });
    return { ok: true };
  }

  @Roles('SUPERADMIN', 'ADMIN', 'COMPLIANCE')
  @Post(':id/tier')
  async tier(@Param('id') id: string, @Body('tier') tier: number) {
    return this.prisma.user.update({ where: { id }, data: { kycTier: tier } });
  }

  @Post(':id/notes')
  async note(@Param('id') id: string, @Body(zod(adminNoteSchema)) body: { body: string }, @CurrentAdmin() admin: AuthAdmin) {
    return this.prisma.userNote.create({ data: { userId: id, body: body.body, authorId: admin.id } });
  }

  @Post(':id/tags')
  async tag(@Param('id') id: string, @Body(zod(tagSchema)) body: { tag: string }) {
    await this.prisma.userTag.upsert({
      where: { userId_tag: { userId: id, tag: body.tag } },
      create: { userId: id, tag: body.tag },
      update: {},
    });
    return this.prisma.userTag.findMany({ where: { userId: id } });
  }

  @Post(':id/message')
  async message(
    @Param('id') id: string,
    @Body(zod(messageSchema)) body: { channel: 'IN_APP' | 'EMAIL'; subject?: string; body: string },
  ) {
    const user = await this.admin.requireUser(id);
    await this.prisma.notification.create({
      data: { userId: id, kind: 'SYSTEM', title: body.subject ?? 'Message from support', body: body.body },
    });
    if (body.channel === 'EMAIL') await this.mailer.send('ADMIN_MESSAGE', user.email, { body: body.body });
    return { ok: true };
  }

  @Get(':id/audit')
  auditFor(@Param('id') id: string) {
    return this.audit.list({ entity: 'User', entityId: id, take: 100 });
  }
}

