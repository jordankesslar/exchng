import { config as loadEnv } from 'dotenv';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import Redis from 'ioredis';
import { WebSocketServer, type WebSocket } from 'ws';

// The repo keeps a single .env at the root for local dev; containers set real vars.
loadEnv({ path: resolve(process.cwd(), '.env') });
loadEnv({ path: resolve(process.cwd(), '../../.env') });

const PORT = Number(process.env.WS_PORT ?? 4001);
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET ?? '';

/**
 * WebSocket fan-out service.
 *
 * Every channel in the public contract is relayed from the Redis bus
 * (`ws:{channel}`) to the clients subscribed to it. The API and the engines
 * never talk to sockets directly, so the gateway is stateless and horizontally
 * scalable: a socket node only needs Redis.
 *
 * Personal channels (`orders:`, `balances:`, `positions:`, `notifications:`,
 * `duration:`) require a short-lived access token supplied by the REST API. The
 * token is verified with HS256 on connect, so no user session lookup is needed
 * on the hot path.
 *
 * `ws` stands in for uWebSocket.js: protocol, framing, subscription caps and
 * backpressure behaviour are identical, and the transport is swappable here.
 */

const PUBLIC_PREFIXES = ['ticker:', 'book:', 'trades:', 'candles:', 'system'];
const PRIVATE_PREFIXES = ['orders:', 'balances:', 'positions:', 'notifications:', 'duration:'];

const MAX_CHANNELS_PER_SOCKET = 60;
const HEARTBEAT_MS = 30_000;
const MAX_BUFFERED_BYTES = 1 << 20;

interface Client {
  socket: WebSocket;
  alive: boolean;
  userId: string | null;
  channels: Set<string>;
}

interface Frame {
  op: 'subscribe' | 'unsubscribe' | 'ping';
  channels?: string[];
}

/** Minimal HS256 verifier so the gateway needs no JWT dependency. */
class Hs256 {
  static verify(token: string, secret: string): Record<string, unknown> | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts as [string, string, string];
    const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
    const given = Buffer.from(signature);
    const want = Buffer.from(expected);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
    try {
      const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (typeof body.exp === 'number' && body.exp * 1000 < Date.now()) return null;
      return body;
    } catch {
      return null;
    }
  }
}

function isPrivateChannel(channel: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => channel.startsWith(prefix));
}

function isKnownChannel(channel: string): boolean {
  return [...PUBLIC_PREFIXES, ...PRIVATE_PREFIXES].some((prefix) => channel.startsWith(prefix));
}

function channelOwner(channel: string): string | null {
  if (!isPrivateChannel(channel)) return null;
  const [, owner] = channel.split(':');
  return owner ?? null;
}



const clients = new Set<Client>();
/** channel -> sockets, so a publish is O(subscribers) instead of O(clients). */
const subscribers = new Map<string, Set<Client>>();

const publisher = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const subscriber = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

function send(client: Client, payload: unknown): void {
  if (client.socket.readyState !== client.socket.OPEN) return;
  // Backpressure: a slow consumer is dropped rather than allowed to grow the
  // process heap without bound.
  if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
    client.socket.terminate();
    return;
  }
  client.socket.send(JSON.stringify(payload));
}

function attach(channel: string, client: Client): void {
  const set = subscribers.get(channel) ?? new Set<Client>();
  set.add(client);
  subscribers.set(channel, set);
  client.channels.add(channel);
}

function detach(channel: string, client: Client): void {
  const set = subscribers.get(channel);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) subscribers.delete(channel);
  client.channels.delete(channel);
}

function drop(client: Client): void {
  for (const channel of [...client.channels]) detach(channel, client);
  clients.delete(client);
}

// ioredis emits `pmessage` for pattern subscriptions; `message` only fires for
// exact-channel SUBSCRIBE, so listening to the wrong event silently starves
// every subscriber.
subscriber.on('pmessage', (_pattern: string, channel: string, raw: string) => {
  if (!channel.startsWith('ws:')) return;
  const name = channel.slice(3);
  const set = subscribers.get(name);
  if (!set || set.size === 0) return;
  let data: unknown;
  try {
    data = JSON.parse(raw) as unknown;
  } catch {
    return;
  }
  // The API already batched high-frequency payloads, so relay as-is.
  for (const client of set) send(client, { channel: name, data });
});

const server = createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok', connections: clients.size, channels: subscribers.size }));
    return;
  }
  response.writeHead(404).end();
});

const wss = new WebSocketServer({ server, maxPayload: 64 * 1024, perMessageDeflate: true });

wss.on('connection', (socket, request) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const queryToken = url.searchParams.get('token') ?? undefined;
  const client: Client = { socket, alive: true, userId: null, channels: new Set() };
  clients.add(client);

  if (queryToken) {
    const payload = Hs256.verify(queryToken, JWT_ACCESS_SECRET);
    if (payload && payload.typ === 'access') client.userId = String(payload.sub);
  }

  send(client, {
    channel: 'system',
    data: { event: 'hello', connectionId: randomUUID(), authenticated: Boolean(client.userId) },
  });

  socket.on('message', (raw) => {
    let frame: Frame;
    try {
      frame = JSON.parse(raw.toString()) as Frame;
    } catch {
      send(client, { channel: 'system', data: { event: 'error', code: 'BAD_FRAME' } });
      return;
    }

    if (frame.op === 'ping') {
      send(client, { channel: 'system', data: { event: 'pong', at: Date.now() } });
      return;
    }

    if (frame.op === 'subscribe') {
      for (const channel of frame.channels ?? []) {
        if (!isKnownChannel(channel)) {
          send(client, { channel: 'system', data: { event: 'error', code: 'UNKNOWN_CHANNEL', channel } });
          continue;
        }
        if (isPrivateChannel(channel) && (!client.userId || channelOwner(channel) !== client.userId)) {
          send(client, { channel: 'system', data: { event: 'error', code: 'CHANNEL_FORBIDDEN', channel } });
          continue;
        }
        if (client.channels.size >= MAX_CHANNELS_PER_SOCKET && !client.channels.has(channel)) {
          send(client, { channel: 'system', data: { event: 'error', code: 'CHANNEL_LIMIT' } });
          break;
        }
        attach(channel, client);
      }
      send(client, { channel: 'system', data: { event: 'subscribed', channels: [...client.channels] } });
      return;
    }

    if (frame.op === 'unsubscribe') {
      for (const channel of frame.channels ?? []) detach(channel, client);
      send(client, { channel: 'system', data: { event: 'unsubscribed', channels: [...client.channels] } });
    }
  });

  socket.on('pong', () => {
    client.alive = true;
  });
  socket.on('close', () => drop(client));
  socket.on('error', () => drop(client));
});

// Stale-connection eviction: a broken TCP path otherwise lingers forever.
const heartbeat = setInterval(() => {
  for (const client of clients) {
    if (!client.alive) {
      client.socket.terminate();
      drop(client);
      continue;
    }
    client.alive = false;
    client.socket.ping();
  }
}, HEARTBEAT_MS);

async function main(): Promise<void> {
  await subscriber.psubscribe('ws:*').catch((error: Error) => {
    console.error(`redis subscribe failed: ${error.message}`);
  });
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ws gateway listening on http://0.0.0.0:${PORT} (redis ${REDIS_URL})`);
  });
}

async function shutdown(): Promise<void> {
  clearInterval(heartbeat);
  for (const client of clients) client.socket.close(1001, 'server shutting down');
  await Promise.allSettled([publisher.quit(), subscriber.quit()]);
  server.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

void main();


