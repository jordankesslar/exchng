import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  assertBalanced,
  dec,
  normalizeJournal,
  quantizeLines,
  signedDeltas,
  type AccountRef,
  type AccountType,
  type JournalKind,
  type LedgerLine,
} from '@exchange/core';
import type { Prisma } from '@exchange/db';
import { PrismaService } from '../common/prisma.service';
import { EventsService } from '../common/events.service';

export interface PostJournalInput {
  kind: JournalKind;
  /** Business reference, unique per economic event. */
  ref: string;
  /** Idempotency key; a replay returns the original journal. */
  idempotency: string;
  userId?: string | null;
  memo?: string;
  lines: LedgerLine[];
}

const DECIMALS: Record<string, number> = {};

/**
 * The only writer of balances.
 *
 * Every mutation is a balanced journal posted inside a transaction with an
 * idempotency key, so retries and crash replays cannot double-spend. Account
 * balances are a materialized projection of the lines and are only ever moved
 * by `post`.
 */
@Injectable()
export class LedgerService {
  private readonly logger = new Logger(LedgerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  async ensureAccount(
    coinId: string,
    type: AccountType,
    userId: string | null,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const existing = await client.account.findFirst({ where: { coinId, type, userId } });
    if (existing) return existing;
    return client.account.create({ data: { coinId, type, userId } });
  }

  async accountRef(accountId: string): Promise<AccountRef> {
    const account = await this.prisma.account.findUnique({ where: { id: accountId }, include: { coin: true } });
    if (!account) throw new BadRequestException({ code: 'ACCOUNT_NOT_FOUND' });
    return { id: account.id, asset: account.coin.symbol, type: account.type as AccountType };
  }

  /** Post a journal atomically. Replays with the same key return the original. */
  async post(input: PostJournalInput) {
    const existing = await this.prisma.journalEntry.findUnique({ where: { idempotency: input.idempotency } });
    if (existing) return { journal: existing, replayed: true };

    const accounts = await this.prisma.account.findMany({
      where: { id: { in: input.lines.map((line) => line.accountId) } },
      include: { coin: { select: { symbol: true, decimals: true } } },
    });
    const byId = new Map(accounts.map((account) => [account.id, account]));
    for (const line of input.lines) {
      const account = byId.get(line.accountId);
      if (!account) throw new BadRequestException({ code: 'ACCOUNT_NOT_FOUND', accountId: line.accountId });
      if (account.coin.symbol !== line.asset) {
        throw new BadRequestException({ code: 'ASSET_MISMATCH', accountId: line.accountId });
      }
      DECIMALS[account.coin.symbol] = account.coin.decimals;
    }

    const lines = quantizeLines(normalizeJournal(input.lines), DECIMALS);
    assertBalanced(lines);

    const journal = await this.prisma.$transaction(async (tx) => {
      const created = await tx.journalEntry.create({
        data: {
          kind: input.kind,
          ref: input.ref,
          idempotency: input.idempotency,
          userId: input.userId ?? null,
          memo: input.memo,
        },
      });
      await tx.ledgerLine.createMany({
        data: lines.map((line) => ({
          journalId: created.id,
          accountId: line.accountId,
          asset: line.asset,
          side: line.side,
          amount: line.amount.toFixed(18),
        })),
      });

      const deltas = signedDeltas(
        lines,
        accounts.map((account) => ({
          id: account.id,
          asset: account.coin.symbol,
          type: account.type as AccountType,
        })),
      );
      for (const delta of deltas) {
        const result = await tx.account.update({
          where: { id: delta.accountId },
          data: { balance: { increment: delta.delta.toFixed(18) }, version: { increment: 1 } },
        });
        if (result.balance.isNegative() && result.type !== 'HOUSE' && result.type !== 'FEE') {
          this.logger.warn(`negative ${result.type} balance on ${result.id}`);
        }
      }
      return created;
    });

    await this.broadcastBalances(input.userId ?? null);
    return { journal, replayed: false };
  }

  /**
   * Recent ledger lines with their journal context, newest first. The UI shows
   * this as the account statement; the reconciliation job proves the same rows
   * net to zero per asset.
   */
  async statement(userId: string, take = 50) {
    const lines = await this.prisma.ledgerLine.findMany({
      where: { journal: { userId } },
      include: {
        journal: { select: { kind: true, ref: true, memo: true, createdAt: true } },
        account: { select: { type: true, coin: { select: { symbol: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return lines.map((line) => ({
      id: line.id,
      kind: line.journal.kind,
      ref: line.journal.ref,
      memo: line.journal.memo,
      at: line.journal.createdAt,
      type: line.account.type,
      symbol: line.account.coin.symbol,
      // Client-side accounts are debited to increase a user's holding, so the
      // sign follows the side rather than the raw amount.
      amount: dec(line.amount.toString()).mul(line.side === 'DEBIT' ? 1 : -1).toFixed(),
    }));
  }

  /** Available balance for one asset. */
  async available(userId: string, coinId: string) {
    const account = await this.prisma.account.findFirst({ where: { userId, coinId, type: 'AVAILABLE' } });
    return dec(account?.balance.toString() ?? '0');
  }

  async balances(userId: string) {
    const accounts = await this.prisma.account.findMany({
      where: { userId, type: { in: ['AVAILABLE', 'LOCKED', 'STAKED'] } },
      include: { coin: { select: { id: true, symbol: true, name: true, decimals: true, logoUrl: true } } },
    });
    return accounts.map((account) => ({
      coinId: account.coinId,
      symbol: account.coin.symbol,
      name: account.coin.name,
      decimals: account.coin.decimals,
      logoUrl: account.coin.logoUrl,
      type: account.type,
      balance: account.balance.toFixed(),
    }));
  }

  /**
   * Sum of every balance for one asset. A healthy ledger totals exactly zero
   * because every journal is balanced, which is what the reconciliation job
   * asserts and what admin dashboards surface.
   */
  async reconcile(asset: string): Promise<{ asset: string; total: string; drift: boolean }> {
    const accounts = await this.prisma.account.findMany({
      where: { coin: { symbol: asset } },
      select: { balance: true },
    });
    const total = accounts.reduce((acc, account) => acc.plus(account.balance.toString()), dec(0));
    return { asset, total: total.toFixed(), drift: !total.isZero() };
  }

  async history(userId: string, take = 50) {
    const lines = await this.prisma.ledgerLine.findMany({
      where: { account: { userId } },
      include: { journal: true, account: { include: { coin: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return lines.map((line) => ({
      id: line.id,
      kind: line.journal.kind,
      memo: line.journal.memo,
      side: line.side,
      amount: line.amount.toFixed(),
      asset: line.asset,
      accountType: line.account.type,
      at: line.createdAt,
    }));
  }

  private async broadcastBalances(userId: string | null): Promise<void> {
    if (!userId) return;
    const balances = await this.balances(userId);
    this.events.publish(`balances:${userId}`, { balances, at: Date.now() });
  }
}

