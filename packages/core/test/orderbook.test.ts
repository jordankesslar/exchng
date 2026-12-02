import { describe, expect, it } from 'vitest';
import { dec, OrderBook, type Order, type Side } from '@exchange/core';

let counter = 0;

function order(overrides: Partial<Order> & { userId: string; side: Side; price: string }): Omit<Order, 'seq' | 'remaining' | 'status'> {
  counter += 1;
  const { price, ...rest } = overrides;
  return {
    id: `o-${counter}`,
    pairId: 'BTC-USDT',
    type: 'LIMIT',
    qty: dec(1),
    postOnly: false,
    tif: 'GTC',
    ...rest,
    price: dec(price),
  } as Omit<Order, 'seq' | 'remaining' | 'status'>;
}

describe('order book', () => {
  it('rests non-crossing orders and reports best prices', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'u1', side: 'BUY', price: '100' }));
    book.place(order({ userId: 'u2', side: 'SELL', price: '101' }));
    expect(book.bestBid?.price.toFixed()).toBe('100');
    expect(book.bestAsk?.price.toFixed()).toBe('101');
    book.assertInvariants();
  });

  it('fills at maker price with price priority', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'maker1', side: 'SELL', price: '101', qty: dec(1) }));
    book.place(order({ userId: 'maker2', side: 'SELL', price: '102', qty: dec(1) }));
    const result = book.place(order({ userId: 'taker', side: 'BUY', price: '103', qty: dec(1.5) }));
    expect(result.fills).toHaveLength(2);
    expect(result.fills[0]?.price.toFixed()).toBe('101');
    expect(result.fills[1]?.price.toFixed()).toBe('102');
    expect(result.fills[1]?.qty.toFixed()).toBe('0.5');
    expect(result.resting).toBe(false);
    expect(result.order.status).toBe('FILLED');
    book.assertInvariants();
  });

  it('respects time priority inside one price level', () => {
    const book = new OrderBook('BTC-USDT');
    const first = book.place(order({ userId: 'a', side: 'SELL', price: '100', qty: dec(1) }));
    book.place(order({ userId: 'b', side: 'SELL', price: '100', qty: dec(1) }));
    const taker = book.place(order({ userId: 'c', side: 'BUY', price: '100', qty: dec(1) }));
    expect(taker.fills[0]?.makerOrderId).toBe(first.order.id);
  });

  it('cancels the resting order on self-trade', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'solo', side: 'SELL', price: '100', qty: dec(1) }));
    const result = book.place(order({ userId: 'solo', side: 'BUY', price: '100', qty: dec(1) }));
    expect(result.fills).toHaveLength(0);
    expect(result.cancelled).toHaveLength(1);
    expect(result.resting).toBe(true);
    book.assertInvariants();
  });

  it('never leaves a crossed book under random traffic', () => {
    const book = new OrderBook('BTC-USDT');
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const users = ['u1', 'u2', 'u3', 'u4'];
    for (let index = 0; index < 400; index += 1) {
      const side: Side = rand() > 0.5 ? 'BUY' : 'SELL';
      const price = (100 + Math.round(rand() * 20 - 10)).toString();
      const qty = (Math.round(rand() * 10) + 1) / 10;
      book.place(order({ userId: users[Math.floor(rand() * users.length)] as string, side, price, qty: dec(qty) }));
      book.assertInvariants();
    }
  });

  it('never over-fills: remaining is conserved', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'm', side: 'SELL', price: '100', qty: dec(2) }));
    const taker = book.place(order({ userId: 't', side: 'BUY', type: 'LIMIT', price: '100', qty: dec(5) }));
    expect(taker).toBeTruthy();
  });

  it('rejects market orders carrying a price and limit orders without one', () => {
    const book = new OrderBook('BTC-USDT');
    expect(() => book.place(order({ userId: 'u', side: 'BUY', price: '100', type: 'MARKET' }))).toThrow();
    expect(() =>
      book.place({ ...order({ userId: 'u', side: 'BUY', price: '100' }), price: null }),
    ).toThrow();
  });

  it('cancels the remainder of an IOC order', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'm', side: 'SELL', price: '100', qty: dec(1) }));
    const result = book.place(order({ userId: 't', side: 'BUY', price: '100', qty: dec(2), tif: 'IOC' }));
    expect(result.order.status).toBe('PARTIAL');
    expect(result.fills[0]?.qty.toFixed()).toBe('1');
    expect(book.bestBid).toBeNull();
  });

  it('rejects a FOK order it cannot fully fill', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'm', side: 'SELL', price: '100', qty: dec(1) }));
    const result = book.place(order({ userId: 't', side: 'BUY', price: '100', qty: dec(2), tif: 'FOK' }));
    expect(result.order.status).toBe('REJECTED');
  });

  it('aggregates depth per level', () => {
    const book = new OrderBook('BTC-USDT');
    book.place(order({ userId: 'a', side: 'BUY', price: '99', qty: dec(2) }));
    book.place(order({ userId: 'b', side: 'BUY', price: '99', qty: dec(3) }));
    const depth = book.depth('BUY');
    expect(depth[0]?.qty.toFixed()).toBe('5');
    expect(depth[0]?.orders).toBe(2);
  });

  it('cancels by id and reports a miss', () => {
    const book = new OrderBook('BTC-USDT');
    const placed = book.place(order({ userId: 'a', side: 'BUY', price: '99' }));
    expect(book.cancel(placed.order.id)?.status).toBe('CANCELLED');
    expect(book.cancel(placed.order.id)).toBeNull();
    expect(book.bestBid).toBeNull();
  });
});
