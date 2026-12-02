import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { stakeOpenSchema } from '@exchange/contracts';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { StakingService } from './staking.service';

@Controller('staking')
export class StakingController {
  constructor(private readonly staking: StakingService) {}

  @Get('products')
  products() {
    return this.staking.products();
  }

  @Get('stakes')
  active(@CurrentUser() user: AuthUser) {
    return this.staking.active(user.id);
  }

  @Post('stakes')
  open(
    @CurrentUser() user: AuthUser,
    @Body(zod(stakeOpenSchema)) body: { productId: string; amount: string; autoCompound: boolean },
  ) {
    return this.staking.open(user.id, body);
  }

  @Delete('stakes/:id')
  redeem(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.staking.redeem(user.id, id);
  }
}
