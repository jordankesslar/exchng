import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DurationService } from './duration.service';
import { env } from '../config';

/**
 * 250ms duration engine loop.
 *
 * Runs in-process by default; `ENGINE_INLINE_DURATION=false` hands the loop to
 * the dedicated `apps/duration` worker, which calls the same service. Each pass
 * settles due positions before advancing live ones.
 */
@Injectable()
export class DurationEngine implements OnModuleInit {
  private readonly logger = new Logger(DurationEngine.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly duration: DurationService) {}

  onModuleInit(): void {
    if (!env.ENGINE_INLINE_DURATION) return;
    this.start();
  }

  start(): void {
    if (this.timer) return;
    const tickMs = Math.max(env.DURATION_TICK_MS, 100);
    this.logger.log(`duration engine running every ${tickMs}ms`);
    this.timer = setInterval(() => void this.frame(), tickMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async frame(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.duration.scan();
    } catch (error) {
      this.logger.error(`frame failed: ${String(error)}`);
    } finally {
      this.busy = false;
    }
  }
}
