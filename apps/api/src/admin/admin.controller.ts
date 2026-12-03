import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  adminWithdrawalDecisionSchema,
  coinSchema,
  depositAddressSchema,
  durationGlobalsSchema,
  durationOverrideSchema,
  durationTierSchema,
  kycRejectSchema,
  networkSchema,
  pairSchema,
  priceInjectionSchema,
} from '@exchange/contracts';
import { AdminGuard, CurrentAdmin, Roles, type AuthAdmin } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { AdminService } from './admin.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { DurationService } from '../duration/duration.service';
import { PriceService } from '../price/price.service';
import { DOCUMENT_SUMMARY, KycService } from '../kyc/kyc.service';
import { WalletService } from '../wallet/wallet.service';
import { dec } from '@exchange/core';

@UseGuards(AdminGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly duration: DurationService,
    private readonly prices: PriceService,
    private readonly kyc: KycService,
    private readonly wallet: WalletService,
  ) {}

  @Get('dashboard')
  dashboard() {
    return this.admin.dashboard();
  }

  @Get('pairs')
  pairs() {
    return this.prisma.pair.findMany({ include: { baseCoin: true, quoteCoin: true }, orderBy: { symbol: 'asc' } });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('pairs')
  async createPair(@Body(zod(pairSchema)) body: Record<string, unknown>, @CurrentAdmin() admin: AuthAdmin) {
    const row = await this.prisma.pair.create({ data: body as never });
    await this.audit.record({ actorType: 'ADMIN', actorId: admin.id, actorEmail: admin.email, action: 'market.createPair', entity: 'Pair', entityId: row.id, after: body });
    return row;
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Patch('pairs/:id')
  updatePair(@Param('id') id: string, @Body(zod(pairSchema.partial())) body: Record<string, unknown>) {
    return this.prisma.pair.update({ where: { id }, data: body as never });
  }

  @Get('pairs/:id/book')
  book(@Param('id') id: string) {
    return this.admin.bookSnapshot(id);
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('pairs/:id/inject')
  async inject(
    @Param('id') id: string,
    @Body(zod(priceInjectionSchema)) body: { price: string; ttlSeconds: number; note?: string },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    const row = await this.prices.inject(id, dec(body.price), body.ttlSeconds, body.note);
    await this.audit.record({ actorType: 'ADMIN', actorId: admin.id, actorEmail: admin.email, action: 'market.injectPrice', entity: 'Pair', entityId: id, after: body });
    return row;
  }

  @Get('coins')
  coins() {
    return this.prisma.coin.findMany({ include: { networks: true }, orderBy: { marketCapRank: 'asc' } });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('coins')
  createCoin(@Body(zod(coinSchema)) body: Record<string, unknown>) {
    return this.prisma.coin.create({ data: body as never });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Patch('coins/:id')
  updateCoin(@Param('id') id: string, @Body(zod(coinSchema.partial())) body: Record<string, unknown>) {
    return this.prisma.coin.update({ where: { id }, data: body as never });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('networks')
  createNetwork(@Body(zod(networkSchema)) body: Record<string, unknown>) {
    return this.prisma.network.create({ data: body as never });
  }

  @Get('deposit-addresses')
  addresses(@Query('coinId') coinId?: string) {
    return this.prisma.depositAddress.findMany({
      where: coinId ? { coinId } : {},
      include: { coin: true, network: true, user: { select: { email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Roles('SUPERADMIN', 'ADMIN', 'FINANCE')
  @Post('deposit-addresses')
  createAddress(@Body(zod(depositAddressSchema)) body: Record<string, unknown>) {
    return this.prisma.depositAddress.create({ data: { ...(body as object), scope: body.userId ? "USER" : "SHARED" } as never });
  }

  @Roles('SUPERADMIN', 'ADMIN', 'FINANCE')
  @Delete('deposit-addresses/:id')
  disableAddress(@Param('id') id: string) {
    return this.prisma.depositAddress.update({ where: { id }, data: { enabled: false } });
  }

  @Get('duration/tiers')
  tiers() {
    return this.prisma.durationTier.findMany({ orderBy: { position: 'asc' } });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('duration/tiers')
  createTier(@Body(zod(durationTierSchema)) body: Record<string, unknown>, @CurrentAdmin() admin: AuthAdmin) {
    return this.auditThen('duration.createTier', 'DurationTier', admin, () =>
      this.prisma.durationTier.create({ data: body as never }),
    );
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Patch('duration/tiers/:id')
  updateTier(@Param('id') id: string, @Body(zod(durationTierSchema.partial())) body: Record<string, unknown>) {
    return this.prisma.durationTier.update({ where: { id }, data: body as never });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Delete('duration/tiers/:id')
  deleteTier(@Param('id') id: string) {
    return this.prisma.durationTier.delete({ where: { id } });
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('duration/globals')
  async globals(@Body(zod(durationGlobalsSchema)) body: Record<string, unknown>, @CurrentAdmin() admin: AuthAdmin) {
    await this.prisma.setting.upsert({
      where: { key: 'duration.globals' },
      create: { key: 'duration.globals', value: body as never },
      update: { value: body as never },
    });
    await this.audit.record({ actorType: 'ADMIN', actorId: admin.id, actorEmail: admin.email, action: 'duration.globals', after: body });
    return body;
  }

  @Get('duration/monitor')
  monitor() {
    return this.duration.monitor();
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('duration/positions/:id/override')
  override(
    @Param('id') id: string,
    @Body(zod(durationOverrideSchema.omit({ positionId: true }))) body: { action: string; value?: string },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    return this.duration.override(id, body.action as never, body.value, admin.email);
  }

  @Get('users/:id/overrides')
  overrides(@Param('id') id: string) {
    return this.prisma.tradeOverride.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  @Get('kyc/queue')
  queue() {
    return this.prisma.kycApplication.findMany({
      where: { status: { in: ['PENDING', 'IN_REVIEW'] } },
      // `documents: true` would select `bytes` for every row -- a hundred
      // applications of full-size identity photos in one response. The images
      // are fetched individually from `kyc/documents/:id`.
      include: {
        user: { select: { email: true, country: true } },
        documents: { select: DOCUMENT_SUMMARY },
      },
      orderBy: { submittedAt: 'asc' },
      take: 100,
    });
  }

  /**
   * One identity document, for a reviewer.
   *
   * Restricted to the roles that actually decide applications: an identity
   * photo is the most sensitive thing in the database, and a support agent has
   * no reason to see one. `nosniff` plus a sniffed Content-Type keeps the
   * browser from reinterpreting the bytes as markup, and `no-store` keeps them
   * out of the disk cache on a shared reviewer machine.
   */
  @Roles('SUPERADMIN', 'ADMIN', 'COMPLIANCE')
  @Get('kyc/documents/:id')
  async kycDocument(@Param('id') id: string, @Res() res: Response) {
    const doc = await this.kyc.documentForReview(id);
    res.setHeader('Content-Type', doc.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(doc.bytes);
  }

  @Roles('SUPERADMIN', 'ADMIN', 'COMPLIANCE')
  @Post('kyc/approve')
  approveKyc(@Body('applicationId') applicationId: string, @CurrentAdmin() admin: AuthAdmin) {
    return this.kyc.decide(applicationId, 'APPROVE', admin.id);
  }

  @Roles('SUPERADMIN', 'ADMIN', 'COMPLIANCE')
  @Post('kyc/reject')
  rejectKyc(@Body(zod(kycRejectSchema)) body: { applicationId: string; reasonCode: string; note: string }, @CurrentAdmin() admin: AuthAdmin) {
    return this.kyc.decide(body.applicationId, 'REJECT', admin.id, body.reasonCode, body.note);
  }

  @Get('withdrawals')
  withdrawals() {
    return this.prisma.withdrawal.findMany({
      where: { status: { in: ['PENDING', 'EMAIL_CONFIRMED', 'APPROVED'] } },
      include: { user: { select: { email: true } }, coin: true, network: true },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
  }

  @Roles('SUPERADMIN', 'ADMIN', 'FINANCE')
  @Post('withdrawals/decision')
  async decideWithdrawal(
    @Body(zod(adminWithdrawalDecisionSchema)) body: { withdrawalId: string; decision: 'APPROVE' | 'REJECT'; reason?: string; txHash?: string },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    const result =
      body.decision === 'APPROVE'
        ? await this.wallet.settleWithdrawal(body.withdrawalId, body.txHash)
        : await this.wallet.rejectWithdrawal(body.withdrawalId, body.reason ?? 'Rejected by finance');
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: `withdrawal.${body.decision.toLowerCase()}`,
      entity: 'Withdrawal',
      entityId: body.withdrawalId,
      after: body,
    });
    return result;
  }

  @Get('audit')
  auditLog(@Query('entity') entity?: string, @Query('entityId') entityId?: string) {
    return this.auditLogInternal(entity, entityId);
  }

  @Get('reconcile')
  reconcile() {
    return this.admin.reconcileAll();
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post('reconcile/run')
  async runReconcile(@CurrentAdmin() admin: AuthAdmin) {
    const results = await this.admin.reconcileAll();
    const drift = results.filter((row) => row.drift);
    await this.audit.record({ actorType: 'ADMIN', actorId: admin.id, actorEmail: admin.email, action: 'ops.reconcile', after: { drift } });
    return { results, drift };
  }

  private async auditThen(
    action: string,
    entity: string,
    admin: AuthAdmin,
    run: () => Promise<{ id: string }>,
  ) {
    const row = await run();
    await this.audit.record({ actorType: 'ADMIN', actorId: admin.id, actorEmail: admin.email, action, entity, entityId: row.id });
    return row;
  }

  private auditLogInternal(entity?: string, entityId?: string) {
    return this.audit.list({ entity, entityId, take: 200 });
  }
}

