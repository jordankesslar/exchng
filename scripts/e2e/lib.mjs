/**
 * End-to-end backend smoke suite.
 *
 * Exercises the real HTTP surface against a live API and database: register and
 * verify a fresh trader, log in, read market data and balances, fund through the
 * deposit claim path, place and cancel a spot order, open a duration position and
 * watch the engine settle it, then confirm the ledger still reconciles.
 *
 * Run with the stack up: `node scripts/e2e/run.mjs`
 */
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@exchange.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345!';

let passed = 0;

function ok(label, extra = '') {
  passed += 1;
  console.log(`  PASS  ${label}${extra ? ` -- ${extra}` : ''}`);
}

function fail(label, detail) {
  console.error(`  FAIL  ${label}: ${detail}`);
  process.exit(1);
}

async function call(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const error = new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 300)}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

const section = (name) => console.log(`\n${name}`);

const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';

/**
 * Polls Mailpit for the verification message addressed to `email` and extracts
 * the six-digit code from the delivered HTML.
 */
async function readOtpFromMailpit(email, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=5`,
      ).then((response) => response.json());
      const message = list.messages?.[0];
      if (message) {
        const detail = await fetch(`${MAILPIT}/api/v1/message/${message.ID}`).then((response) => response.json());
        const body = `${detail.HTML ?? ''} ${detail.Text ?? ''}`;
        const match = body.match(/\b(\d{6})\b/);
        if (match) return match[1];
      }
    } catch {
      /* mailpit not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

async function main() {
  section('health');
  const health = await call('/health');
  if (health.status !== 'ok' || !health.db || !health.redis) fail('health', JSON.stringify(health));
  ok('api, postgres and redis are up', `cache hit ${health.priceCacheHitRate}`);

  section('public market data');
  const brand = await call('/settings/public');
  if (!brand.brand?.name) fail('brand', 'no name');
  ok('branding payload', `"${brand.brand.name}" initials ${brand.brand.initials}`);

  const pairs = await call('/market/pairs');
  if (!pairs.items?.length) fail('pairs', 'none');
  const pair = pairs.items.find((row) => row.symbol === 'BTC-USDT') ?? pairs.items[0];
  if (!pair.price || Number(pair.price) < 1) fail('price', `suspicious mark ${pair.price}`);
  ok('pair list prices are anchored', `${pair.symbol} @ ${Number(pair.price).toFixed(2)}`);

  const book = await call(`/market/pairs/${pair.id}/book`);
  if (book.bids?.[0]?.price == null || book.asks?.[0]?.price == null) fail('book', 'empty ladder');
  const spread = Number(book.asks[0].price) - Number(book.bids[0].price);
  if (!(spread > 0)) fail('book', 'bid/ask crossed');
  ok('indicative ladder is uncrossed', `spread ${spread.toFixed(2)}`);

  const tickers = await call('/market/tickers');
  ok('ticker snapshot', `${tickers.items.length} coins`);

  section('registration and email verification');
  const email = `qa.${randomUUID().slice(0, 8)}@exchange.local`;
  const password = 'Trader12345!';
  const registered = await call('/auth/register', {
    method: 'POST',
    body: { email, password, acceptTerms: true },
  });
  ok('registered a fresh trader', email);

  // Mailpit is part of the local stack, so read the OTP exactly as a user would
  // from their inbox rather than cheating with an inline dev code.
  const code = await readOtpFromMailpit(email);
  if (code) {
    await call('/auth/verify', { method: 'POST', body: { email, code } });
    ok('email verified with the OTP delivered over SMTP');
  } else {
    fail('verify', 'no verification email arrived in Mailpit');
  }

  section('session');
  const login = await call('/auth/login', { method: 'POST', body: { email, password } });
  if (!login.accessToken) fail('login', 'no access token');
  const token = login.accessToken;
  ok('logged in and received an access token');

  const me = await call('/auth/me', { token });
  if (me.email !== email) fail('me', JSON.stringify(me));
  ok('session identity resolves', `status ${me.status} kyc ${me.kycStatus}`);
  return { pair, pairs, token, email };
}

export { call, ok, fail, section, main };
