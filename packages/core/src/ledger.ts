import { dec, Decimal, quantizeDown, sum, ZERO } from './money.js';

/**
 * Double-entry ledger primitives.
 *
 * Every money mutation in the platform is a journal: a set of lines that must
 * balance *per asset*. Balances are never written directly, only derived.
 *
 * Sign convention — universal, independent of account type:
 *   DEBIT  increases an account balance
 *   CREDIT decreases an account balance
 *   balance = sum(debits) - sum(credits)
 *
 * So every transfer emits exactly one DEBIT (the receiver) and one CREDIT (the
 * payer), which keeps the journal balanced 1:1 and makes the sum of all account
 * balances zero per asset — the property the reconciliation worker checks.
 *
 * "Lock 10 USDT" is therefore `CREDIT available 10 / DEBIT locked 10`: the user
 * moves 10 from available to locked and their net position is unchanged.
 */

export const ACCOUNT_TYPES = ['AVAILABLE', 'LOCKED', 'STAKED', 'FEE', 'HOUSE', 'SUSPENSE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Accounts whose balances are shown to the user and reconciled as assets. */
export const USER_ACCOUNT_TYPES: ReadonlySet<AccountType> = new Set<AccountType>([
  'AVAILABLE',
  'LOCKED',
  'STAKED',
]);

export const JOURNAL_KINDS = [
  'DEPOSIT',
  'WITHDRAWAL',
  'WITHDRAWAL_REVERSAL',
  'TRADE',
  'FEE',
  'FUNDING',
  'DURATION_STAKE',
  'DURATION_SETTLE',
  'DURATION_REFUND',
  'STAKING_LOCK',
  'STAKING_UNLOCK',
  'STAKING_REWARD',
  'LIQUIDATION',
  'TRANSFER',
  'ADMIN_CREDIT',
  'ADMIN_DEBIT',
  'REVERSAL',
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export type EntrySide = 'DEBIT' | 'CREDIT';

export interface LedgerLine {
  readonly accountId: string;
  readonly asset: string;
  readonly side: EntrySide;
  readonly amount: Decimal;
}

export interface AccountRef {
  readonly id: string;
  readonly asset: string;
  readonly type: AccountType;
}

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

/** Signed balance delta per account, honouring the normal side of each type. */
export interface SignedDelta {
  readonly accountId: string;
  readonly asset: string;
  readonly delta: Decimal;
}

export function assertBalanced(lines: readonly LedgerLine[]): void {
  if (lines.length < 2) throw new LedgerError('A journal needs at least two lines');
  for (const line of lines) {
    if (!line.accountId) throw new LedgerError('Ledger line without account');
    if (!line.asset) throw new LedgerError('Ledger line without asset');
    if (line.amount.isNegative()) throw new LedgerError('Ledger line amount must be positive');
  }
  const drift = imbalanceByAsset(lines);
  const broken = Object.entries(drift).filter(([, value]) => !value.isZero());
  if (broken.length > 0) {
    const detail = broken.map(([asset, value]) => `${asset} imbalanced by ${value.toString()}`).join(', ');
    throw new LedgerError(`Journal does not balance: ${detail}`);
  }
}

/** Per-asset debit minus credit. Empty when balanced. */
export function imbalanceByAsset(lines: readonly LedgerLine[]): Record<string, Decimal> {
  const totals = new Map<string, Decimal>();
  for (const line of lines) {
    const current = totals.get(line.asset) ?? ZERO;
    totals.set(line.asset, line.side === 'DEBIT' ? current.plus(line.amount) : current.minus(line.amount));
  }
  const result: Record<string, Decimal> = {};
  for (const [asset, value] of totals) result[asset] = value;
  return result;
}

/**
 * Normalize a journal: drop zero lines, merge duplicates, order deterministically
 * and assert balance. Used before persisting so replays are byte-identical.
 */
export function normalizeJournal(lines: readonly LedgerLine[]): LedgerLine[] {
  const merged = new Map<string, LedgerLine>();
  for (const line of lines) {
    if (line.amount.isZero()) continue;
    const key = `${line.accountId}|${line.asset}|${line.side}`;
    const existing = merged.get(key);
    if (existing) {
      merged.set(key, { ...existing, amount: existing.amount.plus(line.amount) });
    } else {
      merged.set(key, { ...line, amount: dec(line.amount) });
    }
  }
  const normalized = [...merged.values()].sort(
    (a, b) =>
      a.asset.localeCompare(b.asset) ||
      a.side.localeCompare(b.side) ||
      a.accountId.localeCompare(b.accountId),
  );
  assertBalanced(normalized);
  return normalized;
}

/** Convert ledger lines into signed balance deltas for posting. */
export function signedDeltas(lines: readonly LedgerLine[], accounts: readonly AccountRef[]): SignedDelta[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const deltas = new Map<string, SignedDelta>();
  for (const line of lines) {
    const account = byId.get(line.accountId);
    if (!account) throw new LedgerError(`Unknown account ${line.accountId}`);
    if (account.asset !== line.asset) {
      throw new LedgerError(`Account ${account.id} holds ${account.asset}, line says ${line.asset}`);
    }
    const signed = line.side === 'DEBIT' ? line.amount : line.amount.negated();
    const existing = deltas.get(account.id);
    deltas.set(account.id, {
      accountId: account.id,
      asset: line.asset,
      delta: existing ? existing.delta.plus(signed) : signed,
    });
  }
  return [...deltas.values()].filter((entry) => !entry.delta.isZero());
}

/**
 * Ledger invariant check used by the reconciliation worker: the sum of every
 * account balance for one asset must be zero, because every journal balances.
 */
export function assertReconciled(asset: string, balances: readonly Decimal[]): Decimal {
  const total = sum(balances);
  if (!total.isZero()) {
    throw new LedgerError(`Reconciliation drift on ${asset}: ${total.toString()}`);
  }
  return total;
}

export interface TransferRequest {
  readonly from: AccountRef;
  readonly to: AccountRef;
  readonly amount: Decimal;
  readonly kind: JournalKind;
  readonly feeAccount?: AccountRef;
  readonly fee?: Decimal;
}

/** Build the two (or three, with a fee) balanced lines for a transfer. */
export function transferLines(request: TransferRequest): LedgerLine[] {
  const { from, to, amount, feeAccount, fee } = request;
  if (amount.isNegative() || amount.isZero()) throw new LedgerError('Transfer amount must be positive');
  if (from.asset !== to.asset) throw new LedgerError('Transfer crosses assets');
  // CREDIT the payer (decrease), DEBIT the receiver (increase).
  const lines: LedgerLine[] = [{ accountId: from.id, asset: from.asset, side: 'CREDIT', amount }];

  if (feeAccount && fee && fee.greaterThan(0)) {
    if (feeAccount.asset !== from.asset) throw new LedgerError('Fee asset mismatch');
    const net = amount.minus(fee);
    if (net.isNegative()) throw new LedgerError('Fee exceeds transfer amount');
    if (!net.isZero()) lines.push({ accountId: to.id, asset: to.asset, side: 'DEBIT', amount: net });
    lines.push({ accountId: feeAccount.id, asset: feeAccount.asset, side: 'DEBIT', amount: fee });
  } else {
    lines.push({ accountId: to.id, asset: to.asset, side: 'DEBIT', amount });
  }

  return normalizeJournal(lines);
}

/** Balanced reversal of a journal, used for corrections and failed payouts. */
export function reverseLines(lines: readonly LedgerLine[]): LedgerLine[] {
  return lines.map((line) => ({
    ...line,
    side: line.side === 'DEBIT' ? ('CREDIT' as EntrySide) : ('DEBIT' as EntrySide),
  }));
}

/** Quantize every line down to the asset precision before persisting. */
export function quantizeLines(lines: readonly LedgerLine[], decimalsByAsset: Record<string, number>): LedgerLine[] {
  return lines
    .map((line) => {
      const dp = decimalsByAsset[line.asset];
      if (dp === undefined) throw new LedgerError(`No precision configured for ${line.asset}`);
      return { ...line, amount: quantizeDown(line.amount, dp) };
    })
    .filter((line) => !line.amount.isZero());
}

