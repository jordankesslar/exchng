import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { LedgerService } from '../ledger/ledger.service';

/**
 * Authenticated account reads for the trader UI: balances and the journal
 * history behind them. Writes never come through here — every money mutation is
 * posted by the owning domain service so the ledger stays the single writer.
 */
@Controller('account')
export class AccountController {
  constructor(private readonly ledger: LedgerService) {}

  @Get('balances')
  async balances(@CurrentUser() user: AuthUser) {
    return { items: await this.ledger.balances(user.id), at: Date.now() };
  }

  /** Net available per asset, which is what the wallet header shows. */
  @Get('summary')
  async summary(@CurrentUser() user: AuthUser) {
    const rows = await this.ledger.balances(user.id);
    const totals = new Map<string, { symbol: string; available: string; locked: string; staked: string }>();
    for (const row of rows) {
      const entry = totals.get(row.symbol) ?? { symbol: row.symbol, available: '0', locked: '0', staked: '0' };
      if (row.type === 'AVAILABLE') entry.available = row.balance;
      if (row.type === 'LOCKED') entry.locked = row.balance;
      if (row.type === 'STAKED') entry.staked = row.balance;
      totals.set(row.symbol, entry);
    }
    return { items: [...totals.values()] };
  }

  @Get('ledger')
  async ledgerLines(@CurrentUser() user: AuthUser, @Query('take') take?: string) {
    const limit = Math.min(Math.max(Number(take ?? 50), 1), 200);
    return { items: await this.ledger.statement(user.id, limit) };
  }
}
