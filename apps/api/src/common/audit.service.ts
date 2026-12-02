import { Injectable } from '@nestjs/common';
import type { Prisma } from '@exchange/db';
import { PrismaService } from './prisma.service';

export interface AuditInput {
  actorType: 'ADMIN' | 'USER' | 'SYSTEM';
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  userAgent?: string;
  userId?: string | null;
}

/**
 * Append-only audit trail. Every admin mutation and every override lands here
 * with actor, IP and a before/after snapshot so disputes are resolvable.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorType: input.actorType,
        actorId: input.actorId ?? null,
        actorEmail: input.actorEmail ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        before: (input.before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (input.after ?? undefined) as Prisma.InputJsonValue | undefined,
        ip: input.ip,
        userAgent: input.userAgent,
        userId: input.userId ?? null,
      },
    });
  }

  list(filters: { entity?: string; entityId?: string; actorId?: string; take?: number }) {
    return this.prisma.auditLog.findMany({
      where: {
        entity: filters.entity,
        entityId: filters.entityId,
        actorId: filters.actorId,
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filters.take ?? 100, 500),
    });
  }
}
