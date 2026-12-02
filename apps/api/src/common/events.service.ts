import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { RedisService } from './redis.service';

/**
 * Fan-out hub for real-time channels.
 *
 * In-process listeners (the WebSocket gateway runs in the same deployment in
 * dev) plus a Redis publish for every other node. Channels follow the public
 * contract: `ticker:{pair}`, `book:{pair}`, `trades:{pair}`, `orders:{user}`,
 * `positions:{user}`, `duration:{positionId}`, `balances:{user}`,
 * `notifications:{user}` and `system`.
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);
  private readonly local = new EventEmitter();
  private readonly batches = new Map<string, unknown[]>();

  constructor(private readonly redis: RedisService) {
    this.local.setMaxListeners(0);
  }

  /** Immediate publish. */
  publish(channel: string, payload: unknown): void {
    this.local.emit(channel, payload);
    void this.redis.publish(`ws:${channel}`, payload);
  }

  /** Coalesced publish, used for high-frequency ticker and book deltas. */
  publishBatched(channel: string, payload: unknown, windowMs: number): void {
    const buffer = this.batches.get(channel) ?? [];
    buffer.push(payload);
    this.batches.set(channel, buffer);
    if (buffer.length > 1) return;
    setTimeout(() => {
      const flush = this.batches.get(channel) ?? [];
      this.batches.delete(channel);
      if (flush.length === 0) return;
      const out = flush.length === 1 ? flush[0] : flush;
      this.publish(channel, out);
    }, windowMs);
  }

  subscribe(channel: string, handler: (payload: unknown) => void): () => void {
    this.local.on(channel, handler);
    return () => this.local.off(channel, handler);
  }

  channels(): string[] {
    this.local.eventNames().map(String);
    return this.local.eventNames().map(String);
  }

  private warn(error: unknown): void {
    this.logger.warn(`fan-out failure: ${String(error)}`);
  }
}
