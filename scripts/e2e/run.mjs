import { randomUUID } from 'node:crypto';
import { call, ok, fail, section, main } from './lib.mjs';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@exchange.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345!';

main()
  .then(async ({ pair, pairs, token, email }) => {
    section('wallet and ledger');
    const coins = await call('/wallet/coins', { token });
    const usdt = coins.find((row) => row.symbol === 'USDT') ?? coins[0];
    const networks = await call(`/wallet/networks?coinId=${usdt.id}`, { token });
    if (!networks.length) fail('networks', 'none for coin');
    await call('/wallet/deposits/claim', {
      method: 'POST',
      token,
      body: {
        coinId: usdt.id,
        networkId: networks[0].id,
        txHash: `0x${randomUUID().replace(/-/g, '')}`,
        amount: '250000',
      },
    });
    ok('claimed a deposit', `${usdt.symbol} on ${networks[0].name}`);

    const summary = await call('/account/summary', { token });
    const usdtRow = summary.items.find((row) => row.symbol === 'USDT');
    if (!usdtRow || Number(usdtRow.available) <= 0) fail('deposit', 'balance not credited');
    ok('balance credited through a balanced journal', `${usdtRow.available} USDT`);

    const statement = await call('/account/ledger', { token });
    if (!statement.items.length) fail('statement', 'no ledger lines');
    ok('statement lists journal lines', `${statement.items.length} rows`);

    section('spot order lifecycle');
    const order = await call('/spot/orders', {
      method: 'POST',
      token,
      body: {
        pairId: pair.id,
        side: 'BUY',
        type: 'LIMIT',
        qty: '0.001',
        price: (Number(pair.price) * 0.5).toFixed(2),
        postOnly: false,
        tif: 'GTC',
      },
    });
    ok('placed a resting limit order', order.id ?? order.orderId ?? 'accepted');

    const open = await call(`/spot/orders?pairId=${pair.id}`, { token });
    const openList = open.items ?? open;
    ok('open orders query', `${openList.length} resting`);

    const openId = openList[0]?.id ?? order.id ?? order.orderId;
    if (openId) {
      await call(`/spot/orders/${openId}`, { method: 'DELETE', token });
      ok('cancelled the resting order and released the lock');
    }

    section('duration contract');
    const tiers = await call('/duration/tiers');
    const tier = tiers[0];
    if (!tier) fail('tiers', 'none seeded');
    const durationPair = pairs.items.find((row) => row.durationEnabled) ?? pair;

    return { token, email, tier, durationPair };
  })
  .then(async ({ token, email, tier, durationPair }) => {
    section('trade control');
    const adminLogin = await call('/admin/auth/login', {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, totp: '000000' },
    });
    const adminToken = adminLogin.accessToken;
    ok('admin authenticated', `role ${adminLogin.role}`);

    const dashboard = await call('/admin/dashboard', { token: adminToken });
    ok('admin dashboard responds', `keys ${Object.keys(dashboard).slice(0, 5).join(', ')}`);

    const users = await call(`/admin/users?page=1&pageSize=5&q=${encodeURIComponent(email)}`, { token: adminToken });
    const target = (users.items ?? users)[0];
    if (!target) fail('admin users', 'new trader not found');
    ok('admin found the trader', target.email);

    await call(`/admin/users/${target.id}/trade-control`, {
      method: 'POST',
      token: adminToken,
      body: { bias: 'LOSS', mode: 'FORCED', winProbability: 100 },
    });
    ok('set forced LOSS bias on the trader');

    const overrides = await call(`/admin/users/${target.id}/overrides`, { token: adminToken });
    if (!overrides.length) fail('overrides', 'trade control change was not recorded');
    ok('override trail recorded the change', `${overrides.length} rows`);

    section('duration contract under a forced loss');
    const position = await call('/duration/positions', {
      method: 'POST',
      token,
      body: { pairId: durationPair.id, tierId: tier.id, direction: 'LONG', stake: tier.minStake },
    });
    const positionId = position.id ?? position.positionId;
    ok('opened a duration position', `${tier.label} on ${durationPair.symbol}`);

    if (position.outcome !== 'LOSS' || position.rigged !== true) {
      fail('rig', `expected a rigged LOSS, got ${position.outcome} rigged=${position.rigged}`);
    }
    ok('engine applied the forced LOSS at open', `outcome ${position.outcome}`);

    const view = await call(`/duration/positions/${positionId}`, { token });
    if (!view.path?.length) fail('path', 'position exposed no path points');
    ok('position exposes a seeded, replayable path', `${view.path.length} points`);

    // The rigging contract: an admin-forced loss must settle through a real
    // journal, so the equity moves and reconciliation still nets to zero.
    const beforeSettle = await call('/account/summary', { token });
    const beforeRow = beforeSettle.items.find((row) => row.symbol === 'USDT');
    const beforeEquity = Number(beforeRow?.available ?? 0) + Number(beforeRow?.locked ?? 0);

    await call(`/admin/duration/positions/${positionId}/override`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'SETTLE_NOW' },
    });
    ok('admin forced immediate settlement');

    const settled = await call(`/duration/positions/${positionId}`, { token });
    if (settled.status === 'OPEN') fail('settle', 'position still open');
    if (settled.status !== 'LOST') fail('settle', `forced LOSS settled as ${settled.status}`);
    ok('forced loss settled red', `status ${settled.status} price ${settled.settlementPrice}`);

    const afterSettle = await call('/account/summary', { token });
    const afterRow = afterSettle.items.find((row) => row.symbol === 'USDT');
    const afterEquity = Number(afterRow?.available ?? 0) + Number(afterRow?.locked ?? 0);
    const expectedLoss = Number(tier.minStake);
    const moved = Number((beforeEquity - afterEquity).toFixed(6));
    if (Math.abs(moved - expectedLoss) > 0.000001) {
      fail('settle', `expected a ${expectedLoss} debit, saw ${moved} (${beforeEquity} -> ${afterEquity})`);
    }
    ok('stake debited to the house and lock released', `equity -${moved} USDT, locked ${afterRow?.locked ?? '0'}`);

    const reconcile = await call('/admin/reconcile', { token: adminToken });
    const rows = Array.isArray(reconcile) ? reconcile : (reconcile.results ?? []);
    const drift = rows.filter((row) => row.drift);
    if (drift.length > 0) fail('reconcile', JSON.stringify(drift));
    ok('ledger still reconciles after a rigged settlement', `${rows.length} assets, zero drift`);

    console.log(`\nAll checks passed.`);
  })
  .catch((error) => {
    console.error(`\nFAILED: ${error.message}`);
    if (error.data) console.error(JSON.stringify(error.data, null, 2));
    process.exit(1);
  });
