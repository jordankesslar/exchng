import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { computeFee, dec, OrderBook, resolveFeeRate, type Side } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { PriceService } from '../price/price.service';
import { LedgerService } from '../ledger/ledger.service';
import { EventsService } from '../common/events.service';

type PairRow = {
  id: string;
  baseCoinId: string;
  quoteCoinId: string;
  spreadBps: number;
  priceDecimals: number;
  baseCoin: { id: string; symbol: string };
  quoteCoin: { id: string; symbol: string; decimals: number };
};

/** Spot matching: price-time priority, house liquidity for market orders. */
@Injectable()
export class SpotService {
  private readonly books = new Map<string, OrderBook>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
    private readonly ledger: LedgerService,
    private readonly events: EventsService,
  ) {}

  private book(pairId: string): OrderBook {
    let book = this.books.get(pairId);
    if (!book) {
      book = new OrderBook(pairId);
      this.books.set(pairId, book);
    }
    return book;
  }

  async place(
    userId: string,
    user: { vipLevel: number },
    input: {
      pairId: string;
      side: Side;
      type: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'STOP_MARKET';
      qty: string;
      price?: string;
      postOnly: boolean;
      tif: 'GTC' | 'IOC' | 'FOK';
      clientOrderId?: string;
    },
  ) {
    const pair = (await this.prisma.pair.findUnique({
      where: { id: input.pairId },
      include: { baseCoin: true, quoteCoin: true },
    })) as PairRow | null;
    if (!pair) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });
    if (!pair.baseCoin || !pair.quoteCoin) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });

    const qty = dec(input.qty);
    const mark = await this.prices.pairPrice(pair.id);
    if (!mark) throw new BadRequestException({ code: 'PRICE_UNAVAILABLE' });
    const isMarket = input.type === 'MARKET' || input.type === 'STOP_MARKET';
    const price = isMarket ? mark.price : dec(input.price ?? mark.price.toString());

    const rate = resolveFeeRate(user.vipLevel, null);
    const notional = price.mul(qty);
    const fee = computeFee(notional, rate.takerBps, 8);
    const lockAsset = input.side === 'BUY' ? pair.quoteCoin : pair.baseCoin;
    const lockAmount = input.side === 'BUY' ? notional.plus(fee) : qty;
    await this.lock(userId, lockAsset.id, lockAsset.symbol, lockAmount);

    const order = await this.prisma.order.create({
      data: {
        userId,
        pairId: pair.id,
        clientOrderId: input.clientOrderId,
        side: input.side,
        type: isMarket ? 'MARKET' : 'LIMIT',
        tif: input.tif,
        price: isMarket ? null : price.toFixed(18),
        qty: qty.toFixed(18),
        postOnly: input.postOnly,
        lockedAsset: lockAsset.symbol,
        lockedAmount: lockAmount.toFixed(18),
      },
    });

    if (isMarket) {
      await this.marketFill(order.id, userId, input.side, qty, price, pair, rate.takerBps);
      return this.viewOrder(order.id);
    }

    const result = this.book(pair.id).place({
      id: order.id,
      pairId: pair.id,
      userId,
      side: input.side,
      type: 'LIMIT',
      price,
      qty,
      postOnly: input.postOnly,
      tif: input.tif,
    });

    for (const fill of result.fills) {
      const notionalFill = fill.price.mul(fill.qty);
      await this.settle(
        fill.takerUserId,
        fill.takerSide,
        pair,
        fill.qty,
        fill.price,
        computeFee(notionalFill, rate.takerBps, 8),
        fill.takerOrderId,
        fill.makerUserId,
        computeFee(notionalFill, rate.makerBps, 8),
        fill.makerOrderId,
      );
    }
    if (result.resting) this.events.publish(`book:${pair.id}`, { type: 'update', pairId: pair.id });
    return this.viewOrder(order.id);
  }

  private async marketFill(
    orderId: string,
    userId: string,
    side: Side,
    qty: ReturnType<typeof dec>,
    price: ReturnType<typeof dec>,
    pair: PairRow,
    takerBps: ReturnType<typeof dec>,
  ) {
    const half = dec(pair.spreadBps).div(2).div(10_000);
    const execPrice = (side === 'BUY' ? price.mul(half.plus(1)) : price.mul(dec(1).minus(half))).toDecimalPlaces(
      pair.priceDecimals,
      1,
    );
    const fee = computeFee(execPrice.mul(qty), takerBps, 8);
    await this.settle(userId, side, pair, qty, execPrice, fee, orderId);
    await this.prisma.order.update({
      where: { id: orderId },
      data: { status: 'FILLED', filledQty: qty.toFixed(18), avgPrice: execPrice.toFixed(18) },
    });
    this.events.publish(`trades:${pair.id}`, { type: 'trade', price: execPrice.toFixed(), qty: qty.toFixed() });
  }

  /**
   * Settle a fill. One journal keeps both asset legs balanced: quote moves the
   * payer to the receiver, base moves the other way, fees go to the fee account.
   */
  private async settle(
    takerId: string,
    takerSide: Side,
    pair: PairRow,
    qty: ReturnType<typeof dec>,
    price: ReturnType<typeof dec>,
    takerFee: ReturnType<typeof dec>,
    takerOrderId: string,
    makerId?: string,
    makerFee?: ReturnType<typeof dec>,
    makerOrderId?: string,
  ) {
    const buyerId = takerSide === 'BUY' ? takerId : makerId ?? null;
    const sellerId = takerSide === 'BUY' ? makerId ?? null : takerId;
    const base = pair.baseCoin.symbol;
    const quote = pair.quoteCoin.symbol;
    const notional = price.mul(qty);

    const buyerQuote = await this.ledger.ensureAccount(pair.quoteCoinId, 'AVAILABLE', buyerId);
    const sellerQuote = await this.ledger.ensureAccount(pair.quoteCoinId, 'AVAILABLE', sellerId);
    const buyerBase = await this.ledger.ensureAccount(pair.baseCoinId, 'AVAILABLE', buyerId);
    const sellerBase = await this.ledger.ensureAccount(pair.baseCoinId, 'AVAILABLE', sellerId);

    const buyFee = takerSide === 'BUY' ? takerFee : makerFee ?? dec(0);
    const sellFee = takerSide === 'SELL' ? takerFee : makerFee ?? dec(0);

    const result = await this.ledger.post({
      kind: 'TRADE',
      ref: `fill:${takerOrderId}:${makerOrderId ?? 'house'}`,
      idempotency: `fill:${takerOrderId}:${makerOrderId ?? 'house'}`,
      userId: takerId,
      memo: `Spot ${takerSide}`,
      lines: [
        { accountId: buyerQuote.id, asset: quote, side: 'CREDIT', amount: notional.plus(buyFee) },
        { accountId: sellerQuote.id, asset: quote, side: 'DEBIT', amount: notional.minus(sellFee) },
        { accountId: buyerBase.id, asset: base, side: 'DEBIT', amount: qty },
        { accountId: sellerBase.id, asset: base, side: 'CREDIT', amount: qty },
      ],
    });

    await this.prisma.fill.create({
      data: {
        pairId: pair.id,
        makerOrderId: makerOrderId ?? takerOrderId,
        takerOrderId,
        makerUserId: makerId ?? takerId,
        takerUserId: takerId,
        price: price.toFixed(18),
        qty: qty.toFixed(18),
        notional: notional.toFixed(18),
        makerFee: (makerFee ?? dec(0)).toFixed(18),
        takerFee: takerFee.toFixed(18),
        feeAsset: quote,
        journalId: result.journal.id,
      },
    });
    await this.prisma.order.updateMany({
      where: makerOrderId ? { id: { in: [makerOrderId, takerOrderId] } } : { id: takerOrderId },
      data: { filledQty: { increment: qty.toFixed(18) } },
    });
    this.events.publish(`book:${pair.id}`, { type: 'update', pairId: pair.id });
    return result;
  }

  private async lock(userId: string, coinId: string, asset: string, amount: ReturnType<typeof dec>) {
    const available = await this.ledger.ensureAccount(coinId, 'AVAILABLE', userId);
    const balance = dec(available.balance.toString());
    if (balance.lessThan(amount)) throw new BadRequestException({ code: 'INSUFFICIENT_FUNDS' });
    const locked = await this.ledger.ensureAccount(coinId, 'LOCKED', userId);
    await this.ledger.post({
      kind: 'TRANSFER',
      ref: `lock:${userId}:${asset}:${randomKey()}`,
      idempotency: `lock:${userId}:${asset}:${randomKey()}`,
      userId,
      memo: 'Order lock',
      lines: [
        { accountId: available.id, asset, side: 'CREDIT', amount },
        { accountId: locked.id, asset, side: 'DEBIT', amount },
      ],
    });
  }

  private async release(userId: string, coinId: string, asset: string, amount: ReturnType<typeof dec>) {
    const available = await this.ledger.ensureAccount(coinId, 'AVAILABLE', userId);
    const locked = await this.ledger.ensureAccount(coinId, 'LOCKED', userId);
    await this.ledger.post({
      kind: 'TRANSFER',
      ref: `unlock:${userId}:${asset}:${randomKey()}`,
      idempotency: `unlock:${userId}:${asset}:${randomKey()}`,
      userId,
      memo: 'Order unlock',
      lines: [
        { accountId: locked.id, asset, side: 'CREDIT', amount },
        { accountId: available.id, asset, side: 'DEBIT', amount },
      ],
    });
  }

  async cancel(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND' });
    if (order.userId !== userId) throw new BadRequestException({ code: 'NOT_OWNER' });
    if (!['NEW', 'PARTIAL'].includes(order.status)) throw new BadRequestException({ code: 'NOT_OPEN' });

    this.book(order.pairId).cancel(orderId);
    const remaining = dec(order.qty.toString()).minus(order.filledQty.toString());
    if (order.lockedAsset) {
      const coin = await this.prisma.coin.findUnique({ where: { symbol: order.lockedAsset } });
      if (coin) {
        const refund =
          order.side === 'BUY' ? remaining.mul(dec(order.price?.toString() ?? '0')) : remaining;
        if (refund.greaterThan(0)) await this.release(userId, coin.id, coin.symbol, refund);
      }
    }
    await this.prisma.order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } });
    return { ok: true };
  }

  viewOrder(orderId: string) {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      include: { pair: { select: { symbol: true, priceDecimals: true, qtyDecimals: true } } },
    });
  }

  openOrders(userId: string, pairId?: string) {
    return this.prisma.order.findMany({
      where: { userId, status: { in: ['NEW', 'PARTIAL'] }, ...(pairId ? { pairId } : {}) },
      include: { pair: { select: { symbol: true, priceDecimals: true, qtyDecimals: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  orderHistory(userId: string, take = 50) {
    return this.prisma.order.findMany({
      where: { userId, status: { in: ['FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED'] } },
      include: { pair: { select: { symbol: true, priceDecimals: true, qtyDecimals: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  tradeHistory(userId: string, take = 50) {
    return this.prisma.fill.findMany({
      where: { OR: [{ makerUserId: userId }, { takerUserId: userId }] },
      include: { pair: { select: { symbol: true, priceDecimals: true, qtyDecimals: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }
}

function randomKey(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}


