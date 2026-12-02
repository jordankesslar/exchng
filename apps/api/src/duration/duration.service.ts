import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  dec,
  generatePath,
  isWinningSettlement,
  type Amount,
  type Direction,
  type GeneratedPath,
  type PathTemplate,
} from '@exchange/core';
import type { DurationPosition } from '@exchange/db';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma.service';
import { EventsService } from '../common/events.service';
import { LedgerService } from '../ledger/ledger.service';
import { PriceService } from '../price/price.service';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../common/audit.service';

export interface DurationGlobals {
  enabled: boolean;
  allowedPairIds: string[];
  directionLock: 'BOTH' | 'LONG_ONLY' | 'SHORT_ONLY';
  earlyClose: boolean;
  settlementDecimals: number;
  bandBps: number;
  finalBps: number;
  wobbleBps: number;
  crossMarginBps: number;
  driftShare: number;
  stallShare: number;
}

const GLOBAL_DEFAULTS: DurationGlobals = {
  enabled: true,
  allowedPairIds: [],
  directionLock: 'BOTH',
  earlyClose: false,
  settlementDecimals: 8,
  bandBps: 80,
  finalBps: 35,
  wobbleBps: 6,
  crossMarginBps: 8,
  driftShare: 0.5,
  stallShare: 0.25,
};

/**
 * Duration contract lifecycle.
 *
 * Open, advance and settle fixed-time contracts. Outcome selection honours the
 * admin trade-control ladder (forced, scripted queue, win-probability dial) and
 * every open position stores its seed, template, band and outcome so the path is
 * replayable from the row alone. Settlement is idempotent on
 * `positionId:expiry` and always writes a real journal.
 */
