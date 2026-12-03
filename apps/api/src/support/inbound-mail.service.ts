import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@exchange/db';
import { PrismaService } from '../common/prisma.service';
import { EventsService } from '../common/events.service';
import { SupportService } from './support.service';
import { MailProviderService, type InboundConfig } from './mail-provider.service';

/**
 * Mail received at the venue's domain, pulled into the support queue.
 *
 * Polling rather than a webhook. The provider offers both, and a webhook is
 * faster, but it would mean a public unauthenticated endpoint on the trading
 * API whose only protection is a signature check -- one more thing to get
 * right, and one more way in if it is got wrong. Support mail does not need
 * sub-minute latency, and a poll that reads the same page twice is harmless
 * because the provider's message id is unique in our table.
 *
 * A message whose sender matches a trader joins that trader's existing support
 * thread, so agents work one queue instead of two. Anything else is kept as an
 * unmatched message for an agent to look at.
 *
 * Configuration is read fresh on every tick from settings, with the
 * environment as a first-boot fallback, so a white-label operator can point a
 * new deployment at their own mail account from the console without a redeploy.
 * Nothing here runs until a provider key exists.
 */
/** How often the heartbeat checks whether a poll is due. */
const HEARTBEAT_MS = 15_000;

@Injectable()
export class InboundMailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboundMailService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastPoll = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SupportService,
    private readonly events: EventsService,
    private readonly provider: MailProviderService,
  ) {}

  onModuleInit() {
    // A fixed short heartbeat; each beat decides whether the configured
    // interval has elapsed. That way changing the interval in the console
    // takes effect on the next beat instead of needing a restart.
    this.timer = setInterval(() => void this.tick(), HEARTBEAT_MS);
    // `unref` so a pending poll never holds the process open during shutdown.
    this.timer.unref?.();
    void this.tick();
  }

  private async tick(): Promise<void> {
    const cfg = await this.provider.config().catch(() => null);
    if (!cfg?.enabled || !cfg.apiKey) return;
    if (Date.now() - this.lastPoll < cfg.pollSeconds * 1000) return;
    this.lastPoll = Date.now();
    await this.poll(cfg);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Read the inbox and ingest anything new.
   *
   * Guarded against overlap: a slow provider response must not let a second
   * tick start while the first is still writing.
   */
  async poll(config?: InboundConfig): Promise<{ seen: number; ingested: number }> {
    if (this.running) return { seen: 0, ingested: 0 };
    const cfg = config ?? (await this.provider.config());
    if (!cfg.apiKey) return { seen: 0, ingested: 0 };
    this.running = true;
    try {
      const list = await this.fetchJson<{ data?: unknown[] }>(cfg, '/emails/receiving?limit=50');
      const items = Array.isArray(list?.data) ? list.data : [];
      let ingested = 0;

      // Oldest first, so a thread reads in the order the trader wrote it.
      for (const item of [...items].reverse()) {
        const summary = item as Record<string, unknown>;
        const providerId = str(summary.id);
        if (!providerId) continue;

        const known = await this.prisma.inboundEmail.findUnique({
          where: { providerId },
          select: { id: true },
        });
        if (known) continue;

        try {
          await this.ingest(cfg, providerId, summary);
          ingested += 1;
        } catch (error) {
          // One malformed message must not stop the rest of the inbox.
          this.logger.error(`inbound ${providerId} failed: ${String(error)}`);
        }
      }

      if (ingested > 0) this.events.publish('notifications:admin', { type: 'mail.received', count: ingested });
      return { seen: items.length, ingested };
    } catch (error) {
      this.logger.warn(`inbound poll failed: ${String(error)}`);
      return { seen: 0, ingested: 0 };
    } finally {
      this.running = false;
    }
  }

  private async ingest(cfg: InboundConfig, providerId: string, summary: Record<string, unknown>) {
    // The list carries metadata; the body comes from the single-message
    // endpoint. If that call fails the message is still stored, because a
    // subject and a sender an agent can act on beats losing it entirely.
    let detail: Record<string, unknown> = {};
    try {
      detail = (await this.fetchJson<Record<string, unknown>>(
        cfg,
        `/emails/receiving/${providerId}`,
      )) ?? {};
    } catch (error) {
      this.logger.warn(`inbound ${providerId} body unavailable: ${String(error)}`);
    }

    const merged = { ...summary, ...detail };
    const from = parseAddress(firstAddress(merged.from) ?? '');
    const toAddress = firstAddress(merged.to) ?? '';
    const subject = str(merged.subject) ?? '(no subject)';
    const text = str(merged.text);
    const html = str(merged.html);
    const receivedAt = parseDate(merged.created_at ?? merged.createdAt ?? merged.received_at);

    // Matching is on the address alone, which is all an inbound message
    // proves. It is enough to file the mail next to the right trader; it is
    // deliberately not used to authorise anything.
    const user = from.address
      ? await this.prisma.user.findUnique({
          where: { email: from.address },
          select: { id: true },
        })
      : null;

    const body = (text ?? stripHtml(html ?? '') ?? '').trim();

    let supportMessageId: string | null = null;
    if (user) {
      const posted = await this.support.post(user.id, body || `(empty message) — ${subject}`, {
        admin: false,
        name: from.name ?? from.address ?? null,
        via: 'EMAIL',
        subject,
      });
      supportMessageId = posted.id;
    }

    await this.prisma.inboundEmail.create({
      data: {
        providerId,
        fromAddress: from.address ?? 'unknown',
        fromName: from.name ?? null,
        toAddress,
        subject: subject.slice(0, 500),
        text: text ?? null,
        html: html ?? null,
        userId: user?.id ?? null,
        supportMessageId,
        // Matched mail is worked through the support thread, so it is marked
        // handled here and only unmatched mail shows up as needing attention.
        handledAt: user ? new Date() : null,
        raw: merged as Prisma.InputJsonValue,
        receivedAt,
      },
    });
  }

  private async fetchJson<T>(cfg: InboundConfig, path: string): Promise<T | null> {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => '')}`.slice(0, 200));
    return (await res.json()) as T;
  }
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** `to` and `from` come back as either a string or an array of them. */
function firstAddress(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const first = value.find((entry) => typeof entry === 'string');
    return typeof first === 'string' ? first : undefined;
  }
  return undefined;
}

/** `"Ada Lovelace" <ada@example.com>` into its two halves. */
export function parseAddress(raw: string): { name?: string; address?: string } {
  const angled = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(raw);
  if (angled) {
    const name = (angled[1] ?? '').trim();
    return { name: name || undefined, address: (angled[2] ?? '').trim().toLowerCase() };
  }
  const bare = raw.trim().toLowerCase();
  return bare.includes('@') ? { address: bare } : {};
}

function parseDate(value: unknown): Date {
  if (typeof value === 'string') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/**
 * A readable fallback when a message has no plain-text part. Not a sanitiser:
 * the result is treated as text everywhere, and the original HTML is kept
 * separately for an agent who needs to see it.
 */
function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
