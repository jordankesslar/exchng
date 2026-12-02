import { describe, expect, it } from 'vitest';
import { dec, isWinningSettlement, type Direction } from '@exchange/core';

/**
 * Settlement regression guard for the duration engine.
 *
 * The engine used to compare the final price against entry without the position
 * direction, which inverted every SHORT and every admin `SETTLE_NOW` and paid the
 * wrong side of the ledger. These cases pin the rule the service now calls.
 */
describe('duration settlement', () => {
  const entry = dec('64231.55');

  const cases: { direction: Direction; final: string; won: boolean }[] = [
    { direction: 'LONG', final: '64231.56', won: true },
    { direction: 'LONG', final: '64231.54', won: false },
    { direction: 'SHORT', final: '64231.54', won: true },
    { direction: 'SHORT', final: '64231.56', won: false },
  ];

  for (const row of cases) {
    it(`${row.direction} settles ${row.won ? 'a win' : 'a loss'} at ${row.final}`, () => {
      expect(isWinningSettlement(row.direction, entry, dec(row.final))).toBe(row.won);
    });
  }

  it('treats an unchanged price as a loss for both sides', () => {
    expect(isWinningSettlement('LONG', entry, entry)).toBe(false);
    expect(isWinningSettlement('SHORT', entry, entry)).toBe(false);
  });

  it('accepts plain strings, which is what the service passes from the row', () => {
    expect(isWinningSettlement('LONG', '64231.55', '64000.00')).toBe(false);
    expect(isWinningSettlement('SHORT', '64231.55', '64000.00')).toBe(true);
  });
});
