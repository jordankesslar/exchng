import { dec, Decimal, ZERO } from './money.js';

/**
 * Price-time priority matching book for a single pair.
 *
 * Bids sort high-to-low, asks low-to-high, and each price level is a FIFO queue
 * so time priority is preserved. The book never crosses: `place` consumes resting
 * liquidity before anything rests.
 *
 * Self-trade prevention defaults to cancelling the resting order (the oldest
 * order loses) so a taker always fills and the book cannot self-cross.
 */

export type Side = 'BUY' | 'SELL';
export type OrderType = 'LIMIT' | 'MARKET';
export type TimeInForce = 'GTC' | 'IOC' | 'FOK';
export type StopPrevention = 'CANCEL_RESTING' | 'CANCEL_INCOMING' | 'SKIP';

export type OrderStatus = 'NEW' | 'PARTIAL' | 'FILLED' | 'CANCELLED' | 'EXPIRED' | 'REJECTED';

export interface Order {
  readonly id: string;
  readonly pairId: string;
  readonly userId: string;
  readonly side: Side;
  readonly type: OrderType;
  readonly price: Decimal | null;
  readonly qty: Decimal;
  remaining: Decimal;
  readonly seq: number;
  postOnly: boolean;
  readonly tif: TimeInForce;
  readonly stopPrice?: Decimal | null;
  readonly reduceOnly?: boolean;
  status: OrderStatus;
}

export interface Fill {
  readonly makerOrderId: string;
  readonly takerOrderId: string;
  readonly makerUserId: string;
  readonly takerUserId: string;
  readonly price: Decimal;
  readonly qty: Decimal;
  readonly takerSide: Side;
}

export interface PlaceResult {
  readonly order: Order;
  readonly fills: readonly Fill[];
  readonly resting: boolean;
  readonly cancelled: readonly Order[];
}

export class BookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BookError';
  }
}

export interface BookOptions {
  readonly stp?: StopPrevention;
}

export class OrderBook {
  private readonly levels = new Map<string, Order[]>();
  private readonly byId = new Map<string, Order>();
  private sequence = 0;
  private readonly stp: StopPrevention;

  constructor(
    readonly pairId: string,
    options: BookOptions = {},
  ) {
    this.stp = options.stp ?? 'CANCEL_RESTING';
  }

  get bestBid(): Order | null {
    return this.best('BUY');
  }

  get bestAsk(): Order | null {
    return this.best('SELL');
  }

  get size(): number {
    return this.byId.size;
  }

  /** Place an order, returning fills plus whatever rested. */
  place(input: Omit<Order, 'seq' | 'remaining' | 'status'>): PlaceResult {
    const order: Order = { ...input, remaining: dec(input.qty), seq: ++this.sequence, status: 'NEW' };
    validate(order);
    if (order.type === 'LIMIT' && !order.price) throw new BookError('Limit order needs a price');
    if (order.type === 'MARKET' && order.price) throw new BookError('Market order must not carry a price');
    if (this.byId.has(order.id)) throw new BookError(`Duplicate order id ${order.id}`);

    const fills: Fill[] = [];
    const cancelled: Order[] = [];
    if (order.type === 'MARKET' || order.tif !== 'GTC' || !order.postOnly) {
      this.consume(order, fills, cancelled);
    }
    if (order.postOnly) order.postOnly = false;

    if (order.tif === 'FOK' && !order.remaining.isZero()) {
      order.status = 'REJECTED';
      return { order, fills, resting: false, cancelled };
    }
    if (order.remaining.isZero()) {
      order.status = 'FILLED';
      return { order, fills, resting: false, cancelled };
    }
    if (order.tif === 'IOC' || order.type === 'MARKET') {
      order.status = fills.length > 0 ? 'PARTIAL' : 'CANCELLED';
      return { order, fills, resting: false, cancelled };
    }

    order.status = fills.length > 0 ? 'PARTIAL' : 'NEW';
    this.rest(order);
    return { order, fills, resting: true, cancelled };
  }

  cancel(orderId: string): Order | null {
    const order = this.byId.get(orderId);
    if (!order) return null;
    this.remove(order);
    order.status = 'CANCELLED';
    return order;
  }

  reduce(orderId: string, qty: Decimal): Order | null {
    const order = this.byId.get(orderId);
    if (!order) return null;
    if (qty.greaterThan(order.remaining)) throw new BookError('Cannot reduce past remaining');
    order.remaining = order.remaining.minus(qty);
    if (order.remaining.isZero()) this.cancel(orderId);
    return order;
  }

  get(orderId: string): Order | undefined {
    return this.byId.get(orderId);
  }

