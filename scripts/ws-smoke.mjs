/**
 * Live smoke test for the WebSocket gateway: subscribes to a public ticker
 * channel and asserts that a batched price update arrives from the API.
 *
 * Run with the API and gateway up: `pnpm smoke:ws`
 */
import { createRequire } from 'node:module';

// Resolve `ws` from the gateway package, which owns the dependency, rather than
// from this script's location at the repo root.
const requireFromWs = createRequire(new URL('../apps/ws/package.json', import.meta.url));
const WebSocket = requireFromWs('ws');

const WS_URL = process.env.WS_URL ?? 'ws://localhost:4001';
const API_URL = process.env.API_URL ?? 'http://localhost:4000';

const pairs = await fetch(`${API_URL}/market/pairs`).then((response) => response.json());
const pair = pairs.items[0];
if (!pair) throw new Error('no pairs returned by the API');

const socket = new WebSocket(WS_URL);
let seen = 0;

const timer = setTimeout(() => {
  console.error(`FAIL: no ticker frame for ${pair.symbol} within 20s`);
  process.exit(1);
}, 20_000);

socket.on('open', () => {
  console.log(`connected; subscribing to ticker:${pair.symbol}`);
  socket.send(JSON.stringify({ op: 'subscribe', channels: [`ticker:${pair.id}`, 'ticker:all'] }));
});

socket.on('message', (raw) => {
  const frame = JSON.parse(raw.toString());
  if (frame.channel?.startsWith('ticker:')) {
    seen += 1;
    console.log(`frame ${seen} on ${frame.channel}:`, JSON.stringify(frame.data).slice(0, 180));
    if (seen >= 2) {
      clearTimeout(timer);
      console.log('PASS: websocket fan-out is live');
      socket.close();
      process.exit(0);
    }
  }
});

socket.on('error', (error) => {
  console.error(`FAIL: ${error.message}`);
  process.exit(1);
});
