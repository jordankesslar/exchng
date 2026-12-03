export type Stale = 'FRESH' | 'DELAYED' | 'DOWN';

export interface Me {
  id: string;
  email: string;
  status: string;
  kycStatus: string;
  kycTier: number;
  vipLevel: number;
  twoFactorEnabled: boolean;
  referralCode: string;
}

export interface Brand {
  name: string;
  shortName: string;
  tagline: string;
  primaryColor: string;
  accentColor: string;
  supportEmail: string;
  footerText: string;
  priceAttribution: string;
  initials: string;
}

/** Operator switches from /settings/public, mirroring the API's Features. */
export interface Features {
  spot: boolean;
  futures: boolean;
  duration: boolean;
  staking: boolean;
  kycRequired: boolean;
  registrationOpen: boolean;
  emailVerificationRequired: boolean;
  maintenanceBanner: string | null;
}

export interface Pair {
  id: string;
  symbol: string;
  base: { symbol: string; name: string; logoUrl: string | null };
  quote: { symbol: string; name: string };
  priceDecimals: number;
  qtyDecimals: number;
  minQty: string;
  maxQty: string;
  maxLeverage: number;
  spreadBps: number;
  spotEnabled: boolean;
  perpEnabled: boolean;
  durationEnabled: boolean;
  maintenance: boolean;
  price: string | null;
  stale: Stale;
}

export interface TickerFrame {
  pairId: string;
  symbol: string;
  price: string;
  change24h: string;
  updatedAt: number;
  stale: boolean;
}

export interface DurationTier {
  id: string;
  label: string;
  durationSeconds: number;
  minStake: string;
  maxStake: string;
  payoutMultiplier: string;
  entryFeeBps: number;
  maxConcurrent: number;
  open: number;
  eligible: boolean;
}

export interface DurationPreview {
  entryPrice: string;
  stale: Stale;
  potentialPayout: string;
  potentialLoss: string;
  durationSeconds: number;
}

export interface PathPoint {
  t: number;
  p: string;
}

export interface DurationPosition {
  id: string;
  pairId: string;
  symbol: string;
  tierLabel: string;
  direction: 'LONG' | 'SHORT';
  stake: string;
  entryPrice: string;
  price: string;
  roeBps: string;
  pnl: string;
  status: 'OPEN' | 'WON' | 'LOST' | 'CLOSED_EARLY' | 'CANCELLED';
  outcome: 'WIN' | 'LOSS';
  rigged: boolean;
  template: string;
  opensAt: string;
  expiresAt: string;
  remainingMs: number;
  settlementPrice: string | null;
  path: PathPoint[];
  crossAtMs: number;
  decimals: number;
}

export interface DurationHistoryRow {
  id: string;
  symbol: string;
  tierLabel: string;
  durationSeconds: number | null;
  direction: 'LONG' | 'SHORT';
  stake: string;
  entryPrice: string;
  settlementPrice: string | null;
  /** Signed move of the market between entry and settlement, in bps. */
  moveBps: string | null;
  pnl: string;
  /** Return on the stake, in bps, as the ledger actually paid it. */
  roeBps: string;
  payout: string;
  status: string;
  rigged: boolean;
  template: string;
  decimals: number;
  openedAt: string;
  expiresAt: string;
  settledAt: string | null;
}

export interface BalanceRow {
  symbol: string;
  available: string;
  locked: string;
  staked: string;
}

export interface StakeProduct {
  id: string;
  label: string;
  aprBps: number;
  lockDays: number;
  minStake: string;
  maxStake: string;
  capacity: string;
  earlyPenaltyBps: number;
  autoCompound: boolean;
  coin: { symbol: string; name: string; decimals: number; logoUrl: string | null };
}

export interface ActiveStake {
  id: string;
  label: string;
  asset: string;
  amount: string;
  aprBps: number;
  accrued: string;
  claimed: string;
  startedAt: string;
  unlocksAt: string;
  lockDays: number;
  earlyPenaltyBps: number;
  autoCompound: boolean;
}

export interface SupportMessage {
  id: string;
  fromAdmin: boolean;
  authorName: string | null;
  body: string;
  /** "EMAIL" when the message arrived as, or was sent as, mail. */
  via?: string;
  subject?: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface SupportThread {
  userId: string;
  email: string;
  status: string;
  kycStatus: string;
  messages: number;
  unread: number;
  lastBody: string;
  lastFromAdmin: boolean;
  lastAt: string;
}

export interface BookLevel {
  price: string;
  qty: string;
}

export interface Book {
  bids: BookLevel[];
  asks: BookLevel[];
  mark: string;
  stale: Stale;
}