@Injectable()
export class DurationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly prices: PriceService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  async globals(): Promise<DurationGlobals> {
    const stored = await this.settings.get<Partial<DurationGlobals>>('duration.globals', {});
    const merged = { ...GLOBAL_DEFAULTS, ...stored };
    const allowed = merged.allowedPairIds ?? [];
    if (allowed.length === 0) {
      const pairs = await this.prisma.pair.findMany({ where: { enabled: true, durationEnabled: true }, select: { id: true }, take: 50 });
      merged.allowedPairIds = pairs.map((pair) => pair.id);
    }
    return merged;
  }

  async tiers(user?: { id: string; kycTier: number; vipLevel: number }) {
    const tiers = await this.prisma.durationTier.findMany({ where: { enabled: true }, orderBy: { position: 'asc' } });
    const open = user
      ? await this.prisma.durationPosition.groupBy({
          by: ['tierId'],
          where: { userId: user.id, status: 'OPEN' },
          _count: { _all: true },
        })
      : [];
    const counts = new Map(open.map((row) => [row.tierId, row._count._all]));
    return tiers.map((tier) => ({
      id: tier.id,
      label: tier.label,
      durationSeconds: tier.durationSeconds,
      minStake: tier.minStake.toFixed(),
      maxStake: tier.maxStake.toFixed(),
      payoutMultiplier: tier.payoutMultiplier.toFixed(),
      entryFeeBps: tier.entryFeeBps,
      maxConcurrent: tier.maxConcurrent,
      open: counts.get(tier.id) ?? 0,
      eligible: user ? user.kycTier >= tier.minKycTier && user.vipLevel >= tier.minVipLevel : true,
    }));
  }

  /**
   * Decide the outcome for the next ticket.
   *
   * Order of precedence: scripted queue, forced bias, probability dial. Even a
   * neutral user gets a deterministic decision written to the row, so history
   * never has to re-derive it.
   */
  async resolveOutcome(userId: string): Promise<{ outcome: 'WIN' | 'LOSS'; rigged: boolean; template: PathTemplate }> {
    const control = await this.prisma.tradeControl.findUnique({ where: { userId } });
    const roll = Math.random() * 100;

    if (control?.mode === 'SCRIPTED' && control.scriptedQueue.length > 0) {
      const [next, ...rest] = control.scriptedQueue;
      await this.prisma.tradeControl.update({ where: { userId }, data: { scriptedQueue: rest } });
      return {
        outcome: next === 'WIN' ? 'WIN' : 'LOSS',
        rigged: true,
        template: (control.template ?? 'WIN_LOOKING_LOSS') as PathTemplate,
      };
    }

    if (control?.mode === 'FORCED' && control.bias !== 'NEUTRAL') {
      return {
        outcome: control.bias === 'WIN' ? 'WIN' : 'LOSS',
        rigged: true,
        template: (control.template ?? 'WIN_LOOKING_LOSS') as PathTemplate,
      };
    }

    const probability = control?.winProbability ?? 50;
    return {
      outcome: roll < probability ? 'WIN' : 'LOSS',
      rigged: control?.bias !== 'NEUTRAL',
      template: (control?.template ?? 'WIN_LOOKING_LOSS') as PathTemplate,
    };
  }

  /** Rebuild the deterministic path from the stored row. */
  pathFor(
    position: Pick<
      DurationPosition,
      'seed' | 'entryPrice' | 'direction' | 'template' | 'bandBps' | 'finalBps' | 'wobbleBps' | 'expiresAt' | 'opensAt' | 'outcome'
    >,
  ): GeneratedPath {
    return generatePath({
      entryPrice: dec(position.entryPrice.toString()),
      direction: position.direction as Direction,
      outcome: (position.outcome as 'WIN' | 'LOSS') ?? 'LOSS',
      durationMs: Math.max(position.expiresAt.getTime() - position.opensAt.getTime(), 1_000),
      tickMs: 250,
      seed: position.seed,
      template: position.template as PathTemplate,
      bandBps: dec(position.bandBps),
      finalBps: dec(position.finalBps),
      wobbleBps: dec(position.wobbleBps),
    });
  }

  async open(
    userId: string,
    user: { kycTier: number; vipLevel: number },
    input: { pairId: string; tierId: string; direction: Direction; stake: string },
  ) {
    const globals = await this.globals();
    if (!globals.enabled) throw new BadRequestException({ code: 'DURATION_DISABLED' });
    if (!globals.allowedPairIds.includes(input.pairId)) throw new BadRequestException({ code: 'PAIR_NOT_ALLOWED' });
    if (globals.directionLock === 'LONG_ONLY' && input.direction === 'SHORT') {
      throw new BadRequestException({ code: 'LONG_ONLY' });
    }
    if (globals.directionLock === 'SHORT_ONLY' && input.direction === 'LONG') {
      throw new BadRequestException({ code: 'SHORT_ONLY' });
    }

    const tier = await this.prisma.durationTier.findUnique({ where: { id: input.tierId } });
    if (!tier || !tier.enabled) throw new NotFoundException({ code: 'TIER_NOT_FOUND' });
    if (user.kycTier < tier.minKycTier) throw new BadRequestException({ code: 'TIER_KYC_REQUIRED' });
    if (user.vipLevel < tier.minVipLevel) throw new BadRequestException({ code: 'TIER_VIP_REQUIRED' });

    const openCount = await this.prisma.durationPosition.count({
      where: { userId, tierId: tier.id, status: 'OPEN' },
    });
    if (openCount >= tier.maxConcurrent) throw new ConflictException({ code: 'TIER_POSITION_CAP' });

    const stake = dec(input.stake);
    const minStake = dec(tier.minStake.toString());
    const maxStake = dec(tier.maxStake.toString());
    if (stake.lessThan(minStake)) throw new BadRequestException({ code: 'STAKE_BELOW_MIN', min: minStake.toFixed() });
    if (stake.greaterThan(maxStake)) throw new BadRequestException({ code: 'STAKE_ABOVE_MAX', max: maxStake.toFixed() });

    const quote = await this.prices.pairPrice(input.pairId);
    if (!quote) throw new ConflictException({ code: 'PRICE_UNAVAILABLE' });
    if (quote.stale === 'DOWN') throw new ConflictException({ code: 'PRICE_STALE' });

    const pair = await this.prisma.pair.findUnique({
      where: { id: input.pairId },
      include: { quoteCoin: true },
    });
    if (!pair) throw new NotFoundException({ code: 'PAIR_NOT_FOUND' });

    const available = await this.ledger.available(userId, pair.quoteCoinId);
    if (available.lessThan(stake)) {
      throw new BadRequestException({ code: 'INSUFFICIENT_FUNDS', available: available.toFixed() });
    }

    const resolved = await this.resolveOutcome(userId);
    const entryPrice = quote.price.toDecimalPlaces(pair.priceDecimals, 1);
    const opensAt = new Date();
    const expiresAt = new Date(opensAt.getTime() + tier.durationSeconds * 1_000);
    const asset = pair.quoteCoin.symbol;

    const position = await this.prisma.durationPosition.create({
      data: {
        userId,
        pairId: input.pairId,
        tierId: tier.id,
        direction: input.direction,
        stake: stake.toFixed(18),
        entryPrice: entryPrice.toFixed(18),
        payoutMultiplier: tier.payoutMultiplier,
        entryFee: '0',
        status: 'OPEN',
        outcome: resolved.outcome,
        rigged: resolved.rigged,
        template: resolved.template,
        seed: `${userId}:${randomUUID()}`,
        bandBps: globals.bandBps,
        finalBps: globals.finalBps,
        wobbleBps: globals.wobbleBps,
        opensAt,
        expiresAt,
      },
    });

    const availableAccount = await this.ledger.ensureAccount(pair.quoteCoinId, 'AVAILABLE', userId);
    const lockedAccount = await this.ledger.ensureAccount(pair.quoteCoinId, 'LOCKED', userId);
    const journal = await this.ledger.post({
      kind: 'DURATION_STAKE',
      ref: `duration:${position.id}`,
      idempotency: `duration-open:${position.id}`,
      userId,
      memo: `Duration ${tier.label} ${input.direction}`,
      lines: [
        { accountId: availableAccount.id, asset, side: 'CREDIT', amount: stake },
        { accountId: lockedAccount.id, asset, side: 'DEBIT', amount: stake },
      ],
    });
    await this.prisma.durationPosition.update({
      where: { id: position.id },
      data: { journalOpenId: journal.journal.id },
    });

    const path = this.pathFor({ ...position, outcome: resolved.outcome });
    this.events.publish(`positions:${userId}`, { type: 'duration.opened', positionId: position.id });
    this.events.publish(`duration:${position.id}`, {
      type: 'open',
      positionId: position.id,
      entryPrice: entryPrice.toFixed(),
      expiresAt: expiresAt.toISOString(),
      crossAtMs: path.crossAtMs,
    });

    return { ...(await this.view(position.id)), crossAtMs: path.crossAtMs };
  }

  /** Position view with live path state and PnL. */
  async view(positionId: string) {
    const position = await this.prisma.durationPosition.findUnique({
      where: { id: positionId },
      include: { pair: { include: { baseCoin: true, quoteCoin: true } }, tier: true },
    });
    if (!position) throw new NotFoundException({ code: 'POSITION_NOT_FOUND' });
    const path = this.pathFor(position);
    const elapsed = Math.max(0, Date.now() - position.opensAt.getTime());
    const index = Math.min(path.points.length - 1, Math.round((elapsed / Math.max(position.expiresAt.getTime() - position.opensAt.getTime(), 1)) * (path.points.length - 1)));
    const point = path.points[index] as (typeof path.points)[number];
    const stake = dec(position.stake.toString());
    const pnl = stake.mul(point.roeBps).div(10_000);
    const settled = position.status !== 'OPEN';
    return {
      id: position.id,
      pairId: position.pairId,
      symbol: position.pair.symbol,
      tierLabel: position.tier.label,
      direction: position.direction,
      stake: stake.toFixed(),
      entryPrice: position.entryPrice.toFixed(),
      price: point.price.toFixed(),
      roeBps: point.roeBps.toFixed(2),
      pnl: settled ? position.pnl.toFixed() : pnl.toFixed(4),
      status: position.status,
      outcome: position.outcome,
      rigged: position.rigged,
      template: position.template,
      opensAt: position.opensAt,
      expiresAt: position.expiresAt,
      remainingMs: Math.max(0, position.expiresAt.getTime() - Date.now()),
      settlementPrice: position.settlementPrice?.toFixed() ?? null,
      path: position.status === 'OPEN' ? path.points.filter((entry) => entry.index <= index).map((entry) => ({ t: entry.tMs, p: entry.price.toFixed() })) : [],
      crossAtMs: path.crossAtMs,
      decimals: position.pair.priceDecimals,
    };
  }

  /** Publish one engine frame for a position. */
  async tick(positionId: string): Promise<void> {
    const position = await this.prisma.durationPosition.findUnique({ where: { id: positionId } });
    if (!position || position.status !== 'OPEN') return;
    const view = await this.view(positionId);
    this.events.publish(`duration:${positionId}`, {
      type: 'tick',
      positionId,
      price: view.price,
      roeBps: view.roeBps,
      pnl: view.pnl,
      remainingMs: view.remainingMs,
      point: view.path.at(-1) ?? null,
    });
  }

  /**
   * Settle a position. Idempotent on `positionId:expiry`, so a restart, a
   * duplicate queue delivery or an admin force cannot double-pay.
   */
  async settle(positionId: string, options: { finalPrice?: Amount; status?: 'WON' | 'LOST' | 'CLOSED_EARLY'; actor?: string } = {}) {
    const position = await this.prisma.durationPosition.findUnique({
      where: { id: positionId },
      include: { pair: { include: { quoteCoin: true } }, tier: true },
    });
    if (!position) throw new NotFoundException({ code: 'POSITION_NOT_FOUND' });

    const settlementKey = `${position.id}:${options.finalPrice ? 'override' : position.expiresAt.getTime()}`;
    const already = await this.prisma.durationPosition.findFirst({ where: { settlementKey, status: { in: ['WON', 'LOST', 'CLOSED_EARLY'] } } });
    if (already && already.id !== position.id) return already;
    if (position.status !== 'OPEN') return position;

    const path = this.pathFor(position);
    const finalPrice = options.finalPrice ?? path.finalPrice;
    const stake = dec(position.stake.toString());
    const payoutMultiplier = dec(position.payoutMultiplier.toString());
    const payout = stake.mul(payoutMultiplier).toDecimalPlaces(position.pair.quoteCoin.decimals, 1);
    const isWin = options.status === 'WON'
      ? true
      : options.status === 'LOST'
        ? false
        : isWinningSettlement(position.direction as Direction, position.entryPrice.toString(), finalPrice);

    const asset = position.pair.quoteCoin.symbol;
    const locked = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'LOCKED', position.userId);
    const available = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'AVAILABLE', position.userId);
    const house = await this.ledger.ensureAccount(position.pair.quoteCoinId, 'HOUSE', null);

    const lines = isWin
      ? [
          { accountId: locked.id, asset, side: 'CREDIT' as const, amount: stake },
          { accountId: available.id, asset, side: 'DEBIT' as const, amount: payout },
          { accountId: house.id, asset, side: 'CREDIT' as const, amount: payout.minus(stake) },
        ]
      : [
          { accountId: locked.id, asset, side: 'CREDIT' as const, amount: stake },
          { accountId: house.id, asset, side: 'DEBIT' as const, amount: stake },
        ];

    const journal = await this.ledger.post({
      kind: 'DURATION_SETTLE',
      ref: `duration-settle:${position.id}`,
      idempotency: `duration-settle:${position.id}:${settlementKey}`,
      userId: position.userId,
      memo: `Settle ${position.tier.label} ${isWin ? 'win' : 'loss'}`,
      lines,
    });

    const pnl = isWin ? payout.minus(stake) : stake.negated();
    const updated = await this.prisma.durationPosition.update({
      where: { id: position.id },
      data: {
        status: options.status === 'CLOSED_EARLY' ? 'CLOSED_EARLY' : isWin ? 'WON' : 'LOST',
        settlementPrice: finalPrice.toFixed(18),
        pnl: pnl.toFixed(18),
        settledAt: new Date(),
        settlementKey,
        journalSettleId: journal.journal.id,
      },
    });

    this.events.publish(`duration:${position.id}`, {
      type: 'settle',
      positionId: position.id,
      price: finalPrice.toFixed(),
      pnl: pnl.toFixed(),
      status: updated.status,
    });
    this.events.publish(`positions:${position.userId}`, {
      type: 'duration.settled',
      positionId: position.id,
      status: updated.status,
    });
    return updated;
  }

  /**
   * Engine frame: settle anything due, then advance every open position.
   * Settlement runs first so a backlog can never leave a timer unpaid.
   */
  async scan(limit = 200): Promise<number> {
    const due = await this.prisma.durationPosition.findMany({
      where: { status: 'OPEN', expiresAt: { lte: new Date() } },
      select: { id: true },
      take: limit,
    });
    for (const row of due) {
      await this.settle(row.id).catch((error) => console.error(`settle ${row.id} failed`, error));
    }

    const open = await this.prisma.durationPosition.findMany({
      where: { status: 'OPEN', expiresAt: { gt: new Date() } },
      select: { id: true },
      take: limit,
    });
    for (const row of open) await this.tick(row.id);
    return due.length;
  }

  async closeEarly(positionId: string, userId: string) {
    const globals = await this.globals();
    if (!globals.earlyClose) throw new BadRequestException({ code: 'EARLY_CLOSE_DISABLED' });
    const position = await this.prisma.durationPosition.findUnique({ where: { id: positionId } });
    if (!position) throw new NotFoundException({ code: 'POSITION_NOT_FOUND' });
    if (position.userId !== userId) throw new BadRequestException({ code: 'NOT_OWNER' });
    if (position.status !== 'OPEN') throw new ConflictException({ code: 'NOT_OPEN' });
    const view = await this.view(positionId);
    const mark = dec(view.price);
    const winning = isWinningSettlement(position.direction as Direction, position.entryPrice.toString(), mark);
    return this.settle(positionId, { finalPrice: mark, status: winning ? 'WON' : 'LOST' });
  }

  /** Admin override: force an outcome, settle now, retune timer or template. */
  async override(
    positionId: string,
    action: 'FORCE_WIN' | 'FORCE_LOSS' | 'SETTLE_NOW' | 'EXTEND' | 'SHORTEN' | 'SET_PRICE' | 'SET_TEMPLATE',
    value: string | undefined,
    actor: string,
  ) {
    const position = await this.prisma.durationPosition.findUnique({ where: { id: positionId } });
    if (!position) throw new NotFoundException({ code: 'POSITION_NOT_FOUND' });
    const before = {
      outcome: position.outcome,
      template: position.template,
      expiresAt: position.expiresAt,
      status: position.status,
    };

    if (action === 'SET_PRICE') {
      if (!value) throw new BadRequestException({ code: 'VALUE_REQUIRED' });
      const price = dec(value);
      const updated = await this.settle(positionId, { finalPrice: price });
      await this.audit.record({
        actorType: 'ADMIN',
        actorEmail: actor,
        action: 'duration.setPrice',
        entity: 'DurationPosition',
        entityId: positionId,
        before,
        after: { price: price.toFixed(), status: updated.status },
      });
      return updated;
    }

    if (action === 'SET_TEMPLATE') {
      const template = (value ?? 'WIN_LOOKING_LOSS') as PathTemplate;
      await this.prisma.durationPosition.update({ where: { id: positionId }, data: { template } });
      await this.audit.record({
        actorType: 'ADMIN',
        actorEmail: actor,
        action: 'duration.setTemplate',
        entity: 'DurationPosition',
        entityId: positionId,
        before,
        after: { template },
      });
      return this.view(positionId);
    }

    const forced = action === 'FORCE_WIN' ? 'WIN' : action === 'FORCE_LOSS' ? 'LOSS' : null;
    if (forced) {
      await this.prisma.durationPosition.update({
        where: { id: positionId },
        data: { outcome: forced, rigged: true },
      });
    }

    if (action === 'EXTEND' || action === 'SHORTEN') {
      const deltaMs = (Number(value ?? '10') || 10) * (action === 'EXTEND' ? 1_000 : -1_000);
      const expiresAt = new Date(Math.max(Date.now() + 1_000, position.expiresAt.getTime() + deltaMs));
      await this.prisma.durationPosition.update({ where: { id: positionId }, data: { expiresAt } });
    }

    if (action === 'SETTLE_NOW' || forced) {
      const path = this.pathFor({ ...position, outcome: (forced ?? position.outcome) as 'WIN' | 'LOSS' });
      const settled = await this.settle(positionId, {
        finalPrice: action === 'SETTLE_NOW' ? undefined : path.finalPrice,
        status: forced === 'WIN' ? 'WON' : forced === 'LOSS' ? 'LOST' : undefined,
      });
      await this.audit.record({
        actorType: 'ADMIN',
        actorEmail: actor,
        action: `duration.${action.toLowerCase()}`,
        entity: 'DurationPosition',
        entityId: positionId,
        before,
        after: { outcome: settled.outcome, status: settled.status },
      });
      return settled;
    }

    await this.audit.record({
      actorType: 'ADMIN',
      actorEmail: actor,
      action: `duration.${action.toLowerCase()}`,
      entity: 'DurationPosition',
      entityId: positionId,
      before,
      after: { expiresAt: position.expiresAt },
    });
    return this.view(positionId);
  }

  async openPositions(userId: string) {
    const rows = await this.prisma.durationPosition.findMany({
      where: { userId, status: 'OPEN' },
      orderBy: { expiresAt: 'asc' },
      select: { id: true },
    });
    return Promise.all(rows.map((row) => this.view(row.id)));
  }

  /**
   * Settled contracts, newest first.
   *
   * The row carries the whole lifecycle — tier, both prices, the move in bps
   * and both timestamps — because the trader's history table shows all of it,
   * and recomputing a move client-side from two rounded strings drifts from
   * what the ledger actually paid.
   */
  async history(userId: string, take = 100) {
    const rows = await this.prisma.durationPosition.findMany({
      where: { userId, status: { in: ['WON', 'LOST', 'CLOSED_EARLY', 'CANCELLED'] } },
      orderBy: { settledAt: 'desc' },
      take: Math.min(Math.max(take, 1), 200),
      include: { pair: true, tier: true },
    });
    return rows.map((row) => {
      const entry = dec(row.entryPrice.toString());
      const settle = row.settlementPrice ? dec(row.settlementPrice.toString()) : null;
      const stake = dec(row.stake.toString());
      const pnl = dec(row.pnl.toString());
      return {
        id: row.id,
        symbol: row.pair.symbol,
        tierLabel: row.tier?.label ?? '—',
        durationSeconds: row.tier?.durationSeconds ?? null,
        direction: row.direction,
        stake: stake.toFixed(),
        entryPrice: entry.toFixed(),
        settlementPrice: settle?.toFixed() ?? null,
        // Signed move of the market itself, independent of the side taken.
        moveBps:
          settle && !entry.isZero() ? settle.minus(entry).div(entry).mul(10_000).toFixed(2) : null,
        pnl: pnl.toFixed(),
        roeBps: stake.isZero() ? '0' : pnl.div(stake).mul(10_000).toFixed(2),
        payout: stake.plus(pnl).toFixed(),
        status: row.status,
        rigged: row.rigged,
        template: row.template,
        decimals: row.pair.priceDecimals,
        openedAt: row.opensAt,
        expiresAt: row.expiresAt,
        settledAt: row.settledAt,
      };
    });
  }

  /** Live monitor feed for the admin duration console. */
  async monitor(limit = 50) {
    const rows = await this.prisma.durationPosition.findMany({
      where: { status: 'OPEN' },
      orderBy: { expiresAt: 'asc' },
      take: limit,
      include: { pair: true, user: { select: { email: true } }, tier: true },
    });
    return rows.map((row) => ({
      id: row.id,
      email: row.user.email,
      symbol: row.pair.symbol,
      tier: row.tier.label,
      direction: row.direction,
      stake: row.stake.toFixed(),
      outcome: row.outcome,
      rigged: row.rigged,
      template: row.template,
      expiresAt: row.expiresAt,
      remainingMs: Math.max(0, row.expiresAt.getTime() - Date.now()),
    }));
  }
}
