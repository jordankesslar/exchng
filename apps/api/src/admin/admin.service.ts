import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { dec, OrderBook } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { LedgerService } from '../ledger/ledger.service';
import { DOCUMENT_SUMMARY } from '../kyc/kyc.service';

/** Admin-only helpers kept out of the request controllers. */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  async dashboard() {
    const since = new Date(Date.now() - 86_400_000);
    const [users, activeUsers, openPositions, pendingKyc, pendingWithdrawals, volume, fees] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { lastLoginAt: { gte: since } } }),
      this.prisma.durationPosition.count({ where: { status: 'OPEN' } }),
      this.prisma.kycApplication.count({ where: { status: { in: ['PENDING', 'IN_REVIEW'] } } }),
      this.prisma.withdrawal.count({ where: { status: { in: ['PENDING', 'EMAIL_CONFIRMED'] } } }),
      this.prisma.fill.aggregate({ where: { createdAt: { gte: since } }, _sum: { notional: true } }),
      this.prisma.fill.aggregate({ where: { createdAt: { gte: since } }, _sum: { takerFee: true, makerFee: true } }),
    ]);

    const exposure = await this.prisma.durationPosition.aggregate({ where: { status: 'OPEN' }, _sum: { stake: true } });
    const drift: { asset: string; total: string; drift: boolean }[] = [];
    for (const coin of await this.prisma.coin.findMany({ select: { symbol: true } })) {
      drift.push(await this.ledger.reconcile(coin.symbol));
    }
    const engines = await this.prisma.engineHeartbeat.findMany();

    return {
      users,
      activeUsers,
      openPositions,
      pendingKyc,
      pendingWithdrawals,
      volume24h: volume._sum.notional?.toFixed() ?? '0',
      revenue24h: dec(fees._sum.takerFee?.toString() ?? '0').plus(fees._sum.makerFee?.toString() ?? '0').toFixed(),
      exposure: exposure._sum.stake?.toFixed() ?? '0',
      drift: drift.filter((row) => row.drift),
      engines: engines.map((row) => ({ engine: row.engine, status: row.status, lagMs: row.lagMs, updatedAt: row.updatedAt })),
    };
  }

  async users(query: {
    q?: string;
    status?: string;
    kycStatus?: string;
    bias?: string;
    page: number;
    pageSize: number;
  }) {
    // kycStatus and bias are part of adminUserListFilters, so the console can
    // pull up a review queue directly. bias lives on the related TradeControl
    // row, where an absent row means NEUTRAL — hence the null branch.
    const where = {
      ...(query.q ? { email: { contains: query.q, mode: 'insensitive' as const } } : {}),
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.kycStatus ? { kycStatus: query.kycStatus as never } : {}),
      ...(query.bias
        ? query.bias === 'NEUTRAL'
          ? { OR: [{ control: { bias: 'NEUTRAL' as never } }, { control: { is: null } }] }
          : { control: { bias: query.bias as never } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { control: true, tags: true },
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      items: items.map((user) => ({
        id: user.id,
        email: user.email,
        status: user.status,
        kycStatus: user.kycStatus,
        kycTier: user.kycTier,
        vipLevel: user.vipLevel,
        bias: user.control?.bias ?? 'NEUTRAL',
        mode: user.control?.mode ?? 'NATURAL',
        createdAt: user.createdAt,
        lastLoginAt: user.lastLoginAt,
        tags: user.tags.map((tag) => tag.tag),
      })),
      meta: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
    };
  }

  async user(userId: string) {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        accounts: { include: { coin: true } },
        control: true,
        tags: true,
        notes: { orderBy: { createdAt: 'desc' } },
        // Document metadata only -- selecting `bytes` here would put every
        // identity photo this user ever uploaded into the user detail payload.
        kyc: { include: { documents: { select: DOCUMENT_SUMMARY } }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!row) throw new NotFoundException({ code: 'USER_NOT_FOUND' });

    const [orders, durations, positions, stakes, ledger, overrides] = await Promise.all([
      this.prisma.order.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.prisma.durationPosition.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20, include: { pair: true } }),
      this.prisma.position.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.prisma.stake.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.ledger.history(userId, 30),
      this.prisma.tradeOverride.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);

    const { passwordHash: _passwordHash, twoFactorSecret: _twoFactorSecret, ...user } = row;
    return {
      user,
      balances: row.accounts.map((account) => ({
        asset: account.coin.symbol,
        type: account.type,
        balance: account.balance.toFixed(),
      })),
      orders,
      durations,
      positions,
      stakes,
      ledger,
      overrides,
    };
  }

  async adjustBalance(
    userId: string,
    input: { asset: string; type: 'AVAILABLE' | 'LOCKED' | 'STAKED'; amount: string; reason: string },
    actor: string,
  ) {
    const coin = await this.prisma.coin.findUnique({ where: { symbol: input.asset } });
    if (!coin) throw new NotFoundException({ code: 'COIN_NOT_FOUND' });
    const amount = dec(input.amount);
    if (amount.isZero()) throw new BadRequestException({ code: 'ZERO_AMOUNT' });
    const target = await this.ledger.ensureAccount(coin.id, input.type, userId);
    const house = await this.ledger.ensureAccount(coin.id, 'HOUSE', null);
    const debitUser = amount.isNegative();

    await this.ledger.post({
      kind: debitUser ? 'ADMIN_DEBIT' : 'ADMIN_CREDIT',
      ref: `admin-adjust:${userId}:${Date.now()}`,
      idempotency: `admin-adjust:${userId}:${Date.now()}`,
      userId,
      memo: `${actor}: ${input.reason}`,
      lines: [
        { accountId: house.id, asset: coin.symbol, side: debitUser ? 'DEBIT' : 'CREDIT', amount: amount.abs() },
        { accountId: target.id, asset: coin.symbol, side: debitUser ? 'CREDIT' : 'DEBIT', amount: amount.abs() },
      ],
    });
    const account = await this.prisma.account.findUnique({ where: { id: target.id } });
    return { asset: coin.symbol, type: input.type, balance: account?.balance.toFixed() ?? '0' };
  }

  async bookSnapshot(pairId: string) {
    const book = new OrderBook(pairId);
    const orders = await this.prisma.order.findMany({
      where: { pairId, status: { in: ['NEW', 'PARTIAL'] } },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    for (const order of orders) {
      if (!order.price) continue;
      book.place({
        id: order.id,
        pairId,
        userId: order.userId,
        side: order.side,
        type: 'LIMIT',
        price: dec(order.price.toString()),
        qty: dec(order.qty.toString()).minus(order.filledQty.toString()),
        postOnly: order.postOnly,
        tif: 'GTC',
      });
    }
    return book.snapshot(20);
  }

  audit(filters: { entity?: string; entityId?: string; take: number }) {
    return this.prisma.auditLog.findMany({
      where: { entity: filters.entity, entityId: filters.entityId },
      orderBy: { createdAt: 'desc' },
      take: filters.take,
    });
  }

  async requireUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new BadRequestException({ code: 'USER_NOT_FOUND' });
    return user;
  }

  /** Reconciliation sweep across every asset, used by the dashboard and ops. */
  async reconcileAll() {
    const results: { asset: string; total: string; drift: boolean }[] = [];
    for (const coin of await this.prisma.coin.findMany({ select: { symbol: true } })) {
      results.push(await this.ledger.reconcile(coin.symbol));
    }
    return results;
  }
}

