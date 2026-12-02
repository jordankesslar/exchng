import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Query } from '@nestjs/common';
import {
  depositAddressQuery,
  depositClaimSchema,
  walletAddressSchema,
  withdrawSchema,
} from '@exchange/contracts';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { WalletService } from './wallet.service';
import { PrismaService } from '../common/prisma.service';
import { isProduction } from '../config';

@Controller('wallet')
export class WalletController {
  constructor(
    private readonly wallet: WalletService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('coins')
  coins() {
    return this.prisma.coin.findMany({
      where: { enabled: true },
      select: {
        id: true,
        symbol: true,
        name: true,
        decimals: true,
        logoUrl: true,
        depositEnabled: true,
        withdrawEnabled: true,
        minDeposit: true,
        minWithdraw: true,
        withdrawFee: true,
        withdrawFeeBps: true,
        maxWithdraw: true,
        maintenance: true,
      },
      orderBy: { marketCapRank: 'asc' },
    });
  }

  @Get('networks')
  networks(@Query('coinId') coinId: string) {
    return this.wallet.networks(coinId);
  }

  @Get('deposit-address')
  address(@Query(zod(depositAddressQuery)) query: { coinId: string; networkId: string }, @CurrentUser() user: AuthUser) {
    return this.wallet.depositAddress(user.id, query.coinId, query.networkId);
  }

  @Get('deposits')
  deposits(@CurrentUser() user: AuthUser) {
    return this.wallet.deposits(user.id);
  }

  @Post('deposits/claim')
  claim(
    @CurrentUser() user: AuthUser,
    @Body(zod(depositClaimSchema)) body: { coinId: string; networkId: string; txHash: string; amount?: string },
  ) {
    // A self-service faucet exists so the demo flow works without a chain
    // scanner. It must never be reachable in production, where credits come
    // only from observed on-chain transfers.
    if (isProduction) throw new ForbiddenException({ code: 'CLAIM_DISABLED' });
    return this.wallet.credit(user.id, body.coinId, body.networkId, body.txHash, body.amount ?? '1');
  }

  @Get('withdrawals')
  withdrawals(@CurrentUser() user: AuthUser) {
    return this.wallet.withdrawals(user.id);
  }

  @Post('withdrawals')
  async withdraw(
    @CurrentUser() user: AuthUser,
    @Body(zod(withdrawSchema))
    body: { coinId: string; networkId: string; amount: string; address: string; memo?: string; totp: string },
  ) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id } });
    return this.wallet.requestWithdrawal(user.id, row ?? { twoFactorEnabled: false }, body);
  }

  @Post('withdrawals/:id/confirm')
  confirm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('code') code: string) {
    return this.wallet.confirmWithdrawal(user.id, id, code);
  }

  @Get('address-book')
  addressBook(@CurrentUser() user: AuthUser) {
    return this.wallet.addressBook(user.id);
  }

  @Post('address-book')
  addAddress(
    @CurrentUser() user: AuthUser,
    @Body(zod(walletAddressSchema)) body: { coinId: string; networkId: string; address: string; memo?: string; label: string },
  ) {
    return this.wallet.addAddress(user.id, body);
  }

  @Delete('address-book/:id')
  removeAddress(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.wallet.removeAddress(user.id, id);
  }
}
