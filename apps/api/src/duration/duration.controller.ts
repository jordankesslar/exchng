import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { durationCloseSchema, durationOpenSchema, pagination } from '@exchange/contracts';
import { CurrentUser, Public, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { DurationService } from './duration.service';
import { PriceService } from '../price/price.service';

@Controller('duration')
export class DurationController {
  constructor(
    private readonly duration: DurationService,
    private readonly prices: PriceService,
  ) {}

  @Public()
  @Get('tiers')
  async tiers() {
    return this.duration.tiers();
  }

  @Get('tiers/me')
  async myTiers(@CurrentUser() user: AuthUser) {
    return this.duration.tiers({ id: user.id, kycTier: user.kycTier, vipLevel: user.vipLevel });
  }

  @Public()
  @Get('globals')
  async globals() {
    const globals = await this.duration.globals();
    return {
      enabled: globals.enabled,
      directionLock: globals.directionLock,
      earlyClose: globals.earlyClose,
      allowedPairIds: globals.allowedPairIds,
      settlementDecimals: globals.settlementDecimals,
    };
  }

  @Post('positions')
  open(@CurrentUser() user: AuthUser, @Body(zod(durationOpenSchema)) body: { pairId: string; tierId: string; direction: 'LONG' | 'SHORT'; stake: string }) {
    return this.duration.open(user.id, user, body);
  }

  @Get('positions')
  async positions(@CurrentUser() user: AuthUser) {
    return { items: await this.duration.openPositions(user.id) };
  }

  @Get('positions/:id')
  view(@Param('id') id: string) {
    return this.duration.view(id);
  }

  @Post('positions/close')
  closeEarly(@CurrentUser() user: AuthUser, @Body(zod(durationCloseSchema)) body: { positionId: string }) {
    return this.duration.closeEarly(body.positionId, user.id);
  }

  @Get('history')
  async history(@CurrentUser() user: AuthUser, @Query(zod(pagination)) query: { page: number; pageSize: number }) {
    return { items: await this.duration.history(user.id, query.pageSize) };
  }

  /** Preview a ticket: entry price, spread, payout and loss. */
  @Get('preview')
  async preview(
    @CurrentUser() user: AuthUser,
    @Query('pairId') pairId: string,
    @Query('tierId') tierId: string,
    @Query('stake') stake: string,
  ) {
    const tiers = await this.duration.tiers({ id: user.id, kycTier: user.kycTier, vipLevel: user.vipLevel });
    const tier = tiers.find((entry) => entry.id === tierId);
    const quote = await this.prices.pairPrice(pairId);
    if (!tier || !quote) return null;
    const stakeValue = Number(stake || tier.minStake);
    return {
      entryPrice: quote.price.toFixed(),
      stale: quote.stale,
      potentialPayout: (stakeValue * Number(tier.payoutMultiplier)).toFixed(4),
      potentialLoss: stakeValue.toFixed(4),
      durationSeconds: tier.durationSeconds,
    };
  }
}
