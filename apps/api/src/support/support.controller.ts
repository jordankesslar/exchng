import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, AdminGuard, CurrentAdmin, type AuthUser, type AuthAdmin } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { SupportService } from './support.service';

const messageSchema = z.object({ body: z.string().trim().min(1).max(2_000) });
const uuid = z.string().uuid();

/** The signed-in trader's own support thread. */
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('thread')
  async thread(@CurrentUser() user: AuthUser) {
    const items = await this.support.thread(user.id);
    // Opening the thread marks staff replies as seen.
    await this.support.markRead(user.id, true);
    return { items };
  }

  @Post('thread')
  post(@CurrentUser() user: AuthUser, @Body(zod(messageSchema)) body: { body: string }) {
    return this.support.post(user.id, body.body, { admin: false });
  }
}

/** Staff side of the same conversations. */
@UseGuards(AdminGuard)
@Controller('admin/support')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get('threads')
  async threads(@Query('take') take?: string) {
    const items = await this.support.threads(Math.min(Math.max(Number(take ?? 50), 1), 200));
    return { items };
  }

  @Get('threads/:userId')
  async thread(@Param('userId') userId: string) {
    const id = uuid.parse(userId);
    const items = await this.support.thread(id);
    await this.support.markRead(id, false);
    return { items };
  }

  @Post('threads/:userId')
  reply(
    @Param('userId') userId: string,
    @Body(zod(messageSchema)) body: { body: string },
    @CurrentAdmin() admin: AuthAdmin,
  ) {
    return this.support.post(uuid.parse(userId), body.body, {
      admin: true,
      name: admin.email,
    });
  }
}
