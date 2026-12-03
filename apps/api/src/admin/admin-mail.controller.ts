import { Controller, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard, CurrentAdmin, Roles, type AuthAdmin } from '../common/auth.guard';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { InboundMailService } from '../support/inbound-mail.service';

/**
 * The inbound mailbox, for mail that could not be filed against a trader.
 *
 * Mail from a known address joins that trader's support thread and is worked
 * from the Support panel, so it does not appear here. What lands here is
 * everything else: a prospect asking a question before signing up, a trader
 * writing from a second address, or a bounce.
 */
@UseGuards(AdminGuard)
@Controller('admin/mail')
export class AdminMailController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbound: InboundMailService,
    private readonly audit: AuditService,
  ) {}

  @Roles('SUPERADMIN', 'ADMIN', 'SUPPORT', 'COMPLIANCE')
  @Get()
  async list(@Query('scope') scope?: string) {
    const open = scope !== 'all';
    const rows = await this.prisma.inboundEmail.findMany({
      where: open ? { handledAt: null } : {},
      orderBy: { receivedAt: 'desc' },
      take: 100,
      // `raw` and `html` are excluded: the list renders a preview, and a
      // hundred full message bodies in one response is a waste.
      select: {
        id: true,
        fromAddress: true,
        fromName: true,
        toAddress: true,
        subject: true,
        text: true,
        userId: true,
        handledAt: true,
        receivedAt: true,
        user: { select: { email: true } },
      },
    });
    const unhandled = await this.prisma.inboundEmail.count({ where: { handledAt: null } });
    return { items: rows, unhandled };
  }

  @Roles('SUPERADMIN', 'ADMIN', 'SUPPORT', 'COMPLIANCE')
  @Get(':id')
  async detail(@Param('id') id: string) {
    const row = await this.prisma.inboundEmail.findUnique({
      where: { id },
      select: {
        id: true,
        fromAddress: true,
        fromName: true,
        toAddress: true,
        subject: true,
        text: true,
        html: true,
        userId: true,
        handledAt: true,
        receivedAt: true,
        user: { select: { email: true } },
      },
    });
    if (!row) throw new NotFoundException({ code: 'MAIL_NOT_FOUND' });
    return row;
  }

  @Roles('SUPERADMIN', 'ADMIN', 'SUPPORT', 'COMPLIANCE')
  @Post(':id/handled')
  async markHandled(@Param('id') id: string, @CurrentAdmin() admin: AuthAdmin) {
    const row = await this.prisma.inboundEmail.findUnique({ where: { id }, select: { id: true } });
    if (!row) throw new NotFoundException({ code: 'MAIL_NOT_FOUND' });
    await this.prisma.inboundEmail.update({ where: { id }, data: { handledAt: new Date() } });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'mail.markHandled',
      entity: 'InboundEmail',
      entityId: id,
    });
    return { ok: true };
  }

  /** Read the mailbox now rather than waiting for the next scheduled poll. */
  @Roles('SUPERADMIN', 'ADMIN', 'SUPPORT')
  @Post('poll')
  async pollNow() {
    return this.inbound.poll();
  }
}
