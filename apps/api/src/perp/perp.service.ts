import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { computeFee, dec, initialMargin, liquidationPrice, unrealizedPnl } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { PriceService } from '../price/price.service';
import { LedgerService } from '../ledger/ledger.service';
import { EventsService } from '../common/events.service';

/** Perpetual positions with isolated margin, PnL and liquidation. */
@Injectable()
export class PerpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
    private readonly ledger: LedgerService,
    private readonly events: EventsService,
  ) {}

  async open(
    userId: string,
    input: {
      pairId: string;
      side: 'BUY' | 'SELL';
      leverage: number;
      qty: string;
      marginMode: 'ISOLATED' | 'CROSS';
      takeProfit?: string;
      stopLoss?: string;
    },
  ) {
    const pair = await this.prisma.pair.findUnique({ where: { id: input.pairId }, include: { quoteCoin: true } });
    if (!pair) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });
    if (!pair.perpEnabled || pair.maintenance) throw new BadRequestException({ code: 'PAIR_HALTED' });
    if (input.leverage > pair.maxLeverage) {
      throw new BadRequestException({ code: 'LEVERAGE_TOO_HIGH', max: pair.maxLeverage });
    }

    const mark = await this.prices.pairPrice(pair.id);
    if (!mark) throw new BadRequestException({ code: 'PRICE_UNAVAILABLE' });
    const qty = dec(input.qty);
    const leverage = dec(input.leverage);
    const margin = initialMargin({ entryPrice: mark.price, qty, leverage });

    const available = await this.ledger.available(userId, pair.quoteCoinId);
    if (available.lessThan(margin)) throw new BadRequestException({ code: 'INSUFFICIENT_MARGIN' });

    const side = input.side === 'BUY' ? 'LONG' : 'SHORT';
    const liq = liquidationPrice({ side: input.side, entryPrice: mark.price, qty, leverage });

    const position = await this.prisma.position.create({
      data: {
        userId,
        pairId: pair.id,
        side,
        marginMode: input.marginMode,
        leverage: leverage.toFixed(2),
        qty: qty.toFixed(18),
        entryPrice: mark.price.toFixed(18),
        margin: margin.toFixed(18),
        liquidationPrice: liq.toFixed(18),
        takeProfit: input.takeProfit,
        stopLoss: input.stopLoss,
      },
    });

    const from = await this.ledger.ensureAccount(pair.quoteCoinId, 'AVAILABLE', userId);
    const to = await this.ledger.ensureAccount(pair.quoteCoinId, 'LOCKED', userId);
    await this.ledger.post({
      kind: 'TRANSFER',
      ref: `perp-margin:${position.id}`,
      idempotency: `perp-margin:${position.id}`,
      userId,
      memo: 'Perp margin',
      lines: [
        { accountId: from.id, asset: pair.quoteCoin.symbol, side: 'CREDIT', amount: margin },
        { accountId: to.id, asset: pair.quoteCoin.symbol, side: 'DEBIT', amount: margin },
      ],
    });

    this.events.publish(`positions:${userId}`, { type: 'perp.opened', positionId: position.id });
    return position;
  }

  async close(positionId: string, actorId: string, atPrice?: string, actor: 'USER' | 'ADMIN' = 'USER') {
    const position = await this.prisma.position.findUnique({
      where: { id: positionId },
      include: { pair: { include: { quoteCoin: true } } },
    });
    if (!position) throw new NotFoundException({ code: 'POSITION_NOT_FOUND' });
    if (actor === 'USER' && position.userId !== actorId) throw new BadRequestException({ code: 'NOT_OWNER' });
    if (position.status !== 'OPEN') throw new BadRequestException({ code: 'ALREADY_CLOSED' });

    const mark = atPrice ? dec(atPrice) : (await this.prices.pairPrice(position.pairId))?.price;
    if (!mark) throw new BadRequestException({ code: 'PRICE_UNAVAILABLE' });

    const qty = dec(position.qty.toString());
    const entry = dec(position.entryPrice.toString());
    const margin = dec(position.margin.toString());
    const pnl = unrealizedPnl(position.side === 'LONG' ? 'BUY' : 'SELL', entry, mark, qty);
    const fee = computeFee(mark.mul(qty), dec(5), position.pair.quoteCoin.decimals);
    const asset = position.pair.quoteCoin.symbol;

    const locked = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'LOCKED', position.userId);
    const available = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'AVAILABLE', position.userId);
    const house = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'HOUSE', null);
    const feeAccount = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'FEE', null);

    // Margin returns to available, PnL settles against the house, fee to fees.
    const lines = [
      { accountId: locked.id, asset, side: 'CREDIT' as const, amount: margin },
      { accountId: available.id, asset, side: 'DEBIT' as const, amount: margin.plus(pnl).minus(fee) },
      { accountId: house.id, asset, side: 'CREDIT' as const, amount: pnl },
    ];
    if (fee.greaterThan(0)) lines.push({ accountId: feeAccount.id, asset, side: 'DEBIT' as const, amount: fee });

    await this.ledger.post({
      kind: 'TRADE',
      ref: `perp-close:${position.id}`,
      idempotency: `perp-close:${position.id}`,
      userId: position.userId,
      memo: `Perp close ${position.side}`,
      lines,
    });

    const updated = await this.prisma.position.update({
      where: { id: position.id },
      data: {
        status: 'CLOSED',
        closePrice: mark.toFixed(18),
        realizedPnl: pnl.toFixed(18),
        feePaid: fee.toFixed(18),
        closedAt: new Date(),
      },
    });
    this.events.publish(`positions:${position.userId}`, {
      type: 'perp.closed',
      positionId: position.id,
      pnl: pnl.toFixed(),
    });
    return updated;
  }

  async list(userId: string) {
    const rows = await this.prisma.position.findMany({
      where: { userId, status: 'OPEN' },
      include: { pair: { include: { baseCoin: true, quoteCoin: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const out = [] as Record<string, unknown>[];
    for (const row of rows) {
      const mark = await this.prices.pairPrice(row.pairId);
      const pnl = mark
        ? unrealizedPnl(row.side === 'LONG' ? 'BUY' : 'SELL', dec(row.entryPrice.toString()), mark.price, dec(row.qty.toString()))
        : dec(0);
      const margin = dec(row.margin.toString());
      out.push({
        id: row.id,
        symbol: row.pair.symbol,
        side: row.side,
        leverage: row.leverage.toFixed(),
        qty: row.qty.toFixed(),
        entryPrice: row.entryPrice.toFixed(),
        markPrice: mark?.price.toFixed() ?? null,
        margin: margin.toFixed(),
        pnl: pnl.toFixed(),
        roe: margin.isZero() ? '0' : pnl.div(margin).mul(100).toFixed(2),
        liquidationPrice: row.liquidationPrice?.toFixed() ?? null,
        marginMode: row.marginMode,
        createdAt: row.createdAt,
      });
    }
    return out;
  }

  /**
   * Closed and liquidated positions, newest first.
   *
   * `list` above deliberately returns only open rows, because it recomputes a
   * mark price per row. A settled position has nothing left to recompute: the
   * realised PnL, close price and fees are already on the row, so this read is
   * one query with no price lookups at all.
   */
  async history(userId: string, take = 100) {
    const rows = await this.prisma.position.findMany({
      where: { userId, status: { in: ['CLOSED', 'LIQUIDATED'] } },
      include: { pair: true },
      orderBy: { closedAt: 'desc' },
      take: Math.min(Math.max(take, 1), 200),
    });
    return rows.map((row) => {
      const margin = dec(row.margin.toString());
      const pnl = dec(row.realizedPnl.toString());
      return {
        id: row.id,
        symbol: row.pair.symbol,
        side: row.side,
        leverage: row.leverage.toFixed(),
        qty: row.qty.toFixed(),
        entryPrice: row.entryPrice.toFixed(),
        closePrice: row.closePrice?.toFixed() ?? null,
        margin: margin.toFixed(),
        pnl: pnl.toFixed(),
        roe: margin.isZero() ? '0' : pnl.div(margin).mul(100).toFixed(2),
        fundingPaid: row.fundingPaid.toFixed(),
        feePaid: row.feePaid.toFixed(),
        status: row.status,
        liquidated: row.status === 'LIQUIDATED',
        marginMode: row.marginMode,
        openedAt: row.createdAt,
        closedAt: row.closedAt,
      };
    });
  }

  /** Liquidation sweep: any position past its liquidation price is closed. */
  async sweep(): Promise<number> {
    const rows = await this.prisma.position.findMany({ where: { status: 'OPEN' } });
    let liquidated = 0;
    for (const row of rows) {
      const mark = await this.prices.pairPrice(row.pairId);
      if (!mark || !row.liquidationPrice) continue;
      const liq = dec(row.liquidationPrice.toString());
      const breached = row.side === 'LONG' ? mark.price.lessThanOrEqualTo(liq) : mark.price.greaterThanOrEqualTo(liq);
      if (!breached) continue;
      await this.close(row.id, row.userId, liq.toFixed(), 'ADMIN');
      await this.prisma.position.update({
        where: { id: row.id },
        data: { status: 'LIQUIDATED', adl: true },
      });
      liquidated += 1;
    }
    return liquidated;
  }
}

