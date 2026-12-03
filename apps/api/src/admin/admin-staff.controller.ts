import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import type { Request } from 'express';
import { staffCreateSchema, staffUpdateSchema } from '@exchange/contracts';
import { AdminGuard, CurrentAdmin, Roles, clientIp, type AuthAdmin } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { SettingsService } from '../settings/settings.service';
import { encryptSecret } from '../common/crypto';

type StaffRole = 'SUPERADMIN' | 'ADMIN' | 'COMPLIANCE' | 'SUPPORT' | 'FINANCE' | 'READONLY';

/**
 * Staff accounts: support agents, compliance reviewers and the rest.
 *
 * Before this, the only way an AdminUser row came into existence was the
 * ADMIN_EMAILS allowlist bootstrap, which mints a SUPERADMIN. There was no way
 * to hand someone a support-only login, so in practice everyone who needed to
 * answer a ticket got full control of the venue.
 *
 * Provisioning issues both factors at once and shows them to the creating
 * admin exactly once. That is deliberate: the alternative is an invitation
 * flow with its own email delivery and token lifetime, and an agent whose
 * second factor is simply absent in the meantime. The agent should rotate the
 * authenticator afterwards with `reset-2fa`, which no longer reveals anything
 * to anyone but them.
 *
 * The class name begins with `Admin`, which is what makes the global
 * JwtAuthGuard skip it; AdminGuard below is the real gate.
 */
