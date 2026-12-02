import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { EventsService } from '../common/events.service';

export type NotificationKind =
  | 'SYSTEM'
  | 'TRADE'
  | 'KYC'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'SECURITY'
  | 'STAKING';

export type Audience = 'ALL' | 'ACTIVE' | 'KYC_VERIFIED' | 'UNVERIFIED' | 'USER';

export interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

/**
 * Trader notifications.
 *
 * Rows live in the database so the bell is correct after a reload, and every
 * write also pushes a frame on the owner's private `notifications:{userId}`
 * channel so an open tab updates without polling. The two paths carry the same
 * payload, which is why the bell never has to reconcile them.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  private shape(row: {
    id: string;
    kind: string;
    title: string;
    body: string;
    readAt: Date | null;
    createdAt: Date;
  }): NotificationRow {
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(userId: string, take = 50): Promise<{ items: NotificationRow[]; unread: number }> {
    const [rows, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(take, 1), 200),
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { items: rows.map((r) => this.shape(r)), unread };
  }

  async markRead(userId: string, ids: string[]): Promise<{ unread: number }> {
    if (ids.length > 0) {
      await this.prisma.notification.updateMany({
        where: { userId, id: { in: ids }, readAt: null },
        data: { readAt: new Date() },
      });
    }
    return { unread: await this.prisma.notification.count({ where: { userId, readAt: null } }) };
  }

  async markAllRead(userId: string): Promise<{ unread: number }> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { unread: 0 };
  }

  async remove(userId: string, id: string): Promise<{ unread: number }> {
    await this.prisma.notification.deleteMany({ where: { userId, id } });
    return { unread: await this.prisma.notification.count({ where: { userId, readAt: null } }) };
  }

  /** One notification for one trader, pushed live as well as stored. */
  async send(
    userId: string,
    input: { kind: NotificationKind; title: string; body: string },
  ): Promise<NotificationRow> {
    const row = await this.prisma.notification.create({
      data: { userId, kind: input.kind, title: input.title, body: input.body },
    });
    const shaped = this.shape(row);
    this.events.publish(`notifications:${userId}`, { type: 'notification.new', item: shaped });
    return shaped;
  }

  private audienceWhere(audience: Audience): Record<string, unknown> {
    switch (audience) {
      case 'ACTIVE':
        return { status: 'ACTIVE' };
      case 'KYC_VERIFIED':
        return { kycStatus: 'APPROVED' };
      case 'UNVERIFIED':
        return { kycStatus: { not: 'APPROVED' } };
      default:
        return {};
    }
  }

  /** How many traders a broadcast would reach, so staff can see before sending. */
  reach(audience: Audience): Promise<number> {
    return this.prisma.user.count({ where: this.audienceWhere(audience) });
  }

  /**
   * Fan a message out to a whole audience.
   *
   * Recipients are read in pages and written with `createMany`, so a venue with
   * a large user table does not hold one enormous transaction open. Each page
   * is pushed live too, which is the only part that costs per recipient.
   */
  async broadcast(input: {
    audience: Audience;
    kind: NotificationKind;
    title: string;
    body: string;
  }): Promise<{ sent: number }> {
    const where = this.audienceWhere(input.audience);
    let cursor: string | undefined;
    let sent = 0;

    for (;;) {
      const page = await this.prisma.user.findMany({
        where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 500,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (page.length === 0) break;

      await this.prisma.notification.createMany({
        data: page.map((u) => ({
          userId: u.id,
          kind: input.kind,
          title: input.title,
          body: input.body,
        })),
      });

      for (const u of page) {
        this.events.publish(`notifications:${u.id}`, {
          type: 'notification.new',
          item: {
            id: '',
            kind: input.kind,
            title: input.title,
            body: input.body,
            readAt: null,
            createdAt: new Date().toISOString(),
          },
        });
      }

      sent += page.length;
      cursor = page[page.length - 1]?.id;
      if (page.length < 500) break;
    }

    return { sent };
  }

  /** Recent notifications across every trader, for the staff feed. */
  async recent(take = 50) {
    const rows = await this.prisma.notification.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(take, 1), 200),
      include: { user: { select: { email: true } } },
    });
    return rows.map((r) => ({
      ...this.shape(r),
      email: r.user.email,
    }));
  }
}
