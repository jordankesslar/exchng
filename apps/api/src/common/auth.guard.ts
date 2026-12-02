import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { env } from '../config';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES, roles);

export interface AuthUser {
  id: string;
  email: string;
  status: string;
  kycTier: number;
  vipLevel: number;
  sessionId?: string;
}

export interface AuthAdmin {
  id: string;
  email: string;
  role: string;
  impersonatingUserId?: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  admin?: AuthAdmin;
}

export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): AuthUser => {
  const request = context.switchToHttp().getRequest<AuthedRequest>();
  if (!request.user) throw new UnauthorizedException();
  return request.user;
});

export const CurrentAdmin = createParamDecorator((_data: unknown, context: ExecutionContext): AuthAdmin => {
  const request = context.switchToHttp().getRequest<AuthedRequest>();
  if (!request.admin) throw new UnauthorizedException();
  return request.admin;
});

/** Request metadata for audit rows. */
export const ClientMeta = createParamDecorator((_data: unknown, context: ExecutionContext): { ip: string; userAgent: string } => {
  const request = context.switchToHttp().getRequest<Request>();
  return { ip: clientIp(request), userAgent: String(request.headers['user-agent'] ?? 'unknown') };
});

/** Verifies the short-lived access token carried in the Authorization header. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Admin routes carry their own bearer token scheme (`:admin` secret) and are
    // authorized by AdminGuard. Running this guard on them would reject every
    // staff request with BAD_TOKEN, so they are skipped here.
    if (context.getClass().name.startsWith('Admin')) return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const token = bearer(request);
    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException({ code: 'NO_TOKEN' });
    }
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        email: string;
        status: string;
        kycTier: number;
        vipLevel: number;
        sid: string;
        typ: string;
      }>(token, { secret: env.JWT_ACCESS_SECRET });
      if (payload.typ !== 'access') throw new Error('wrong token type');
      request.user = {
        id: payload.sub,
        email: payload.email,
        status: payload.status,
        kycTier: payload.kycTier,
        vipLevel: payload.vipLevel,
        sessionId: payload.sid,
      };
      return true;
    } catch {
      if (isPublic) return true;
      throw new UnauthorizedException({ code: 'BAD_TOKEN' });
    }
  }
}

/** Admin auth: short token, mandatory 2FA at login and an optional IP allowlist. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const ip = clientIp(request);
    const allowlist = env.ADMIN_IP_ALLOWLIST.split(',').map((entry) => entry.trim()).filter(Boolean);
    if (allowlist.length > 0 && !allowlist.some((entry) => ip.startsWith(entry) || entry === ip)) {
      throw new ForbiddenException({ code: 'IP_NOT_ALLOWED' });
    }

    const token = bearer(request);
    if (!token) throw new UnauthorizedException({ code: 'NO_TOKEN' });
    let payload: { sub: string; email: string; role: string; typ: string; act?: string };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: `${env.JWT_ACCESS_SECRET}:admin` });
    } catch {
      throw new UnauthorizedException({ code: 'BAD_TOKEN' });
    }
    if (payload.typ !== 'admin') throw new UnauthorizedException({ code: 'BAD_TOKEN' });
    request.admin = { id: payload.sub, email: payload.email, role: payload.role, impersonatingUserId: payload.act };

    const required = this.reflector.getAllAndOverride<string[]>(ROLES, [context.getHandler(), context.getClass()]);
    if (required && required.length > 0 && !required.includes(payload.role)) {
      throw new ForbiddenException({ code: 'ROLE_REQUIRED', required });
    }
    return true;
  }
}

export function bearer(request: Request): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function clientIp(request: Request): string {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) return forwarded.split(',')[0]?.trim() ?? 'unknown';
  return request.ip ?? 'unknown';
}
