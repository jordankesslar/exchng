import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../common/auth.guard';
import { MarketService } from './market.service';

@Public()
@Controller('market')
export class MarketController {
  constructor(private readonly market: MarketService) {}

  @Get('pairs')
  pairs(@Query('q') q?: string) {
    return this.market.pairs(q);
  }

  @Get('pairs/:id')
  pair(@Param('id') id: string) {
    return this.market.pair(id);
  }

  @Get('pairs/:id/book')
  book(@Param('id') id: string) {
    return this.market.book(id);
  }

  @Get('pairs/:id/trades')
  trades(@Param('id') id: string) {
    return this.market.trades(id);
  }

  @Get('pairs/:id/stats')
  stats(@Param('id') id: string) {
    return this.market.stats(id);
  }

  @Get('timeframes')
  timeframes() {
    return this.market.timeframes();
  }

  @Get('pairs/:id/candles')
  candles(
    @Param('id') id: string,
    @Query('tf') tf?: string,
    @Query('limit') limit?: string,
  ) {
    return this.market.candles(id, tf ?? '', Number(limit ?? 240) || 240);
  }

  @Get('tickers')
  tickers() {
    return this.market.tickers();
  }
}
