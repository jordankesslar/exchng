import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { EventsService } from '../common/events.service';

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
      createdAt: row.createdAt,
      readAt: row.readAt,
    }));
  }

  async post(userId: string, body: string, from: { admin: boolean; name?: string }) {
    const message = await this.prisma.supportMessage.create({
      data: {
        userId,
        body,
        fromAdmin: from.admin,
        authorName: from.name ?? null,
      },
    });

    this.events.publish(`notifications:${userId}`, {
      type: 'support.message',
      id: message.id,
      fromAdmin: message.fromAdmin,
      body: message.body,
      createdAt: message.createdAt.toISOString(),
    });

    return {
      id: message.id,
      fromAdmin: message.fromAdmin,
      authorName: message.authorName,
      body: message.body,
      createdAt: message.createdAt,
      readAt: message.readAt,
    };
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
