import { describe, expect, it } from 'vitest';
import {
  assertBalanced,
  assertReconciled,
  dec,
  imbalanceByAsset,
  LedgerError,
  normalizeJournal,
  quantizeLines,
  reverseLines,
  signedDeltas,
  transferLines,
  type AccountRef,
  type LedgerLine,
} from '@exchange/core';

const USER = '00000000-0000-0000-0000-000000000001';

const available: AccountRef = { id: 'a-available', asset: 'USDT', type: 'AVAILABLE' };
const locked: AccountRef = { id: 'a-locked', asset: 'USDT', type: 'LOCKED' };
const house: AccountRef = { id: 'h-usdt', asset: 'USDT', type: 'HOUSE' };
const fee: AccountRef = { id: 'f-usdt', asset: 'USDT', type: 'FEE' };

function line(accountId: string, side: 'DEBIT' | 'CREDIT', amount: string, asset = 'USDT'): LedgerLine {
  return { accountId, asset, side, amount: dec(amount) };
}

describe('ledger invariants', () => {
  it('accepts a balanced two-line journal', () => {
    const lines = [line(available.id, 'DEBIT', '10'), line(locked.id, 'CREDIT', '10')];
    expect(() => assertBalanced(lines)).not.toThrow();
    expect(imbalanceByAsset(lines)).toMatchObject({ USDT: dec(0) });
  });

  it('rejects an unbalanced journal', () => {
    const lines = [line(available.id, 'DEBIT', '10'), line(locked.id, 'CREDIT', '9.99')];
    expect(() => assertBalanced(lines)).toThrow(LedgerError);
  });

  it('rejects a single-line journal and negative amounts', () => {
    expect(() => assertBalanced([line(available.id, 'DEBIT', '1')])).toThrow(/at least two/);
    expect(() => assertBalanced([line(available.id, 'DEBIT', '-1'), line(locked.id, 'CREDIT', '-1')])).toThrow(
      /positive/,
    );
  });

  it('rejects cross-asset transfers', () => {
    const other: AccountRef = { id: 'btc', asset: 'BTC', type: 'AVAILABLE' };
    expect(() =>
      transferLines({ from: available, to: other, amount: dec(1), kind: 'TRANSFER' }),
    ).toThrow(/crosses assets/);
  });

  it('splits a fee out of a transfer without unbalancing it', () => {
    const lines = transferLines({
      from: available,
      to: house,
      amount: dec(100),
      kind: 'WITHDRAWAL',
      feeAccount: fee,
      fee: dec(2.5),
    });
    expect(() => assertBalanced(lines)).not.toThrow();
    const credit = lines.find((entry) => entry.accountId === house.id);
    expect(credit?.amount.toFixed()).toBe('97.5');
  });

  it('refuses a fee larger than the transfer', () => {
    expect(() =>
      transferLines({
        from: available,
        to: house,
        amount: dec(1),
        kind: 'WITHDRAWAL',
        feeAccount: fee,
        fee: dec(2),
      }),
    ).toThrow(/exceeds/);
  });

  it('merges duplicate lines during normalization', () => {
    const lines = normalizeJournal([
      line(available.id, 'DEBIT', '5'),
      line(available.id, 'DEBIT', '5'),
      line(locked.id, 'CREDIT', '10'),
    ]);
    expect(lines.filter((entry) => entry.accountId === available.id)).toHaveLength(1);
    expect(lines[0]?.amount.toFixed()).toBe('10');
  });

  it('signs deltas by account normal side', () => {
    const lines = transferLines({ from: available, to: locked, amount: dec(10), kind: 'TRADE' });
    const deltas = signedDeltas(lines, [available, locked]);
    const byAccount = Object.fromEntries(deltas.map((entry) => [entry.accountId, entry.delta.toFixed()]));
    expect(byAccount[available.id]).toBe('-10');
    expect(byAccount[locked.id]).toBe('10');
    // Locking never changes the user's net position.
    expect(deltas.reduce((total, entry) => total.plus(entry.delta), dec(0)).isZero()).toBe(true);
  });

  it('reverses a journal back to zero', () => {
    const lines = transferLines({ from: available, to: locked, amount: dec(10), kind: 'TRADE' });
    const roundTrip = signedDeltas([...lines, ...reverseLines(lines)], [available, locked]);
    expect(roundTrip.reduce((total, entry) => total.plus(entry.delta), dec(0)).isZero()).toBe(true);
  });

  it('quantizes to asset precision and drops dust', () => {
    const lines = quantizeLines(
      [line(available.id, 'DEBIT', '1.123456789'), line(locked.id, 'CREDIT', '1.123456789')],
      { USDT: 2 },
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]?.amount.toFixed()).toBe('1.12');
  });

  it('detects reconciliation drift and clears a clean set', () => {
    expect(() => assertReconciled('USDT', [dec(10), dec(-10)])).not.toThrow();
    expect(() => assertReconciled('USDT', [dec(10), dec(-9)])).toThrow(/drift/);
  });

  it('keeps the whole user bucket flat across a full trade cycle', () => {
    // Deposit, lock, settle at a loss to the house, release the remainder.
    const deposit = transferLines({ from: house, to: available, amount: dec(1_000), kind: 'DEPOSIT' });
    const lock = transferLines({ from: available, to: locked, amount: dec(100), kind: 'DURATION_STAKE' });
    const settle = transferLines({ from: locked, to: house, amount: dec(100), kind: 'DURATION_SETTLE' });
    const all = [...deposit, ...lock, ...settle];
    const deltas = signedDeltas(all, [available, locked, house]);
    const balances = new Map<string, ReturnType<typeof dec>>();
    for (const entry of deltas) balances.set(entry.accountId, (balances.get(entry.accountId) ?? dec(0)).plus(entry.delta));
    expect(balances.get(available.id)?.toFixed()).toBe('900');
    expect((balances.get(locked.id) ?? dec(0)).toFixed()).toBe('0');
    expect(balances.get(house.id)?.toFixed()).toBe('-900');
    expect(USER).toBeTruthy();
  });
});
