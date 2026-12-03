import 'dotenv/config';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { PrismaClient, type Prisma } from '@prisma/client';

/**
 * Deterministic development seed.
 *
 * 8 coins, 20 pairs, 40 demo traders, an admin per role, duration tiers,
 * staking products, a KYC review queue and funded balances. Balances are seeded
 * through real journals so the ledger reconciles from the first boot.
 */

const prisma = new PrismaClient();

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@exchange.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345!';
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'Trader12345!';

const COINS = [
  { symbol: 'BTC', name: 'Bitcoin', id: 'bitcoin', decimals: 8, price: '64231.55', rank: 1, minWithdraw: '0.0005', fee: '0.0002' },
  { symbol: 'ETH', name: 'Ethereum', id: 'ethereum', decimals: 8, price: '3120.44', rank: 2, minWithdraw: '0.005', fee: '0.002' },
  { symbol: 'SOL', name: 'Solana', id: 'solana', decimals: 8, price: '148.32', rank: 4, minWithdraw: '0.02', fee: '0.01' },
  { symbol: 'XRP', name: 'XRP', id: 'ripple', decimals: 6, price: '0.6123', rank: 6, minWithdraw: '5', fee: '0.2' },
  { symbol: 'DOGE', name: 'Dogecoin', id: 'dogecoin', decimals: 6, price: '0.1284', rank: 8, minWithdraw: '20', fee: '2' },
  { symbol: 'ADA', name: 'Cardano', id: 'cardano', decimals: 6, price: '0.4411', rank: 9, minWithdraw: '10', fee: '1' },
  { symbol: 'LINK', name: 'Chainlink', id: 'chainlink', decimals: 8, price: '17.92', rank: 14, minWithdraw: '0.2', fee: '0.05' },
  { symbol: 'AVAX', name: 'Avalanche', id: 'avalanche-2', decimals: 8, price: '35.68', rank: 15, minWithdraw: '0.2', fee: '0.05' },
  { symbol: 'USDT', name: 'Tether', id: 'tether', decimals: 6, price: '1', rank: 3, minWithdraw: '10', fee: '1' },
  { symbol: 'USDC', name: 'USD Coin', id: 'usd-coin', decimals: 6, price: '1', rank: 5, minWithdraw: '10', fee: '1' },
] as const;

const NETWORKS: Record<string, { name: string; chain: 'EVM' | 'UTXO' | 'TRON'; confirmations: number; chainId?: string }[]> = {
  BTC: [{ name: 'Bitcoin', chain: 'UTXO', confirmations: 2 }],
  ETH: [{ name: 'Ethereum (ERC20)', chain: 'EVM', confirmations: 12, chainId: '1' }],
  SOL: [{ name: 'Solana', chain: 'EVM', confirmations: 1 }],
  XRP: [{ name: 'XRP Ledger', chain: 'UTXO', confirmations: 2 }],
  DOGE: [{ name: 'Dogecoin', chain: 'UTXO', confirmations: 6 }],
  ADA: [{ name: 'Cardano', chain: 'UTXO', confirmations: 15 }],
  LINK: [{ name: 'Ethereum (ERC20)', chain: 'EVM', confirmations: 12, chainId: '1' }],
  AVAX: [{ name: 'Avalanche C-Chain', chain: 'EVM', confirmations: 12, chainId: '43114' }],
  USDT: [
    { name: 'Tron (TRC20)', chain: 'TRON', confirmations: 20 },
    { name: 'Ethereum (ERC20)', chain: 'EVM', confirmations: 12, chainId: '1' },
  ],
  USDC: [{ name: 'Ethereum (ERC20)', chain: 'EVM', confirmations: 12, chainId: '1' }],
};

const QUOTES = ['USDT', 'USDC', 'BTC', 'ETH'] as const;

const TIERS = [
  { label: '60s', durationSeconds: 60, minStake: '5', maxStake: '500', payoutMultiplier: '1.88', maxConcurrent: 3 },
  { label: 'Blitz', durationSeconds: 90, minStake: '5', maxStake: '750', payoutMultiplier: '1.9', maxConcurrent: 4 },
  { label: '2 min', durationSeconds: 120, minStake: '10', maxStake: '1000', payoutMultiplier: '1.92', maxConcurrent: 5 },
  { label: '3 min', durationSeconds: 180, minStake: '10', maxStake: '2000', payoutMultiplier: '1.94', maxConcurrent: 5 },
  { label: '5 min', durationSeconds: 300, minStake: '25', maxStake: '5000', payoutMultiplier: '1.96', maxConcurrent: 6 },
  { label: '10 min', durationSeconds: 600, minStake: '50', maxStake: '10000', payoutMultiplier: '1.98', maxConcurrent: 8 },
];

