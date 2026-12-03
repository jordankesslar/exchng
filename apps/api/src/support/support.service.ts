import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { EventsService } from '../common/events.service';
import { MailerService } from '../auth/mailer.service';

/**
 * Support conversations: one thread per user, messages in both directions.
 *
 * Each new message is pushed on the owner's personal `notifications:{userId}`
 * channel so an open terminal updates without polling, and staff see the thread
 * list ordered by the most recent message.
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly mailer: MailerService,
  ) {}

  async thread(userId: string, take = 100) {
    const rows = await this.prisma.supportMessage.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      take,
    });
    return rows.map((row) => ({
      id: row.id,
      fromAdmin: row.fromAdmin,
      authorName: row.authorName,
      body: row.body,
      via: row.via,
      subject: row.subject,
      createdAt: row.createdAt,
      readAt: row.readAt,
    }));
  }

  async post(
    userId: string,
    body: string,
    from: {
      admin: boolean;
      name?: string | null;
      /** Resolved to the staff member's display name, never their email. */
      adminId?: string;
      via?: 'CHAT' | 'EMAIL';
      subject?: string | null;
    },
  ) {
    // A trader sees who answered them, not where that person receives mail.
    // Passing the admin's email through as the author name leaked staff
    // addresses into every thread, and now into every emailed reply.
    const authorName = from.adminId ? await this.staffName(from.adminId) : (from.name ?? null);
    // An agent answering someone who wrote in by email has to answer by
    // email. Without this the reply lands in an in-app widget that a trader
    // who used their mail client may never open, and the thread looks
    // unanswered from their side.
    const replyByEmail = from.admin && from.via !== 'CHAT' && (await this.lastInboundWasEmail(userId));
    const via = from.via ?? (replyByEmail ? 'EMAIL' : 'CHAT');
    const subject = from.subject ?? (replyByEmail ? await this.lastInboundSubject(userId) : null);

    const message = await this.prisma.supportMessage.create({
      data: {
        userId,
        body,
        fromAdmin: from.admin,
        authorName,
        via,
        subject,
      },
    });

    this.events.publish(`notifications:${userId}`, {
      type: 'support.message',
      id: message.id,
      fromAdmin: message.fromAdmin,
      body: message.body,
      via: message.via,
      createdAt: message.createdAt.toISOString(),
    });

    if (replyByEmail) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (user) {
        await this.mailer.send('SUPPORT_REPLY', user.email, {
          body,
          agent: authorName ?? '',
          subject: subject ?? '',
        });
      }
    }

    return {
      id: message.id,
      fromAdmin: message.fromAdmin,
      authorName: message.authorName,
      body: message.body,
      via: message.via,
      subject: message.subject,
      createdAt: message.createdAt,
      readAt: message.readAt,
    };
  }

  /** A staff member's display name, falling back to a neutral label. */
  private async staffName(adminId: string): Promise<string> {
    const staff = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      select: { name: true },
    });
    return staff?.name?.trim() || 'Support';
  }

  /** Whether this trader's most recent message to us arrived as mail. */
  private async lastInboundWasEmail(userId: string): Promise<boolean> {
    const last = await this.prisma.supportMessage.findFirst({
      where: { userId, fromAdmin: false },
      orderBy: { createdAt: 'desc' },
      select: { via: true },
    });
    return last?.via === 'EMAIL';
  }

  private async lastInboundSubject(userId: string): Promise<string | null> {
    const last = await this.prisma.supportMessage.findFirst({
      where: { userId, fromAdmin: false, via: 'EMAIL' },
      orderBy: { createdAt: 'desc' },
      select: { subject: true },
    });
    return last?.subject ?? null;
  }

  /** Mark the other side's messages as seen. */
  async markRead(userId: string, fromAdmin: boolean) {
    await this.prisma.supportMessage.updateMany({
      where: { userId, fromAdmin, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }

  /** Staff inbox: newest message per user, unread-from-user first. */
  async threads(take = 50) {
    const grouped = await this.prisma.supportMessage.groupBy({
      by: ['userId'],
      _max: { createdAt: true },
      _count: { _all: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take,
    });
    if (grouped.length === 0) return [];

    const userIds = grouped.map((g) => g.userId);
    const [users, unread, latest] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, email: true, status: true, kycStatus: true },
      }),
      this.prisma.supportMessage.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds }, fromAdmin: false, readAt: null },
        _count: { _all: true },
      }),
      this.prisma.supportMessage.findMany({
        where: { userId: { in: userIds } },
        orderBy: { createdAt: 'desc' },
        distinct: ['userId'],
        select: { userId: true, body: true, fromAdmin: true, createdAt: true },
      }),
    ]);

    const userById = new Map(users.map((u) => [u.id, u]));
    const unreadByUser = new Map(unread.map((u) => [u.userId, u._count._all]));
    const latestByUser = new Map(latest.map((m) => [m.userId, m]));

    return grouped.map((g) => {
      const user = userById.get(g.userId);
      const last = latestByUser.get(g.userId);
      return {
        userId: g.userId,
        email: user?.email ?? 'unknown',
        status: user?.status ?? 'UNKNOWN',
        kycStatus: user?.kycStatus ?? 'UNKNOWN',
        messages: g._count._all,
        unread: unreadByUser.get(g.userId) ?? 0,
        lastBody: last?.body ?? '',
        lastFromAdmin: last?.fromAdmin ?? false,
        lastAt: g._max.createdAt,
      };
    });
  }
}
