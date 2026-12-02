import { Controller, Get } from '@nestjs/common';
import { Public } from './common/auth.guard';
import { PrismaService } from './common/prisma.service';
import { RedisService } from './common/redis.service';
import { PriceService } from './price/price.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly prices: PriceService,
  ) {}

  @Public()
  @Get()
  async health() {
    const [db, engines] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      this.prisma.engineHeartbeat.findMany().catch(() => []),
    ]);
    const tickers = await this.prices.tickers().catch(() => []);
    const fresh = tickers.filter((ticker) => !ticker.stale).length;
    return {
      status: db ? 'ok' : 'degraded',
      db,
      redis: this.redis.isHealthy,
      priceCacheHitRate: tickers.length === 0 ? 0 : fresh / tickers.length,
      engines,
      at: new Date().toISOString(),
    };
  }

  @Public()
  @Get('metrics')
  async metrics() {
    const [users, orders, positions, openDurations] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.order.count(),
      this.prisma.position.count(),
      this.prisma.durationPosition.count({ where: { status: 'OPEN' } }),
    ]);
    const lines = [
      `exchange_users_total ${users}`,
      `exchange_orders_total ${orders}`,
      `exchange_positions_total ${positions}`,
      `exchange_duration_open ${openDurations}`,
      `exchange_queue_depth{queue="kyc"} ${await this.prisma.kycApplication.count({ where: { status: 'IN_REVIEW' } })}`,
      `exchange_queue_depth{queue="withdrawals"} ${await this.prisma.withdrawal.count({ where: { status: 'PENDING' } })}`,
    ];
    return lines.join('\n');
  }
}