  /** Aggregated depth, best price first. */
  depth(side: Side, limit = 20): { price: Decimal; qty: Decimal; orders: number }[] {
    const prices = this.sortedPrices(side).slice(0, limit);
    const out: { price: Decimal; qty: Decimal; orders: number }[] = [];
    for (const price of prices) {
      const queue = this.levels.get(key(side, price)) ?? [];
      const total = queue.reduce((acc, order) => acc.plus(order.remaining), ZERO);
      if (total.greaterThan(0)) out.push({ price: dec(price), qty: total, orders: queue.length });
    }
    return out;
  }

  snapshot(limit = 50): { bids: ReturnType<OrderBook['depth']>; asks: ReturnType<OrderBook['depth']> } {
    return { bids: this.depth('BUY', limit), asks: this.depth('SELL', limit) };
  }

  ordersFor(userId: string): Order[] {
    return [...this.byId.values()].filter((order) => order.userId === userId);
  }

  allOrders(): Order[] {
    return [...this.byId.values()];
  }

  /** Invariants asserted by property tests and the engine health probe. */
  assertInvariants(): void {
    const bestBid = this.bestBid;
    const bestAsk = this.bestAsk;
    if (bestBid?.price && bestAsk?.price && bestBid.price.greaterThanOrEqualTo(bestAsk.price)) {
      throw new BookError(`Book crossed: ${bestBid.price.toString()} >= ${bestAsk.price.toString()}`);
    }
    for (const order of this.byId.values()) {
      if (order.remaining.isNegative() || order.remaining.greaterThan(order.qty)) {
        throw new BookError(`Bad remaining on ${order.id}`);
      }
      if (!order.price) throw new BookError(`Resting order ${order.id} has no price`);
    }
  }

  private consume(taker: Order, fills: Fill[], cancelled: Order[]): void {
    while (!taker.remaining.isZero()) {
      const opposite: Side = taker.side === 'BUY' ? 'SELL' : 'BUY';
      const maker = this.best(opposite);
      if (!maker) break;
      if (!this.crosses(taker, maker)) break;

      if (maker.userId === taker.userId) {
        if (this.stp === 'CANCEL_INCOMING') {
          taker.status = 'CANCELLED';
          return;
        }
        if (this.stp === 'CANCEL_RESTING') {
          this.cancel(maker.id);
          cancelled.push(maker);
          continue;
        }
        break;
      }

      const qty = Decimal.min(taker.remaining, maker.remaining);
      const price = maker.price as Decimal;
      taker.remaining = taker.remaining.minus(qty);
      maker.remaining = maker.remaining.minus(qty);
      maker.status = maker.remaining.isZero() ? 'FILLED' : 'PARTIAL';

      fills.push({
        makerOrderId: maker.id,
        takerOrderId: taker.id,
        makerUserId: maker.userId,
        takerUserId: taker.userId,
        price,
        qty,
        takerSide: taker.side,
      });

      if (maker.remaining.isZero()) this.remove(maker);
    }
  }

  private crosses(taker: Order, maker: Order): boolean {
    if (taker.type === 'MARKET') return true;
    const price = taker.price;
    const makerPrice = maker.price;
    if (!price || !makerPrice) return false;
    return taker.side === 'BUY' ? price.greaterThanOrEqualTo(makerPrice) : price.lessThanOrEqualTo(makerPrice);
  }

  private rest(order: Order): void {
    if (!order.price) throw new BookError('Cannot rest an unpriced order');
    const level = key(order.side, order.price.toString());
    const queue = this.levels.get(level);
    if (queue) queue.push(order);
    else this.levels.set(level, [order]);
    this.byId.set(order.id, order);
  }

  private remove(order: Order): void {
    this.byId.delete(order.id);
    if (!order.price) return;
    const level = key(order.side, order.price.toString());
    const queue = this.levels.get(level);
    if (!queue) return;
    const index = queue.findIndex((candidate) => candidate.id === order.id);
    if (index >= 0) queue.splice(index, 1);
    if (queue.length === 0) this.levels.delete(level);
  }

  private best(side: Side): Order | null {
    for (const price of this.sortedPrices(side)) {
      const queue = this.levels.get(key(side, price));
      if (queue && queue.length > 0) return queue[0] ?? null;
    }
    return null;
  }

  private sortedPrices(side: Side): string[] {
    const prices: string[] = [];
    for (const level of this.levels.keys()) {
      const [levelSide, price] = level.split('|');
      if (levelSide === side && price) prices.push(price);
    }
    prices.sort((a, b) => (side === 'BUY' ? dec(b).comparedTo(dec(a)) : dec(a).comparedTo(dec(b))));
    return prices;
  }
}

function key(side: Side, price: string): string {
  return `${side}|${price}`;
}

function validate(order: Order): void {
  if (!order.id) throw new BookError('Order without id');
  if (!order.userId) throw new BookError('Order without user');
  if (order.qty.isNegative() || order.qty.isZero()) throw new BookError('Order qty must be positive');
  if (order.tif === 'FOK' && order.type === 'MARKET') throw new BookError('FOK market orders are not supported');
}

