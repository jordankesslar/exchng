import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import argon2 from 'argon2';
import { authenticator } from 'otplib';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { User } from '@exchange/db';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { MailerService } from './mailer.service';
import { SettingsService } from '../settings/settings.service';
import { clientIp, type AuthUser } from '../common/auth.guard';
import { decryptSecret, encryptSecret, numericCode, randomToken, referralCode, sha256 } from '../common/crypto';
import { accessTokenTtlMs, env, refreshTokenTtlMs } from '../config';

const OTP_TTL_MS = 10 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const LOCK_THRESHOLD = 5;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  sessionId: string;
}

/**
 * Authentication.
 *
 * Argon2id hashes, hashed single-use tokens, refresh rotation with reuse
 * detection that revokes the whole session family, progressive lockout and
 * 2FA. Access tokens stay in memory on the client; the refresh token rides an
 * HttpOnly cookie scoped to the API.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    private readonly mailer: MailerService,
    private readonly settings: SettingsService,
  ) {}

  async register(input: { email: string; password: string; referralCode?: string; ip: string }) {
    const features = await this.settings.features();
    if (!features.registrationOpen) throw new BadRequestException({ code: 'REGISTRATION_CLOSED' });

    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new ConflictException({ code: 'EMAIL_TAKEN' });
    await this.rateLimit(`register:${input.ip}`, 10, 3600);

    const referrer = input.referralCode
      ? await this.prisma.user.findUnique({ where: { referralCode: input.referralCode.toUpperCase() } })
      : null;

    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }),
        referralCode: referralCode(),
        referredById: referrer?.id ?? null,
        status: 'PENDING_EMAIL',
      },
    });
    if (referrer) {
      await this.prisma.user.update({ where: { id: referrer.id }, data: { referralCount: { increment: 1 } } });
    }

    await this.issueVerificationCode(user.id, user.email);
    return { id: user.id, email: user.email, status: user.status };
  }

  async issueVerificationCode(userId: string, email: string): Promise<void> {
    const code = numericCode();
    await this.prisma.authToken.create({
      data: { userId, kind: 'EMAIL_VERIFY', hash: sha256(code), expiresAt: new Date(Date.now() + OTP_TTL_MS) },
    });
    await this.mailer.send('VERIFY_EMAIL', email, { code });
  }

  async resendVerification(email: string): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return { ok: true };
    await this.rateLimit(`verify-resend:${email}`, 5, 900);
    const recent = await this.prisma.authToken.count({
      where: { userId: user.id, kind: 'EMAIL_VERIFY', createdAt: { gt: new Date(Date.now() - 60_000) } },
    });
    if (recent > 0) throw new BadRequestException({ code: 'RESEND_COOLDOWN' });
    await this.issueVerificationCode(user.id, user.email);
    return { ok: true };
  }

  async verifyEmail(email: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new BadRequestException({ code: 'INVALID_CODE' });

    const token = await this.prisma.authToken.findFirst({
      where: { userId: user.id, kind: 'EMAIL_VERIFY', usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!token) throw new BadRequestException({ code: 'CODE_EXPIRED' });
    if (token.attempts >= MAX_VERIFY_ATTEMPTS) throw new BadRequestException({ code: 'TOO_MANY_ATTEMPTS' });

    if (token.hash !== sha256(code)) {
      await this.prisma.authToken.update({ where: { id: token.id }, data: { attempts: { increment: 1 } } });
      throw new BadRequestException({ code: 'INVALID_CODE', remaining: MAX_VERIFY_ATTEMPTS - token.attempts - 1 });
    }

    await this.prisma.authToken.update({ where: { id: token.id }, data: { usedAt: new Date() } });
    const features = await this.settings.features();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: new Date(),
        status: features.kycRequired ? 'PENDING_KYC' : 'ACTIVE',
      },
    });
    return { ok: true };
  }

  async login(
    input: { email: string; password: string; totp?: string; deviceName?: string },
    request: Request,
  ): Promise<IssuedTokens> {
    const ip = clientIp(request);
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user) throw new UnauthorizedException({ code: 'BAD_CREDENTIALS' });

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException({ code: 'LOCKED', until: user.lockedUntil });
    }
    if (user.status === 'SUSPENDED' || user.status === 'CLOSED') {
      throw new UnauthorizedException({ code: `ACCOUNT_${user.status}` });
    }

    const valid = await argon2.verify(user.passwordHash, input.password);
    if (!valid) {
      const failed = user.failedLogins + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLogins: failed,
          lockedUntil: failed >= LOCK_THRESHOLD ? new Date(Date.now() + Math.min(30, failed) * 60_000) : null,
        },
      });
      throw new UnauthorizedException({ code: 'BAD_CREDENTIALS', attemptsLeft: Math.max(0, LOCK_THRESHOLD - failed) });
    }

    if (user.twoFactorEnabled && user.twoFactorSecret) {
      if (!input.totp) throw new UnauthorizedException({ code: 'TOTP_REQUIRED' });
      if (!authenticator.check(input.totp, decryptSecret(user.twoFactorSecret))) {
        throw new UnauthorizedException({ code: 'BAD_TOTP' });
      }
    }

    // Checked after the password and the second factor, so the answer never
    // reveals whether an address is registered to someone who has not proved
    // they hold the credentials. Operators can waive it from the console while
    // mail delivery is being set up.
    if (!user.emailVerifiedAt) {
      const { emailVerificationRequired } = await this.settings.features();
      if (emailVerificationRequired) throw new UnauthorizedException({ code: 'EMAIL_UNVERIFIED' });
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date(), lastLoginIp: ip },
    });

    const tokens = await this.issueTokens(user, ip, String(request.headers['user-agent'] ?? 'unknown'), undefined);
    await this.mailer.send('LOGIN_ALERT', user.email, {
      ip,
      device: input.deviceName ?? String(request.headers['user-agent'] ?? 'unknown'),
    });
    return tokens;
  }

  /** Rotate on every refresh; a reused token revokes the whole family. */
  async refresh(rawToken: string, request: Request): Promise<IssuedTokens> {
    const session = await this.prisma.session.findFirst({
      where: { refreshHash: sha256(rawToken) },
      include: { user: true },
    });
    if (!session) throw new UnauthorizedException({ code: 'BAD_REFRESH' });

    if (session.revokedAt) {
      await this.prisma.session.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException({ code: 'REFRESH_REUSED' });
    }
    if (session.lastUsedAt.getTime() + refreshTokenTtlMs < Date.now()) {
      throw new UnauthorizedException({ code: 'REFRESH_EXPIRED' });
    }

    const next = await this.prisma.session.create({
      data: {
        userId: session.userId,
        familyId: session.familyId,
        refreshHash: sha256(randomToken(48)),
        ip: clientIp(request),
        userAgent: String(request.headers['user-agent'] ?? 'unknown'),
      },
    });
    const refreshToken = randomToken(48);
    await this.prisma.session.update({
      where: { id: next.id },
      data: { refreshHash: sha256(refreshToken) },
    });
    await this.prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date(), lastUsedAt: new Date() },
    });

    const accessToken = await this.signAccess(session.user, next.id);
    return { accessToken, refreshToken, expiresAt: Date.now() + accessTokenTtlMs, sessionId: next.id };
  }

  async logout(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  }

  async logoutAll(userId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async sessions(userId: string) {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null },
      orderBy: { lastUsedAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      ip: row.ip,
      userAgent: row.userAgent,
      geo: row.geo,
      lastUsedAt: row.lastUsedAt,
      createdAt: row.createdAt,
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<{ ok: true }> {
    await this.prisma.session.updateMany({ where: { id: sessionId, userId }, data: { revokedAt: new Date() } });
    return { ok: true };
  }

  async me(user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!row) throw new UnauthorizedException();
    return {
      id: row.id,
      email: row.email,
      status: row.status,
      kycStatus: row.kycStatus,
      kycTier: row.kycTier,
      vipLevel: row.vipLevel,
      twoFactorEnabled: row.twoFactorEnabled,
      referralCode: row.referralCode,
      language: row.language,
      timezone: row.timezone,
      createdAt: row.createdAt,
    };
  }

  async enableTwoFactor(userId: string, code: string): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.twoFactorSecret) throw new BadRequestException({ code: 'NO_PENDING_SECRET' });
    if (!authenticator.check(code, decryptSecret(user.twoFactorSecret))) {
      throw new BadRequestException({ code: 'BAD_TOTP' });
    }
    await this.prisma.user.update({ where: { id: userId }, data: { twoFactorEnabled: true } });
    await this.mailer.send('TWO_FACTOR_CHANGED', user.email, {});
    return { ok: true };
  }

  async startTwoFactor(userId: string, email: string) {
    // Enrolment replaces the secret and clears the enabled flag, so letting it
    // run while 2FA is already on would turn the second factor off from a
    // single authenticated request -- no password, no code. Disabling is the
    // only way out, and that path proves both.
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorEnabled: true },
    });
    if (current?.twoFactorEnabled) throw new BadRequestException({ code: 'ALREADY_ENABLED' });

    const secret = authenticator.generateSecret();
    const brand = await this.settings.brand();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorSecret: encryptSecret(secret), twoFactorEnabled: false },
    });
    return {
      secret,
      otpauth: authenticator.keyuri(email, brand.name, secret),
    };
  }

  async disableTwoFactor(userId: string, password: string, code: string): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    if (!(await argon2.verify(user.passwordHash, password))) {
      throw new BadRequestException({ code: 'BAD_CREDENTIALS' });
    }
    // The current code is required as well as the password. Without it a
    // stolen password alone would strip the second factor, which is the exact
    // attack the second factor exists to stop.
    if (user.twoFactorEnabled) {
      if (!user.twoFactorSecret) throw new BadRequestException({ code: 'NO_PENDING_SECRET' });
      if (!authenticator.check(code, decryptSecret(user.twoFactorSecret))) {
        throw new BadRequestException({ code: 'BAD_TOTP' });
      }
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, twoFactorSecret: null },
    });
    await this.mailer.send('TWO_FACTOR_CHANGED', user.email, {});
    return { ok: true };
  }

  async forgotPassword(email: string): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return { ok: true };
    await this.rateLimit(`forgot:${email}`, 5, 900);
    const token = randomToken(32);
    await this.prisma.authToken.create({
      data: { userId: user.id, kind: 'PASSWORD_RESET', hash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
    });
    await this.mailer.send('RESET_PASSWORD', email, { link: `${env.APP_URL}/reset?token=${token}` });
    return { ok: true };
  }

  async resetPassword(token: string, password: string): Promise<{ ok: true }> {
    const row = await this.prisma.authToken.findFirst({
      where: { hash: sha256(token), kind: 'PASSWORD_RESET', usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (!row) throw new BadRequestException({ code: 'TOKEN_INVALID' });
    await this.prisma.authToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await this.prisma.user.update({
      where: { id: row.userId },
      data: { passwordHash: await argon2.hash(password, { type: argon2.argon2id }) },
    });
    await this.logoutAll(row.userId);
    return { ok: true };
  }

  private async issueTokens(
    user: User,
    ip: string,
    userAgent: string,
    familyId: string | undefined,
  ): Promise<IssuedTokens> {
    const refreshToken = randomToken(48);
    const session = await this.prisma.session.create({
      data: { userId: user.id, familyId: familyId ?? randomUUID(), refreshHash: sha256(refreshToken), ip, userAgent },
    });
    const accessToken = await this.signAccess(user, session.id);
    return { accessToken, refreshToken, expiresAt: Date.now() + accessTokenTtlMs, sessionId: session.id };
  }

  private signAccess(user: User, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      {
        sub: user.id,
        email: user.email,
        status: user.status,
        kycTier: user.kycTier,
        vipLevel: user.vipLevel,
        sid: sessionId,
        typ: 'access',
      },
      { secret: env.JWT_ACCESS_SECRET, expiresIn: env.ACCESS_TOKEN_TTL },
    );
  }

  private async rateLimit(key: string, limit: number, ttlSeconds: number): Promise<void> {
    const hits = await this.redis.incr(`rl:${key}`, ttlSeconds);
    if (hits > limit) throw new BadRequestException({ code: 'RATE_LIMITED', retryAfter: ttlSeconds });
  }

}

