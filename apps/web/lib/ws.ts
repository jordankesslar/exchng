import { WS_URL } from './config';
import { getToken, onTokenChange } from './api';

// A single multiplexed socket to the fan-out gateway. Components subscribe to
// named channels and get the matching frames; the client re-subscribes on every
// reconnect and reconnects with capped exponential backoff and jitter.
//
// The socket is token-aware: private channels (orders, balances, positions,
// duration) are only authorized when the connecting URL carries the current
// access token. Because the token arrives after the first connect (on login or
// session restore), the client tracks which token the live socket was opened
// with and reconnects whenever that goes stale, so an authenticated socket is
// always in place before a private subscribe is sent.

type Handler = (data: unknown) => void;
type Status = 'connecting' | 'open' | 'closed';

const handlers = new Map<string, Set<Handler>>();
const statusListeners = new Set<(s: Status) => void>();

let socket: WebSocket | null = null;
let status: Status = 'closed';
let activeToken: string | null = null; // token the live socket was opened with
let attempts = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let starting = false;

function setStatus(next: Status): void {
  status = next;
  for (const fn of statusListeners) fn(next);
}

export function wsStatus(): Status {
  return status;
}

export function onWsStatus(fn: (s: Status) => void): () => void {
  statusListeners.add(fn);
  fn(status);
  return () => statusListeners.delete(fn);
}

function send(frame: unknown): void {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(frame));
  }
}

function clearReconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

/**
 * Ensure a socket is open and carrying the current token. Reconnects when the
 * socket is closed or was opened with a different (or no) token; no-ops when a
 * live socket already matches.
 */
function connect(): void {
  const token = getToken();
  const live = socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING);
  if (live && activeToken === token) return;

  clearReconnect();
  if (socket) {
    // Replace a socket opened with a stale token; drop its handlers so the
    // close does not trigger another reconnect race.
    const old = socket;
    socket = null;
    old.onclose = null;
    old.onerror = null;
    try {
      old.close();
    } catch {
      /* already closing */
    }
  }

  activeToken = token;
  const url = token ? `${WS_URL}?token=${encodeURIComponent(token)}` : WS_URL;
  setStatus('connecting');
  const ws = new WebSocket(url);
  socket = ws;

  ws.onopen = () => {
    if (socket !== ws) return;
    attempts = 0;
    setStatus('open');
    const channels = [...handlers.keys()];
    if (channels.length) send({ op: 'subscribe', channels });
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = setInterval(() => send({ op: 'ping' }), 25_000);
  };

  ws.onmessage = (event) => {
    let frame: { channel?: string; data?: unknown };
    try {
      frame = JSON.parse(event.data as string);
    } catch {
      return;
    }
    if (!frame.channel) return;
    const set = handlers.get(frame.channel);
    if (set) for (const fn of set) fn(frame.data);
  };

  ws.onclose = () => {
    if (socket !== ws) return;
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
    setStatus('closed');
    scheduleReconnect();
  };

  ws.onerror = () => {
    if (socket === ws) ws.close();
  };
}

function scheduleReconnect(): void {
  if (reconnectTimer) return;
  if (handlers.size === 0) return;
  const delay = Math.min(15_000, 500 * 2 ** attempts) + Math.random() * 400;
  attempts += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

export function wsStart(): void {
  if (starting) return;
  starting = true;
  // Reconnect with the new credentials whenever the access token rotates, so
  // the socket upgrades from anonymous to authenticated once login or restore
  // completes, and private channels become authorizable.
  onTokenChange(() => connect());
  connect();
}

export function subscribe(channel: string, handler: Handler): () => void {
  let set = handlers.get(channel);
  const isNew = !set;
  if (!set) {
    set = new Set();
    handlers.set(channel, set);
  }
  set.add(handler);

  // Make sure a socket with the current token exists. If this triggers a
  // reconnect, onopen re-subscribes every channel including this one; otherwise
  // send the single subscribe on the already-open, token-matching socket.
  connect();
  if (status === 'open' && isNew && activeToken === getToken()) {
    send({ op: 'subscribe', channels: [channel] });
  }

  return () => {
    const current = handlers.get(channel);
    if (!current) return;
    current.delete(handler);
    if (current.size === 0) {
      handlers.delete(channel);
      if (status === 'open') send({ op: 'unsubscribe', channels: [channel] });
    }
  };
}