const FIRST_NAMES = ['Ava', 'Liam', 'Noah', 'Mia', 'Ivy', 'Kai', 'Zoe', 'Omar', 'Sara', 'Leo', 'Nina', 'Raj', 'Elif', 'Diego', 'Mei', 'Jonas'];
const LAST_NAMES = ['Chen', 'Patel', 'Novak', 'Silva', 'Demir', 'Kim', 'Okafor', 'Rossi', 'Haddad', 'Weber'];

const d = (value: string | number) => new Decimal(value);
const dec = (value: string | number) => value.toString();

/**
 * SEED_MODE=production seeds only what a real venue needs to function —
 * settings, coins, pairs, house accounts, duration tiers, staking products and
 * CMS content. It creates no users and no admin accounts at all.
 *
 * That matters because the demo path writes accounts whose passwords are in the
 * source tree. On a public deployment those are a published login, so the
 * production path must never create them. Staff access there comes from
 * ADMIN_EMAILS instead: the first sign-in by an allowlisted address creates its
 * own AdminUser row with no usable password.
 */
const PRODUCTION = (process.env.SEED_MODE ?? 'demo').toLowerCase() === 'production';

async function main() {
  await seedSettings();
  const coins = await seedCoins();
  const pairs = await seedPairs(coins);
  await seedHouseAccounts(coins);
  await seedTiers(pairs);
  await seedStakingProducts(coins);
  await seedContent();
  await seedHeartbeats();

  if (PRODUCTION) {
    // One operator account, and only when both values are supplied explicitly.
    // There is no default here on purpose: a fallback password would be a
    // published credential, which is the whole thing production mode avoids.
    const bootstrapEmail = process.env.SEED_ADMIN_EMAIL;
    const bootstrapPassword = process.env.SEED_ADMIN_PASSWORD;
    let bootstrapped = false;
    if (bootstrapEmail && bootstrapPassword) {
      await prisma.adminUser.upsert({
        where: { email: bootstrapEmail.toLowerCase() },
        create: {
          email: bootstrapEmail.toLowerCase(),
          name: 'Operator',
          passwordHash: await argon2.hash(bootstrapPassword, { type: argon2.argon2id }),
          role: 'SUPERADMIN',
          // No TOTP secret is provisioned, so the console accepts any six
          // digits for this account. Enrol a real authenticator before relying
          // on it for anything but testing.
          twoFactorEnabled: false,
        },
        // Rerunning the seed resets the password to the supplied one rather
        // than silently keeping an older value.
        update: {
          passwordHash: await argon2.hash(bootstrapPassword, { type: argon2.argon2id }),
          role: 'SUPERADMIN',
          active: true,
        },
      });
      bootstrapped = true;
    }

    console.log(
      `Seeded ${coins.length} coins, ${pairs.length} pairs, ${TIERS.length} tiers. No trader accounts created.`,
    );
    console.log(
      bootstrapped
        ? `Operator account ready: ${bootstrapEmail} (SUPERADMIN, no TOTP enrolled).`
        : 'No operator account. Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD, or use ADMIN_EMAILS.',
    );
    return;
  }

  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
  const adminPasswordHash = await argon2.hash(ADMIN_PASSWORD, { type: argon2.argon2id });

  await seedAdmins(adminPasswordHash);
  const users = await seedUsers(passwordHash);
  await fundUsers(users, coins);
  await seedKycQueue(users);
  await seedTradeControls(users);
  await seedDurationHistory(users, pairs);

  console.log(`Seeded ${coins.length} coins, ${pairs.length} pairs, ${users.length} users, ${TIERS.length} tiers.`);
  console.log(`Admin: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  console.log(`Demo trader: ${users[0]?.email} / ${DEMO_PASSWORD}`);
  console.log('These credentials are in the source tree — never run this mode on a public deployment.');
}

async function seedSettings() {
  const settings: [string, unknown][] = [
    ['brand.name', 'Exchange'],
    ['brand.shortName', 'XCH'],
    ['brand.tagline', 'Trade spot, futures and duration contracts with deep liquidity.'],
    ['brand.primaryColor', '#1f6feb'],
    ['brand.accentColor', '#22d3a6'],
    ['brand.emailFromName', 'Exchange'],
    ['brand.supportEmail', 'support@exchange.local'],
    ['brand.legalEntity', 'Exchange Markets Ltd.'],
    ['brand.footerText', 'Trading digital assets carries risk. Never risk more than you can afford to lose.'],
    ['brand.socials', { x: 'https://x.com/exchange', telegram: 'https://t.me/exchange' }],
    ['brand.priceAttribution', 'Data by CoinGecko'],
    ['features', { spot: true, futures: true, duration: true, staking: true, kycRequired: true, registrationOpen: true, emailVerificationRequired: true, maintenanceBanner: null }],
    // 5s, because the chart offers 2s, 5s and 15s timeframes and a price is
    // only observed once per poll: at 20s those timeframes could never hold
    // more than one tick per bar, so every candle on them was flat by
    // construction.
    ['price.pollInterval', 5],
    ['duration.globals', { enabled: true, directionLock: 'BOTH', earlyClose: false, settlementDecimals: 8, bandBps: 80, finalBps: 35, wobbleBps: 6, crossMarginBps: 8, driftShare: 0.5, stallShare: 0.25 }],
    ['trade.autoApproveWithdrawUsd', 1000],
    ['stability.registrationOpen', true],
  ];
  // `update: {}` on purpose: these are defaults for a fresh install, not the
  // desired state of a running venue. Writing them on every boot destroyed
  // every setting an operator had changed -- and because the container runs the
  // seed at start-up, that happened on each deploy. A renamed venue reverted to
  // "Exchange", a chosen brand colour to the stock blue, and the feature
  // switches to their defaults, with nothing to indicate why.
  for (const [key, value] of settings) {
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue },
      update: {},
    });
  }
}

async function seedCoins() {
  const created: { id: string; symbol: string; decimals: number; price: string }[] = [];
  for (const coin of COINS) {
    const row = await prisma.coin.upsert({
      where: { symbol: coin.symbol },
      create: {
        symbol: coin.symbol,
        name: coin.name,
        coingeckoId: coin.id,
        decimals: coin.decimals,
        marketCapRank: coin.rank,
        minDeposit: new Decimal(coin.fee).mul(2).toString(),
        minWithdraw: coin.minWithdraw,
        withdrawFee: coin.fee,
        maxWithdraw: '1000000',
        referencePrice: coin.price,
      },
      update: { referencePrice: coin.price },
    });
    created.push({ id: row.id, symbol: row.symbol, decimals: row.decimals, price: coin.price });

    for (const network of NETWORKS[coin.symbol] ?? []) {
      const net = await prisma.network.upsert({
        where: { coinId_name: { coinId: row.id, name: network.name } },
        create: {
          coinId: row.id,
          name: network.name,
          chain: network.chain,
          chainId: network.chainId,
          requiredConfirmations: network.confirmations,
        },
        update: {},
      });
      const address = fakeAddress(network.chain, coin.symbol, net.id);
      await prisma.depositAddress
        .upsert({
          where: { networkId_address: { networkId: net.id, address } },
          create: { coinId: row.id, networkId: net.id, address, label: `Hot wallet ${coin.symbol}` },
          update: {},
        })
        .catch(() => undefined);
    }
  }
  return created;
}

async function seedPairs(coins: { id: string; symbol: string }[]) {
  const bySymbol = new Map(coins.map((coin) => [coin.symbol, coin.id]));
  const combos: [string, string][] = [];
  for (const quote of QUOTES) {
    for (const coin of COINS) {
      if (coin.symbol === quote) continue;
      combos.push([coin.symbol, quote]);
    }
  }
  // 25 candidates, take the first 20 stable ones.
  const created: { id: string; symbol: string }[] = [];
  for (const [base, quote] of combos.slice(0, 20)) {
    const baseId = bySymbol.get(base);
    const quoteId = bySymbol.get(quote);
    if (!baseId || !quoteId) continue;
    const symbol = `${base}-${quote}`;
    const row = await prisma.pair.upsert({
      where: { symbol },
      create: {
        symbol,
        baseCoinId: baseId,
        quoteCoinId: quoteId,
        priceDecimals: quote === 'USDT' || quote === 'USDC' ? 2 : 6,
        qtyDecimals: 6,
        maxLeverage: 50,
        sortWeight: created.length,
        durationEnabled: base !== 'BTC' || quote !== 'BTC',
      },
      update: {},
    });
    created.push({ id: row.id, symbol: row.symbol });
  }
  return created;
}

async function seedAdmins(passwordHash: string) {
  const roles = ['SUPERADMIN', 'ADMIN', 'COMPLIANCE', 'SUPPORT', 'FINANCE', 'READONLY'] as const;
  for (const [index, role] of roles.entries()) {
    const email = index === 0 ? ADMIN_EMAIL : `${role.toLowerCase()}@exchange.local`;
    await prisma.adminUser.upsert({
      where: { email },
      create: {
        email,
        name: `${role[0]}${role.slice(1).toLowerCase()} Operator`,
        passwordHash,
        role,
        twoFactorEnabled: false,
      },
      update: {},
    });
  }
}

async function seedUsers(passwordHash: string) {
  const existing = await prisma.user.count();
  if (existing >= 40) {
    return prisma.user.findMany({ orderBy: { createdAt: 'asc' }, take: 40 });
  }
  const created: { id: string; email: string }[] = [];
  for (let index = 0; index < 40; index += 1) {
    const first = FIRST_NAMES[index % FIRST_NAMES.length] as string;
    const last = LAST_NAMES[index % LAST_NAMES.length] as string;
    const email = `${first.toLowerCase()}.${last.toLowerCase()}${index}@example.com`;
    const status = index === 0 ? 'ACTIVE' : index % 13 === 0 ? 'SUSPENDED' : index % 7 === 0 ? 'PENDING_KYC' : 'ACTIVE';
    const kycStatus = status === 'ACTIVE' ? (index % 9 === 0 ? 'IN_REVIEW' : 'APPROVED') : index % 3 === 0 ? 'NOT_STARTED' : 'PENDING';
    const user = await prisma.user.upsert({
      where: { email },
      create: {
        email,
        passwordHash,
        status,
        kycStatus,
        kycTier: kycStatus === 'APPROVED' ? 2 : 0,
        emailVerifiedAt: index % 11 === 0 ? null : new Date(),
        referralCode: `REF${(1000 + index).toString(36).toUpperCase()}`,
        country: ['DE', 'TR', 'BR', 'IN', 'US', 'GB', 'AE', 'SG'][index % 8] as string,
        volume30d: d(index * 12_500).toString(),
        vipLevel: Math.min(5, Math.floor(index / 8)),
      },
      update: {},
    });
    created.push({ id: user.id, email: user.email });
  }
  return created;
}

async function seedHouseAccounts(coins: { id: string; symbol: string }[]) {
  for (const coin of coins) {
    for (const type of ['HOUSE', 'FEE'] as const) {
      await ensureAccount(coin.id, type, null);
    }
  }
}

/** Accounts are created on demand; the unique index ignores NULL owners. */
async function ensureAccount(coinId: string, type: 'AVAILABLE' | 'LOCKED' | 'STAKED' | 'HOUSE' | 'FEE', userId: string | null) {
  const found = await prisma.account.findFirst({ where: { coinId, type, userId } });
  if (found) return found;
  return prisma.account.create({ data: { coinId, type, userId } });
}

async function fundUsers(users: { id: string; email: string }[], coins: { id: string; symbol: string; price: string }[]) {
  const usdt = coins.find((coin) => coin.symbol === 'USDT');
  for (const [index, user] of users.entries()) {
    const funded = await prisma.journalEntry.findFirst({ where: { userId: user.id, kind: 'DEPOSIT' } });
    if (funded) continue;

    const grants: { coin: (typeof coins)[number]; amount: Decimal }[] = [];
    if (usdt) grants.push({ coin: usdt, amount: d(25_000 + index * 1_500) });
    const btc = coins.find((coin) => coin.symbol === 'BTC');
    if (btc) grants.push({ coin: btc, amount: d('0.35') });
    const eth = coins.find((coin) => coin.symbol === 'ETH');
    if (eth) grants.push({ coin: eth, amount: d('4.2') });
    if (index % 4 === 0) {
      const sol = coins.find((coin) => coin.symbol === 'SOL');
      if (sol) grants.push({ coin: sol, amount: d(120) });
    }


    for (const grant of grants) {
      const house = await ensureAccount(grant.coin.id, 'HOUSE', null);
      const available = await ensureAccount(grant.coin.id, 'AVAILABLE', user.id);
      const journal = await prisma.journalEntry.create({
        data: {
          kind: 'DEPOSIT',
          ref: `seed:${user.id}:${grant.coin.symbol}`,
          idempotency: `seed-deposit-${user.id}-${grant.coin.symbol}`,
          memo: 'Seed balance',
          userId: user.id,
        },
      });
      await prisma.ledgerLine.createMany({
        data: [
          { journalId: journal.id, accountId: house.id, asset: grant.coin.symbol, side: 'CREDIT', amount: grant.amount },
          { journalId: journal.id, accountId: available.id, asset: grant.coin.symbol, side: 'DEBIT', amount: grant.amount },
        ],
      });
      await prisma.account.update({ where: { id: house.id }, data: { balance: { decrement: grant.amount } } });
      await prisma.account.update({ where: { id: available.id }, data: { balance: { increment: grant.amount } } });
    }
  }
}


async function seedTiers(pairs: { id: string }[]) {
  for (const [index, tier] of TIERS.entries()) {
    const existing = await prisma.durationTier.findFirst({ where: { label: tier.label } });
    if (existing) {
      await prisma.durationTier.update({
        where: { id: existing.id },
        data: { position: index, payoutMultiplier: new Decimal(tier.payoutMultiplier) },
      });
      continue;
    }
    await prisma.durationTier.create({
      data: {
        label: tier.label,
        durationSeconds: tier.durationSeconds,
        minStake: new Decimal(tier.minStake),
        maxStake: new Decimal(tier.maxStake),
        payoutMultiplier: new Decimal(tier.payoutMultiplier),
        entryFeeBps: 0,
        maxConcurrent: tier.maxConcurrent,
        position: index,
      },
    });
  }
  const globals = await prisma.setting.findUnique({ where: { key: 'duration.globals' } });
  const value = (globals?.value ?? {}) as Record<string, unknown>;
  await prisma.setting.update({
    where: { key: 'duration.globals' },
    data: { value: { ...value, enabled: true, allowedPairIds: pairs.slice(0, 12).map((pair) => pair.id) } },
  });
}

async function seedStakingProducts(coins: { id: string; symbol: string }[]) {
  const rows = [
    { symbol: 'ETH', label: 'ETH flexible', aprBps: 320, lockDays: 0, min: '0.05', max: '50', capacity: '2000' },
    { symbol: 'SOL', label: 'SOL 30 days', aprBps: 640, lockDays: 30, min: '1', max: '5000', capacity: '150000' },
    { symbol: 'USDT', label: 'USDT 90 days', aprBps: 890, lockDays: 90, min: '100', max: '250000', capacity: '5000000' },
    { symbol: 'ADA', label: 'ADA 180 days', aprBps: 410, lockDays: 180, min: '500', max: '400000', capacity: '20000000' },
  ];
  for (const row of rows) {
    const coin = coins.find((entry) => entry.symbol === row.symbol);
    if (!coin) continue;
    const existing = await prisma.stakeProduct.findFirst({ where: { coinId: coin.id, label: row.label } });
    if (existing) continue;
    await prisma.stakeProduct.create({
      data: {
        coinId: coin.id,
        label: row.label,
        aprBps: row.aprBps,
        lockDays: row.lockDays,
        minStake: new Decimal(row.min),
        maxStake: new Decimal(row.max),
        capacity: new Decimal(row.capacity),
        earlyPenaltyBps: row.lockDays === 0 ? 0 : 500,
      },
    });
  }
}

async function seedKycQueue(users: { id: string; email: string }[]) {
  const pending = users.slice(1, 9);
  for (const [index, user] of pending.entries()) {
    const existing = await prisma.kycApplication.findFirst({ where: { userId: user.id } });
    if (existing) continue;
    const application = await prisma.kycApplication.create({
      data: {
        userId: user.id,
        status: index < 5 ? 'IN_REVIEW' : 'PENDING',
        firstName: user.email.split('.')[0] ?? 'Demo',
        lastName: 'Trader',
        dateOfBirth: new Date(1990, index % 12, 10),
        country: ['DE', 'TR', 'BR', 'IN', 'US'][index % 5] as string,
        addressLine1: `${10 + index} Market Street`,
        city: 'Berlin',
        postalCode: '10115',
        documentType: index % 2 === 0 ? 'PASSPORT' : 'NATIONAL_ID',
        documentNumber: `X${100000 + index}`,
        submittedAt: new Date(),
      },
    });
    for (const kind of ['DOCUMENT_FRONT', 'SELFIE'] as const) {
      await prisma.kycDocument.create({
        data: {
          applicationId: application.id,
          kind,
          storageKey: `kyc/${user.id}/${kind.toLowerCase()}.jpg`,
          contentType: 'image/jpeg',
          sizeBytes: 480_000,
        },
      });
    }
  }
}

async function seedTradeControls(users: { id: string }[]) {
  const biases = ['NEUTRAL', 'LOSS', 'WIN', 'NEUTRAL', 'LOSS'] as const;
  for (const [index, user] of users.slice(0, 12).entries()) {
    await prisma.tradeControl.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        bias: biases[index % biases.length] as (typeof biases)[number],
        mode: index % 3 === 2 ? 'FORCED' : 'NATURAL',
        winProbability: 35 + (index % 5) * 10,
        note: index % 3 === 2 ? 'Path B cohort' : null,
      },
      update: {},
    });
  }
}

async function seedContent() {
  await prisma.announcement.upsert({
    where: { slug: 'welcome' },
    create: {
      slug: 'welcome',
      title: 'Duration contracts are live',
      body: 'Pick a tier, choose a direction and watch the path settle in real time.',
      pinned: true,
      publishedAt: new Date(),
    },
    update: {},
  });
  await prisma.cmsPage.upsert({
    where: { slug: 'fees' },
    create: {
      slug: 'fees',
      title: 'Fee schedule',
      excerpt: 'Maker and taker fees by VIP level.',
      body: 'Fees are charged on the quote asset of each fill. VIP levels unlock lower rates.',
    },
    update: {},
  });
  await prisma.legalDocument.upsert({
    where: { kind_version: { kind: 'TOS', version: 1 } },
    create: { kind: 'TOS', version: 1, body: 'Terms of service placeholder for the demo environment.', published: true },
    update: {},
  });
}

async function seedHeartbeats() {
  for (const engine of ['matching', 'duration', 'prices', 'ws']) {
    await prisma.engineHeartbeat.upsert({
      where: { engine },
      create: { engine, status: 'OK', lagMs: 0 },
      update: { status: 'OK' },
    });
  }
}

/** Closed duration history so statements and the audit trail have real rows. */
async function seedDurationHistory(users: { id: string }[], pairs: { id: string }[]) {
  const tiers = await prisma.durationTier.findMany({ orderBy: { position: 'asc' }, take: 3 });
  if (tiers.length === 0 || pairs.length === 0) return;
  for (const [index, user] of users.slice(0, 10).entries()) {
    const existing = await prisma.durationPosition.count({ where: { userId: user.id } });
    if (existing > 0) continue;
    const tier = tiers[index % tiers.length];
    const pair = pairs[index % pairs.length];
    if (!tier || !pair) continue;
    const won = index % 3 === 0;
    const stake = new Decimal(50);
    const settledAt = new Date(Date.now() - 3_540_000);
    await prisma.durationPosition.create({
      data: {
        userId: user.id,
        pairId: pair.id,
        tierId: tier.id,
        direction: index % 2 === 0 ? 'LONG' : 'SHORT',
        stake,
        entryPrice: new Decimal('64000'),
        settlementPrice: new Decimal(won ? '64120' : '63890'),
        payoutMultiplier: tier.payoutMultiplier,
        pnl: won ? stake.mul(tier.payoutMultiplier.minus(1)) : stake.negated(),
        status: won ? 'WON' : 'LOST',
        outcome: won ? 'WIN' : 'LOSS',
        template: 'WIN_LOOKING_LOSS',
        seed: `seed-history-${index}`,
        bandBps: 80,
        finalBps: 35,
        wobbleBps: 6,
        opensAt: new Date(Date.now() - 3_600_000),
        expiresAt: settledAt,
        settledAt,
        settlementKey: `seed:${user.id}:${index}`,
      },
    });
  }
}

function fakeAddress(chain: 'EVM' | 'UTXO' | 'TRON', symbol: string, seed: string): string {
  const hash = Buffer.from(seed).toString('hex');
  if (chain === 'EVM') return `0x${hash.padEnd(40, 'a').slice(0, 40)}`;
  if (chain === 'TRON') return `T${hash.padEnd(33, 'b').slice(0, 33)}`;
  return symbol === 'BTC' ? `bc1q${hash.slice(0, 38)}` : `D${hash.slice(0, 33)}`;
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });

