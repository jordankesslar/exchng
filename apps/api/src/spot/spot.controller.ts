import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { cancelOrderSchema, spotOrderSchema } from '@exchange/contracts';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { SpotService } from './spot.service';

@Controller('spot')
export class SpotController {
  constructor(private readonly spot: SpotService) {}

  @Post('orders')
  place(
    @CurrentUser() user: AuthUser,
    @Body(zod(spotOrderSchema))
    body: {
      pairId: string;
      side: 'BUY' | 'SELL';
      type: 'LIMIT' | 'MARKET' | 'STOP_LIMIT' | 'STOP_MARKET';
      qty: string;
      price?: string;
      postOnly: boolean;
      tif: 'GTC' | 'IOC' | 'FOK';
      clientOrderId?: string;
    },
  ) {
    return this.spot.place(user.id, user, body);
  }

  @Delete('orders/:orderId')
  cancel(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.spot.cancel(user.id, orderId);
  }

  @Post('orders/cancel')
  cancelByBody(@CurrentUser() user: AuthUser, @Body(zod(cancelOrderSchema)) body: { orderId: string }) {
    return this.spot.cancel(user.id, body.orderId);
  }

  @Get('orders')
  open(@CurrentUser() user: AuthUser, @Query('pairId') pairId?: string) {
    return this.spot.openOrders(user.id, pairId);
  }

  @Get('history')
  history(@CurrentUser() user: AuthUser) {
    return this.spot.orderHistory(user.id);
  }

  @Get('trades')
  trades(@CurrentUser() user: AuthUser) {
    return this.spot.tradeHistory(user.id);
  }
}
