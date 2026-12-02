import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { dec } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { LedgerService } from '../ledger/ledger.service';

/** Staking products: balance moves to the staked account through the journal. */
@Injectable()
export class StakingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  products() {
    return this.prisma.stakeProduct.findMany({
      where: { enabled: true, visible: true },
      include: { coin: { select: { symbol: true, name: true, decimals: true, logoUrl: true } } },
      orderBy: { aprBps: 'desc' },
    });
  }

  async open(userId: string, input: { productId: string; amount: string; autoCompound: boolean }) {
    const product = await this.prisma.stakeProduct.findUnique({
      where: { id: input.productId },
      include: { coin: true },
    });
    if (!product || !product.enabled) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND' });

    const amount = dec(input.amount);
    if (amount.lessThan(product.minStake.toString())) throw new BadRequestException({ code: 'BELOW_MIN_STAKE' });
    if (amount.greaterThan(product.maxStake.toString())) throw new BadRequestException({ code: 'ABOVE_MAX_STAKE' });

    const active = await this.prisma.stake.aggregate({
      where: { productId: product.id, status: 'ACTIVE' },
      _sum: { amount: true },
    });
    const used = dec(active._sum.amount?.toString() ?? '0');
    if (used.plus(amount).greaterThan(product.capacity.toString())) {
      throw new BadRequestException({ code: 'CAPACITY_EXCEEDED' });
    }

    const available = await this.ledger.available(userId, product.coinId);
    if (available.lessThan(amount)) throw new BadRequestException({ code: 'INSUFFICIENT_FUNDS' });

    const from = await this.ledger.ensureAccount(product.coinId, 'AVAILABLE', userId);
    const to = await this.ledger.ensureAccount(product.coinId, 'STAKED', userId);
    const stake = await this.prisma.stake.create({
      data: {
        userId,
        productId: product.id,
        amount: amount.toFixed(18),
        aprBps: product.aprBps,
        autoCompound: input.autoCompound && product.autoCompound,
        unlocksAt: new Date(Date.now() + Math.max(product.lockDays, 1) * 86_400_000),
      },
    });
    await this.ledger.post({
      kind: 'STAKING_LOCK',
      ref: `stake:${stake.id}`,
      idempotency: `stake-lock:${stake.id}`,
      userId,
      memo: `Stake ${product.coin.symbol}`,
      lines: [
        { accountId: from.id, asset: product.coin.symbol, side: 'CREDIT', amount },
        { accountId: to.id, asset: product.coin.symbol, side: 'DEBIT', amount },
      ],
    });
    return stake;
  }

  async active(userId: string) {
    const rows = await this.prisma.stake.findMany({
      where: { userId, status: 'ACTIVE' },
      include: { product: { include: { coin: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      label: row.product.label,
      asset: row.product.coin.symbol,
      amount: row.amount.toFixed(),
      aprBps: row.aprBps,
      accrued: this.accrued(row).toFixed(8),
      claimed: row.claimed.toFixed(),
      // The earn screen charts the accrual curve, which needs both ends of the
      // term, not just the far one. Everything between them is derivable from
      // the amount and the rate, so no history table is involved.
      startedAt: row.createdAt,
      unlocksAt: row.unlocksAt,
      lockDays: row.product.lockDays,
      earlyPenaltyBps: row.product.earlyPenaltyBps,
      autoCompound: row.autoCompound,
    }));
  }

  /** Per-second accrual, computed on read. */
  accrued(row: { amount: unknown; aprBps: number; lastAccrualAt: Date; accrued: unknown }) {
    const elapsed = Math.max(0, Date.now() - row.lastAccrualAt.getTime()) / 1000;
    const rate = dec(row.aprBps).div(10_000).div(31_536_000);
    return dec(String(row.accrued)).plus(dec(String(row.amount)).mul(rate).mul(elapsed));
  }

  async redeem(userId: string, stakeId: string, force = false) {
    const stake = await this.prisma.stake.findUnique({
      where: { id: stakeId },
      include: { product: { include: { coin: true } } },
    });
    if (!stake || stake.userId !== userId) throw new NotFoundException({ code: 'STAKE_NOT_FOUND' });
    if (stake.status !== 'ACTIVE') throw new BadRequestException({ code: 'NOT_ACTIVE' });

    const early = stake.unlocksAt > new Date();
    if (early && !force && stake.product.lockDays > 0) throw new BadRequestException({ code: 'LOCKED' });

    const amount = dec(stake.amount.toString());
    const penalty = early ? amount.mul(stake.product.earlyPenaltyBps).div(10_000) : dec(0);
    const returned = amount.minus(penalty);
    const asset = stake.product.coin.symbol;

    const from = await this.ledger.ensureAccount(stake.product.coinId, 'STAKED', userId);
    const to = await this.ledger.ensureAccount(stake.product.coinId, 'AVAILABLE', userId);
    const house = await this.ledger.ensureAccount(stake.product.coinId, 'HOUSE', null);
    await this.ledger.post({
      kind: 'STAKING_UNLOCK',
      ref: `unstake:${stake.id}`,
      idempotency: `unstake:${stake.id}`,
      userId,
      memo: `Unstake ${asset}`,
      lines: penalty.greaterThan(0)
        ? [
            { accountId: from.id, asset, side: 'CREDIT', amount },
            { accountId: to.id, asset, side: 'DEBIT', amount: returned },
            { accountId: house.id, asset, side: 'DEBIT', amount: penalty },
          ]
        : [
            { accountId: from.id, asset, side: 'CREDIT', amount },
            { accountId: to.id, asset, side: 'DEBIT', amount },
          ],
    });

    return this.prisma.stake.update({
      where: { id: stake.id },
      data: { status: early && force ? 'FORCE_UNSTAKED' : 'REDEEMED', lastAccrualAt: new Date() },
    });
  }
}
