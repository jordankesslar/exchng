import { Body, Controller, Delete, Get, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  changePasswordSchema,
  disable2faSchema,
  enable2faSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  sessionRevokeSchema,
  verifyEmailSchema,
} from '@exchange/contracts';
import { AuthService } from './auth.service';
import { Public, CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { isProduction, refreshTokenTtlMs } from '../config';

const REFRESH_COOKIE = 'xch_rt';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  register(@Body(zod(registerSchema)) body: { email: string; password: string; referralCode?: string }, @Req() request: Request) {
    return this.auth.register({ ...body, ip: request.ip ?? 'unknown' });
  }

  @Public()
  @Post('verify')
  verify(@Body(zod(verifyEmailSchema)) body: { email: string; code: string }) {
    return this.auth.verifyEmail(body.email, body.code);
  }

  @Public()
  @Post('verify/resend')
  resend(@Body(zod(resendVerificationSchema)) body: { email: string }) {
    return this.auth.resendVerification(body.email);
  }

  @Public()
  @Post('login')
  async login(
    @Body(zod(loginSchema)) body: { email: string; password: string; totp?: string; deviceName?: string },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.auth.login(body, request);
    this.setRefreshCookie(response, tokens.refreshToken);
    return { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt };
  }

  @Public()
  @Post('refresh')
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const raw = (request.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
    if (!raw) throw new UnauthorizedException({ code: 'NO_REFRESH' });
    const tokens = await this.auth.refresh(raw, request);
    this.setRefreshCookie(response, tokens.refreshToken);
    return { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt };
  }

  @Post('logout')
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) response: Response) {
    if (user.sessionId) await this.auth.logout(user.sessionId);
    response.clearCookie(REFRESH_COOKIE, { path: '/auth' });
    return { ok: true };
  }

  @Post('logout-all')
  async logoutAll(@CurrentUser() user: AuthUser) {
    await this.auth.logoutAll(user.id);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  @Get('sessions')
  sessions(@CurrentUser() user: AuthUser) {
    return this.auth.sessions(user.id);
  }

  @Delete('sessions/:sessionId')
  revoke(@CurrentUser() user: AuthUser, @Param('sessionId') sessionId: string) {
    return this.auth.revokeSession(user.id, sessionId);
  }

  @Post('2fa/start')
  start2fa(@CurrentUser() user: AuthUser) {
    return this.auth.startTwoFactor(user.id, user.email);
  }

  @Post('2fa/enable')
  enable2fa(@CurrentUser() user: AuthUser, @Body(zod(enable2faSchema)) body: { code: string }) {
    return this.auth.enableTwoFactor(user.id, body.code);
  }

  @Post('2fa/disable')
  disable2fa(@CurrentUser() user: AuthUser, @Body(zod(disable2faSchema)) body: { password: string; code: string }) {
    return this.auth.disableTwoFactor(user.id, body.password, body.code);
  }

  @Public()
  @Post('forgot-password')
  forgot(@Body(zod(forgotPasswordSchema)) body: { email: string }) {
    return this.auth.forgotPassword(body.email);
  }

  @Public()
  @Post('reset-password')
  reset(@Body(zod(resetPasswordSchema)) body: { token: string; password: string }) {
    return this.auth.resetPassword(body.token, body.password);
  }

  private setRefreshCookie(response: Response, token: string): void {
    response.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: isProduction,
      path: '/auth',
      maxAge: refreshTokenTtlMs,
    });
  }
}

export { REFRESH_COOKIE };
