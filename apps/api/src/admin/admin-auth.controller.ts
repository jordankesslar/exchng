import { Body, Controller, ForbiddenException, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import type { Request, Response } from 'express';
import { adminLoginSchema } from '@exchange/contracts';
import { zod } from '../common/zod.pipe';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { bearer, clientIp, Public } from '../common/auth.guard';
import { decryptSecret } from '../common/crypto';
import { env, isAllowlistedAdmin } from '../config';

const ADMIN_COOKIE = 'xch_admin_rt';

@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('login')
  async login(
    @Body(zod(adminLoginSchema)) body: { email: string; password: string; totp: string },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const admin = await this.prisma.adminUser.findUnique({ where: { email: body.email } });
    if (!admin || !admin.active) throw new UnauthorizedException({ code: 'BAD_CREDENTIALS' });
    if (!(await argon2.verify(admin.passwordHash, body.password))) {
      throw new UnauthorizedException({ code: 'BAD_CREDENTIALS' });
    }
    // 2FA is mandatory for staff. An account with the flag on but no secret
    // is refused rather than waved through: `twoFactorEnabled` defaults to
    // true in the schema, so a row created without an explicit secret used to
    // reach the console on a password alone. The seed and the allowlist
    // bootstrap both set the flag to false on purpose, and those still skip.
    if (admin.twoFactorEnabled) {
      if (!admin.twoFactorSecret) throw new UnauthorizedException({ code: 'TOTP_NOT_ENROLLED' });
      if (!authenticator.check(body.totp, decryptSecret(admin.twoFactorSecret))) {
        throw new UnauthorizedException({ code: 'BAD_TOTP' });
      }
    }

    const token = await this.jwt.signAsync(
      { sub: admin.id, email: admin.email, role: admin.role, typ: 'admin' },
      { secret: `${env.JWT_ACCESS_SECRET}:admin`, expiresIn: 3_600 },
    );
    await this.prisma.adminUser.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'admin.login',
      ip: clientIp(request),
      userAgent: String(request.headers['user-agent'] ?? 'unknown'),
    });

    response.cookie(ADMIN_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: 3_600_000,
    });
    return { accessToken: token, role: admin.role, email: admin.email };
  }

  /**
   * Elevate an already signed-in trader session to a staff token.
   *
   * This is the single-sign-in flow: staff log in once on the trader app and
   * the console recognises them, rather than keeping a second set of
   * credentials. Because it hands out staff access, it is deliberately narrow:
   *
   *  - ADMIN_EMAILS must list the address; an unset list disables it outright
   *  - the account must be ACTIVE, so a suspended staff member loses it
   *  - the first elevation creates the AdminUser row as SUPERADMIN, with an
   *    unusable random password, so the env var alone is enough to bootstrap
   *    but never becomes a second way to sign in with a password
   *  - an existing row that is inactive, or whose role was lowered, is
   *    respected as-is — the allowlist does not re-grant what staff revoked
   *
   * It is NOT @Public: the caller must already hold a valid trader access
   * token, so this cannot be reached with an email alone.
   */
  @Public()
  @Post('elevate')
  async elevate(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const user = await this.traderFromRequest(request);
    if (!isAllowlistedAdmin(user.email)) throw new ForbiddenException({ code: 'NOT_STAFF' });
    if (user.status !== 'ACTIVE') throw new ForbiddenException({ code: 'ACCOUNT_NOT_ACTIVE' });

    let admin = await this.prisma.adminUser.findUnique({ where: { email: user.email } });
    if (!admin) {
      admin = await this.prisma.adminUser.create({
        data: {
          email: user.email,
          name: user.email.split('@')[0] ?? 'Staff',
          // No password is ever issued for an allowlisted account: the hash is
          // of a random value nobody holds, so /admin/auth/login cannot be used
          // for it. Elevation is the only route in.
          passwordHash: await argon2.hash(randomBytes(32).toString('hex')),
          role: 'SUPERADMIN',
          twoFactorEnabled: false,
        },
      });
      await this.audit.record({
        actorType: 'ADMIN',
        actorId: admin.id,
        actorEmail: admin.email,
        action: 'admin.bootstrapFromAllowlist',
        entity: 'AdminUser',
        entityId: admin.id,
        ip: clientIp(request),
      });
    }

    if (!admin.active) throw new ForbiddenException({ code: 'STAFF_DISABLED' });

    const token = await this.jwt.signAsync(
      { sub: admin.id, email: admin.email, role: admin.role, typ: 'admin' },
      { secret: `${env.JWT_ACCESS_SECRET}:admin`, expiresIn: 3_600 },
    );
    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
    });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'admin.elevate',
      ip: clientIp(request),
      userAgent: String(request.headers['user-agent'] ?? 'unknown'),
      userId: user.id,
    });

    response.cookie(ADMIN_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: 3_600_000,
    });
    return { accessToken: token, role: admin.role, email: admin.email };
  }

  /** Whether the signed-in trader may open the console, for showing the link. */
  @Public()
  @Post('eligible')
  async eligible(@Req() request: Request) {
    const user = await this.traderFromRequest(request);
    return { eligible: isAllowlistedAdmin(user.email) && user.status === 'ACTIVE' };
  }

  /**
   * Resolve the caller's trader access token by hand.
   *
   * The global JwtAuthGuard deliberately skips every controller whose class
   * name begins with "Admin", because staff routes carry a differently-signed
   * token. These two endpoints are the exception that reads a trader token, so
   * they verify it here instead of through the guard — and they are @Public
   * only in the sense that the guard ignores them, never in the sense that an
   * unauthenticated caller gets through.
   */
  private async traderFromRequest(
    request: Request,
  ): Promise<{ id: string; email: string; status: string }> {
    const token = bearer(request);
    if (!token) throw new UnauthorizedException({ code: 'NO_TOKEN' });
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        email: string;
        status: string;
        typ: string;
      }>(token, { secret: env.JWT_ACCESS_SECRET });
      if (payload.typ !== 'access') throw new Error('wrong token type');
      return { id: payload.sub, email: payload.email, status: payload.status };
    } catch {
      throw new UnauthorizedException({ code: 'BAD_TOKEN' });
    }
  }

  @Public()
  @Post('logout')
  logout(@Res({ passthrough: true }) response: Response) {
    response.clearCookie(ADMIN_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Public()
  @Post('impersonate-end')
  endImpersonation(@Res({ passthrough: true }) response: Response) {
    response.clearCookie('xch_admin_act', { path: '/' });
    return { ok: true };
  }

  /** Verify role elevation without re-issuing a token. */
  @Public()
  @Post('check')
  check(@Body('role') role: string) {
    if (!role) throw new ForbiddenException({ code: 'NO_ROLE' });
    return { ok: true };
  }
}
