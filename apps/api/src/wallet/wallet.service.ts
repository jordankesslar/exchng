import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { authenticator } from 'otplib';
import { computeFee, dec } from '@exchange/core';
import { PrismaService } from '../common/prisma.service';
import { LedgerService } from '../ledger/ledger.service';
import { MailerService } from '../auth/mailer.service';
import { decryptSecret, numericCode, sha256 } from '../common/crypto';

/** Deposits, withdrawals and the per-user address book. */
@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly mailer: MailerService,
  ) {}

  async depositAddress(userId: string, coinId: string, networkId: string) {
    const network = await this.prisma.network.findUnique({ where: { id: networkId }, include: { coin: true } });
    if (!network || network.coinId !== coinId) throw new NotFoundException({ code: 'NETWORK_NOT_FOUND' });
    if (!network.enabled || !network.coin.depositEnabled) throw new BadRequestException({ code: 'DEPOSITS_DISABLED' });

    const existing = await this.prisma.depositAddress.findFirst({ where: { userId, coinId, networkId, enabled: true } });
    if (existing) return existing;

    const shared = await this.prisma.depositAddress.findFirst({
      where: { coinId, networkId, enabled: true, scope: 'SHARED' },
    });
    if (shared) return shared;

    return this.prisma.depositAddress.create({
      data: {
        coinId,
        networkId,
        address: `addr_${userId.slice(0, 8)}_${Date.now().toString(36)}`,
        scope: 'USER',
        userId,
      },
    });
  }

  networks(coinId: string) {
    return this.prisma.network.findMany({
      where: { coinId, enabled: true },
      // chainId and the token contract are shown on the deposit screen so a
      // trader can check they are on the right chain before sending.
      select: {
        id: true,
        name: true,
        chain: true,
        chainId: true,
        contractAddress: true,
        requiredConfirmations: true,
      },
    });
  }

  /**
   * The trader's deposit history, flattened.
   *
   * The raw rows carry whole Coin and Network records, which the wallet screen
   * does not need and which bury the three fields it does: which asset, how
   * far through confirmation, and when. Shaping it here keeps the client from
   * reaching into relations to find a ticker.
   */
  async deposits(userId: string) {
    const rows = await this.prisma.deposit.findMany({
      where: { userId },
      include: { coin: { select: { symbol: true } }, network: { select: { name: true, requiredConfirmations: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      asset: row.coin.symbol,
      network: row.network.name,
      amount: row.amount.toFixed(),
      confirmations: row.confirmations,
      requiredConfirmations: row.network.requiredConfirmations,
      status: row.status,
      txHash: row.txHash,
      creditedAt: row.creditedAt,
      createdAt: row.createdAt,
    }));
  }

  /**
   * Credit a deposit by tx hash. Idempotent on `txHash:coin`, which is what the
   * chain scanners call once a transfer reaches its confirmation threshold.
   */
  async credit(userId: string, coinId: string, networkId: string, txHash: string, amount: string, confirmations = 99) {
    const coin = await this.prisma.coin.findUnique({ where: { id: coinId } });
    if (!coin) throw new NotFoundException({ code: 'COIN_NOT_FOUND' });
    const existing = await this.prisma.deposit.findFirst({ where: { txHash, coinId } });
    if (existing) return existing;

    const value = dec(amount);
    const deposit = await this.prisma.deposit.create({
      data: {
        userId,
        coinId,
        networkId,
        txHash,
        amount: value.toFixed(18),
        confirmations,
        status: confirmations >= 1 ? 'COMPLETED' : 'CONFIRMING',
        creditedAt: new Date(),
      },
    });

    const house = await this.ledger.ensureAccount(coinId, 'HOUSE', null);
    const available = await this.ledger.ensureAccount(coinId, 'AVAILABLE', userId);
    const journal = await this.ledger.post({
      kind: 'DEPOSIT',
      ref: `deposit:${deposit.id}`,
      idempotency: `deposit:${txHash}:${coin.symbol}`,
      userId,
      memo: `Deposit ${coin.symbol}`,
      lines: [
        { accountId: house.id, asset: coin.symbol, side: 'CREDIT', amount: value },
        { accountId: available.id, asset: coin.symbol, side: 'DEBIT', amount: value },
      ],
    });
    await this.prisma.deposit.update({ where: { id: deposit.id }, data: { journalId: journal.journal.id } });
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user) await this.mailer.send('DEPOSIT_CONFIRMED', user.email, { amount: value.toFixed(), asset: coin.symbol });
    return deposit;
  }

  async requestWithdrawal(
    userId: string,
    user: { twoFactorSecret?: string | null; twoFactorEnabled: boolean },
    input: { coinId: string; networkId: string; amount: string; address: string; memo?: string; totp: string },
  ) {
    const coin = await this.prisma.coin.findUnique({ where: { id: input.coinId } });
    if (!coin) throw new NotFoundException({ code: 'COIN_NOT_FOUND' });
    if (!coin.withdrawEnabled || coin.maintenance) throw new BadRequestException({ code: 'WITHDRAWALS_DISABLED' });

    if (user.twoFactorEnabled && user.twoFactorSecret) {
      if (!authenticator.check(input.totp, decryptSecret(user.twoFactorSecret))) {
        throw new BadRequestException({ code: 'BAD_TOTP' });
      }
    }

    const amount = dec(input.amount);
    if (amount.lessThan(coin.minWithdraw.toString())) {
      throw new BadRequestException({ code: 'BELOW_MIN_WITHDRAW', min: coin.minWithdraw.toFixed() });
    }
    const fee = computeFee(amount, dec(coin.withdrawFeeBps), coin.decimals).plus(coin.withdrawFee.toString());
    const total = amount.plus(fee);
    const available = await this.ledger.available(userId, coin.id);
    if (available.lessThan(total)) throw new BadRequestException({ code: 'INSUFFICIENT_FUNDS' });

    const from = await this.ledger.ensureAccount(coin.id, 'AVAILABLE', userId);
    const locked = await this.ledger.ensureAccount(coin.id, 'LOCKED', userId);
    await this.ledger.post({
      kind: 'WITHDRAWAL',
      ref: `withdraw-lock:${userId}:${Date.now()}`,
      idempotency: `withdraw-lock:${userId}:${Date.now()}:${amount.toFixed()}`,
      userId,
      memo: `Withdrawal lock ${coin.symbol}`,
      lines: [
        { accountId: from.id, asset: coin.symbol, side: 'CREDIT', amount: total },
        { accountId: locked.id, asset: coin.symbol, side: 'DEBIT', amount: total },
      ],
    });

    const withdrawal = await this.prisma.withdrawal.create({
      data: {
        userId,
        coinId: coin.id,
        networkId: input.networkId,
        amount: amount.toFixed(18),
        fee: fee.toFixed(18),
        address: input.address,
        memo: input.memo,
        status: 'PENDING',
      },
    });

    const email = (await this.prisma.user.findUnique({ where: { id: userId } }))?.email ?? '';
    const code = numericCode();
    await this.prisma.authToken.create({
      data: {
        userId,
        kind: `WITHDRAWAL_CONFIRM:${withdrawal.id}`,
        hash: sha256(code),
        expiresAt: new Date(Date.now() + 15 * 60_000),
      },
    });
    await this.mailer.send('WITHDRAWAL_CONFIRM', email, {
      amount: amount.toFixed(),
      asset: coin.symbol,
      address: input.address,
      code,
    });
    return withdrawal;
  }

  async confirmWithdrawal(userId: string, withdrawalId: string, code: string) {
    const withdrawal = await this.prisma.withdrawal.findUnique({ where: { id: withdrawalId } });
    if (!withdrawal || withdrawal.userId !== userId) throw new NotFoundException({ code: 'WITHDRAWAL_NOT_FOUND' });
    if (withdrawal.status !== 'PENDING') throw new BadRequestException({ code: 'NOT_PENDING' });

    const token = await this.prisma.authToken.findFirst({
      where: { userId, kind: `WITHDRAWAL_CONFIRM:${withdrawalId}`, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!token || token.hash !== sha256(code)) throw new BadRequestException({ code: 'BAD_CODE' });

    await this.prisma.authToken.update({ where: { id: token.id }, data: { usedAt: new Date() } });
    return this.prisma.withdrawal.update({
      where: { id: withdrawalId },
      data: { status: 'EMAIL_CONFIRMED', emailConfirmedAt: new Date() },
    });
  }

  /** Admin approval: burn the lock to the house, keeping the ledger flat. */
  async settleWithdrawal(withdrawalId: string, txHash?: string) {
    const withdrawal = await this.prisma.withdrawal.findUnique({
      where: { id: withdrawalId },
      include: { coin: true },
    });
    if (!withdrawal) throw new NotFoundException({ code: 'WITHDRAWAL_NOT_FOUND' });
    if (!['PENDING', 'EMAIL_CONFIRMED', 'APPROVED'].includes(withdrawal.status)) {
      throw new BadRequestException({ code: 'NOT_SETTLEABLE' });
    }

    const locked = await this.ledger.ensureAccount(withdrawal.coinId, 'LOCKED', withdrawal.userId);
    const house = await this.ledger.ensureAccount(withdrawal.coinId, 'HOUSE', null);
    const feeAccount = await this.ledger.ensureAccount(withdrawal.coinId, 'FEE', null);
    const total = dec(withdrawal.amount.toString()).plus(withdrawal.fee.toString());
    const asset = withdrawal.coin.symbol;

    const journal = await this.ledger.post({
      kind: 'WITHDRAWAL',
      ref: `withdraw:${withdrawal.id}`,
      idempotency: `withdraw-settle:${withdrawal.id}`,
      userId: withdrawal.userId,
      memo: `Withdrawal ${asset}`,
      lines: [
        { accountId: locked.id, asset, side: 'CREDIT', amount: total },
        { accountId: house.id, asset, side: 'DEBIT', amount: dec(withdrawal.amount.toString()) },
        { accountId: feeAccount.id, asset, side: 'DEBIT', amount: dec(withdrawal.fee.toString()) },
      ],
    });

    const updated = await this.prisma.withdrawal.update({
      where: { id: withdrawal.id },
      data: { status: 'COMPLETED', txHash, journalId: journal.journal.id },
    });
    const user = await this.prisma.user.findUnique({ where: { id: withdrawal.userId } });
    if (user) await this.mailer.send('WITHDRAWAL_APPROVED', user.email, { amount: withdrawal.amount.toFixed(), asset });
    return updated;
  }

  /** Reject: release the lock back to available. */
  async rejectWithdrawal(withdrawalId: string, reason: string) {
    const withdrawal = await this.prisma.withdrawal.findUnique({
      where: { id: withdrawalId },
      include: { coin: true },
    });
    if (!withdrawal) throw new NotFoundException({ code: 'WITHDRAWAL_NOT_FOUND' });
    const locked = await this.ledger.ensureAccount(withdrawal.coinId, 'LOCKED', withdrawal.userId);
    const available = await this.ledger.ensureAccount(withdrawal.coinId, 'AVAILABLE', withdrawal.userId);
    const total = dec(withdrawal.amount.toString()).plus(withdrawal.fee.toString());

    await this.ledger.post({
      kind: 'WITHDRAWAL_REVERSAL',
      ref: `withdraw-reject:${withdrawal.id}`,
      idempotency: `withdraw-reject:${withdrawal.id}`,
      userId: withdrawal.userId,
      memo: `Withdrawal rejected: ${reason}`,
      lines: [
        { accountId: locked.id, asset: withdrawal.coin.symbol, side: 'CREDIT', amount: total },
        { accountId: available.id, asset: withdrawal.coin.symbol, side: 'DEBIT', amount: total },
      ],
    });
    return this.prisma.withdrawal.update({
      where: { id: withdrawalId },
      data: { status: 'REJECTED', rejectReason: reason },
    });
  }

  async withdrawals(userId: string) {
    const rows = await this.prisma.withdrawal.findMany({
      where: { userId },
      include: { coin: { select: { symbol: true } }, network: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      asset: row.coin.symbol,
      network: row.network.name,
      amount: row.amount.toFixed(),
      fee: row.fee.toFixed(),
      address: row.address,
      memo: row.memo,
      status: row.status,
      txHash: row.txHash,
      // Whether the email step is still outstanding is the one thing a trader
      // asks about a pending withdrawal, so it is on the row.
      emailConfirmed: row.emailConfirmedAt !== null,
      rejectReason: row.rejectReason,
      createdAt: row.createdAt,
    }));
  }

  addressBook(userId: string) {
    return this.prisma.withdrawalAddress.findMany({ where: { userId }, include: { coin: true, network: true } });
  }

  addAddress(
    userId: string,
    input: { coinId: string; networkId: string; address: string; memo?: string; label: string },
  ) {
    return this.prisma.withdrawalAddress.create({ data: { userId, ...input } });
  }

  removeAddress(userId: string, id: string) {
    return this.prisma.withdrawalAddress.deleteMany({ where: { id, userId } });
  }
}


