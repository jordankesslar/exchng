import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { NotificationsService } from './notifications.service';

const readSchema = z.object({ ids: z.array(z.string().uuid()).max(200) });
const uuid = z.string().uuid();

/** The signed-in trader's own notification feed. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('take') take?: string) {
    return this.notifications.list(user.id, Number(take ?? 50));
  }

  @Post('read')
  read(@CurrentUser() user: AuthUser, @Body(zod(readSchema)) body: { ids: string[] }) {
    return this.notifications.markRead(user.id, body.ids);
  }

  @Post('read-all')
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notifications.remove(user.id, uuid.parse(id));
  }
}
