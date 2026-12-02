import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { env } from '../config';

/**
 * Redis access layer: cache, rate limits, presence and cross-node fan-out.
 *
 * A single connection is reused; subscribers create their own, which is an
 * ioredis requirement. When Redis is unreachable the service degrades to an
 * in-process map so a demo never hard-fails on the cache.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private readonly memory = new Map<string, { value: string; expiresAt: number }>();
  private healthy = false;

  constructor() {
    this.client = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 2 });
    this.client
      .connect()
      .then(() => {
        this.healthy = true;
        this.logger.log('redis connected');
      })
      .catch((error: Error) => {
        this.logger.warn(`redis unavailable, falling back to memory: ${error.message}`);
        this.client = null;
      });
  }

  async get(key: string): Promise<string | null> {
    if (this.client) {
      try {
        return await this.client.get(key);
      } catch {
        /* fall through to memory */
      }
    }
    const hit = this.memory.get(key);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return hit.value;
  }

  async set(key: string, value: string, ttlSeconds = 60): Promise<void> {
    if (this.client) {
      try {
        await this.client.set(key, value, 'EX', ttlSeconds);
        return;
      } catch {
        /* fall through to memory */
      }
    }
    this.memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(...keys: string[]): Promise<void> {
    if (this.client && keys.length > 0) {
      try {
        await this.client.del(...keys);
      } catch {
        /* ignore */
      }
    }
    for (const key of keys) this.memory.delete(key);
  }

  async incr(key: string, ttlSeconds: number): Promise<number> {
    if (this.client) {
      try {
        const value = await this.client.incr(key);
        if (value === 1) await this.client.expire(key, ttlSeconds);
        return value;
      } catch {
        /* fall through */
      }
    }
    const hit = this.memory.get(key);
    const next = (hit && hit.expiresAt > Date.now() ? Number(hit.value) : 0) + 1;
    this.memory.set(key, { value: String(next), expiresAt: Date.now() + ttlSeconds * 1000 });
    return next;
  }

  async delByPrefix(prefix: string): Promise<void> {
    if (this.client) {
      try {
        const stream = this.client.scanStream({ match: `${prefix}*`, count: 200 });
        for await (const batch of stream) {
          const keys = batch as string[];
          if (keys.length > 0) await this.client.del(...keys);
        }
      } catch {
        /* ignore */
      }
    }
    for (const key of [...this.memory.keys()]) if (key.startsWith(prefix)) this.memory.delete(key);
  }

  /** Publish for cross-node fan-out. Returns false when the bus is down. */
  async publish(channel: string, payload: unknown): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.publish(channel, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  duplicate(): Redis | null {
    if (!this.client) return null;
    return this.client.duplicate();
  }

  get isHealthy(): boolean {
    return this.healthy;
  }

  /** JSON helper used for price and stats caches. */
  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.set(key, JSON.stringify(value), ttlSeconds);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) await this.client.quit().catch(() => undefined);
  }
}
