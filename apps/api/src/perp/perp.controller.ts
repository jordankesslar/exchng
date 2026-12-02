import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { perpCloseSchema, perpOpenSchema } from '@exchange/contracts';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { PerpService } from './perp.service';

@Controller('perp')
export class PerpController {
  constructor(private readonly perp: PerpService) {}

  @Post('positions')
  open(
    @CurrentUser() user: AuthUser,
    @Body(zod(perpOpenSchema))
    body: {
      pairId: string;
      side: 'BUY' | 'SELL';
      leverage: number;
      qty: string;
      marginMode: 'ISOLATED' | 'CROSS';
      takeProfit?: string;
      stopLoss?: string;
    },
  ) {
    return this.perp.open(user.id, body);
  }

  @Get('positions')
  async positions(@CurrentUser() user: AuthUser) {
    return { items: await this.perp.list(user.id) };
  }

  @Get('history')
  async history(@CurrentUser() user: AuthUser, @Query('take') take?: string) {
    return { items: await this.perp.history(user.id, Number(take ?? 100)) };
  }

  @Delete('positions/:id')
  close(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.perp.close(id, user.id);
  }

  @Post('positions/close')
  closeByBody(@CurrentUser() user: AuthUser, @Body(zod(perpCloseSchema)) body: { positionId: string }) {
    return this.perp.close(body.positionId, user.id);
  }
}