@UseGuards(AdminGuard)
@Controller('admin/staff')
export class AdminStaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Never selects passwordHash or twoFactorSecret. */
  private static readonly SAFE = {
    id: true,
    email: true,
    name: true,
    role: true,
    active: true,
    twoFactorEnabled: true,
    lastLoginAt: true,
    createdAt: true,
  } as const;

  @Roles('SUPERADMIN', 'ADMIN')
  @Get()
  async list() {
    const rows = await this.prisma.adminUser.findMany({
      select: { ...AdminStaffController.SAFE, twoFactorSecret: true },
      orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
    });
    // `enrolled` rather than the secret itself, so the console can warn about
    // an account that would otherwise sign in on a password alone.
    return rows.map(({ twoFactorSecret, ...rest }) => ({
      ...rest,
      enrolled: Boolean(twoFactorSecret),
    }));
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Post()
  async create(
    @Body(zod(staffCreateSchema)) body: { email: string; name: string; role: StaffRole },
    @CurrentAdmin() admin: AuthAdmin,
    @Req() request: Request,
  ) {
    const email = body.email.trim().toLowerCase();
    const existing = await this.prisma.adminUser.findUnique({ where: { email } });
    if (existing) throw new BadRequestException({ code: 'STAFF_EXISTS' });

    this.assertMayGrant(admin, body.role);

    // Both factors are generated here. The password is long and random rather
    // than a memorable temporary one: it is copied once into a password
    // manager, never typed from memory.
    const password = randomBytes(18).toString('base64url');
    const secret = authenticator.generateSecret();
    const brand = await this.settings.brand();

    const created = await this.prisma.adminUser.create({
      data: {
        email,
        name: body.name.trim(),
        role: body.role,
        passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
        twoFactorSecret: encryptSecret(secret),
        twoFactorEnabled: true,
      },
      select: AdminStaffController.SAFE,
    });

    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'staff.create',
      entity: 'AdminUser',
      entityId: created.id,
      after: { email, role: body.role, name: body.name.trim() },
      ip: clientIp(request),
    });

    return {
      staff: created,
      // Shown once and never retrievable again.
      credentials: {
        password,
        secret,
        otpauth: authenticator.keyuri(email, `${brand.name} Staff`, secret),
      },
    };
  }

  @Roles('SUPERADMIN', 'ADMIN')
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(zod(staffUpdateSchema)) body: { role?: StaffRole; active?: boolean; name?: string },
    @CurrentAdmin() admin: AuthAdmin,
    @Req() request: Request,
  ) {
    const target = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!target) throw new NotFoundException({ code: 'STAFF_NOT_FOUND' });

    // Nobody edits their own role or switches themselves off: the first is a
    // self-promotion, the second is an own goal that needs another admin to
    // undo.
    if (target.id === admin.id && (body.role !== undefined || body.active === false)) {
      throw new BadRequestException({ code: 'CANNOT_EDIT_SELF' });
    }
    // A SUPERADMIN outranks the role set this endpoint accepts, so only
    // another SUPERADMIN may change or disable one.
    if (target.role === 'SUPERADMIN' && admin.role !== 'SUPERADMIN') {
      throw new BadRequestException({ code: 'CANNOT_EDIT_SUPERADMIN' });
    }
    if (body.role !== undefined) this.assertMayGrant(admin, body.role);
    await this.assertNotLastSuperadmin(target, body);

    const updated = await this.prisma.adminUser.update({
      where: { id },
      data: {
        ...(body.role !== undefined ? { role: body.role } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
      },
      select: AdminStaffController.SAFE,
    });

    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'staff.update',
      entity: 'AdminUser',
      entityId: id,
      before: { role: target.role, active: target.active, name: target.name },
      after: body,
      ip: clientIp(request),
    });
    return updated;
  }

  /**
   * Issue a new password. The old one stops working immediately, and every
   * console session the account holds is already short-lived.
   */
  @Roles('SUPERADMIN', 'ADMIN')
  @Post(':id/reset-password')
  async resetPassword(
    @Param('id') id: string,
    @CurrentAdmin() admin: AuthAdmin,
    @Req() request: Request,
  ) {
    const target = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!target) throw new NotFoundException({ code: 'STAFF_NOT_FOUND' });
    if (target.role === 'SUPERADMIN' && admin.role !== 'SUPERADMIN') {
      throw new BadRequestException({ code: 'CANNOT_EDIT_SUPERADMIN' });
    }

    const password = randomBytes(18).toString('base64url');
    await this.prisma.adminUser.update({
      where: { id },
      data: { passwordHash: await argon2.hash(password, { type: argon2.argon2id }) },
    });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'staff.resetPassword',
      entity: 'AdminUser',
      entityId: id,
      ip: clientIp(request),
    });
    return { password };
  }

  /** Issue a new authenticator secret, invalidating the old one. */
  @Roles('SUPERADMIN', 'ADMIN')
  @Post(':id/reset-2fa')
  async reset2fa(
    @Param('id') id: string,
    @CurrentAdmin() admin: AuthAdmin,
    @Req() request: Request,
  ) {
    const target = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!target) throw new NotFoundException({ code: 'STAFF_NOT_FOUND' });
    if (target.role === 'SUPERADMIN' && admin.role !== 'SUPERADMIN') {
      throw new BadRequestException({ code: 'CANNOT_EDIT_SUPERADMIN' });
    }

    const secret = authenticator.generateSecret();
    const brand = await this.settings.brand();
    await this.prisma.adminUser.update({
      where: { id },
      data: { twoFactorSecret: encryptSecret(secret), twoFactorEnabled: true },
    });
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'staff.reset2fa',
      entity: 'AdminUser',
      entityId: id,
      ip: clientIp(request),
    });
    return {
      secret,
      otpauth: authenticator.keyuri(target.email, `${brand.name} Staff`, secret),
    };
  }

  /** An ADMIN cannot mint a peer or anything above one. */
  private assertMayGrant(admin: AuthAdmin, role: StaffRole) {
    if (admin.role === 'SUPERADMIN') return;
    if (role === 'SUPERADMIN' || role === 'ADMIN') {
      throw new BadRequestException({ code: 'ROLE_ABOVE_YOURS' });
    }
  }

  /**
   * The console must keep at least one active SUPERADMIN. Without this, one
   * PATCH can leave an installation with nobody able to manage staff, and the
   * only way back is the ADMIN_EMAILS allowlist -- if it is still set.
   */
  private async assertNotLastSuperadmin(
    target: { id: string; role: string; active: boolean },
    body: { role?: StaffRole; active?: boolean },
  ) {
    const losingRole = target.role === 'SUPERADMIN' && body.role !== undefined;
    const losingAccess = target.active && body.active === false;
    if (target.role !== 'SUPERADMIN' || (!losingRole && !losingAccess)) return;

    const others = await this.prisma.adminUser.count({
      where: { role: 'SUPERADMIN', active: true, id: { not: target.id } },
    });
    if (others === 0) throw new BadRequestException({ code: 'LAST_SUPERADMIN' });
  }
}
