import { z } from 'zod';
import { decimalString, nonNegativeInt, positiveInt, reason, symbol, uuid } from './common.js';

/** Spot, perpetual and duration order contracts. */

export const orderSide = z.enum(['BUY', 'SELL']);
export const orderType = z.enum(['LIMIT', 'MARKET', 'STOP_LIMIT', 'STOP_MARKET']);
export const timeInForce = z.enum(['GTC', 'IOC', 'FOK']);

export const spotOrderSchema = z.object({
  pairId: uuid,
  side: orderSide,
  type: orderType,
  qty: decimalString,
  price: decimalString.optional(),
  stopPrice: decimalString.optional(),
  tif: timeInForce.default('GTC'),
  postOnly: z.boolean().default(false),
  clientOrderId: z.string().trim().max(64).optional(),
});

export const ocoOrderSchema = z.object({
  pairId: uuid,
  side: orderSide,
  qty: decimalString,
  limitPrice: decimalString,
  stopPrice: decimalString,
  stopLimitPrice: decimalString,
});

export const cancelOrderSchema = z.object({ orderId: uuid });
export const cancelAllSchema = z.object({ pairId: uuid.optional() });

export const perpOpenSchema = z.object({
  pairId: uuid,
  side: orderSide,
  marginMode: z.enum(['ISOLATED', 'CROSS']).default('ISOLATED'),
  leverage: positiveInt.max(125).default(10),
  qty: decimalString,
  type: z.enum(['LIMIT', 'MARKET']).default('MARKET'),
  price: decimalString.optional(),
  reduceOnly: z.boolean().default(false),
  takeProfit: decimalString.optional(),
  stopLoss: decimalString.optional(),
});

export const perpCloseSchema = z.object({
  positionId: uuid,
  qty: decimalString.optional(),
  type: z.enum(['LIMIT', 'MARKET']).default('MARKET'),
  price: decimalString.optional(),
});

export const marginModeSchema = z.object({ positionId: uuid, marginMode: z.enum(['ISOLATED', 'CROSS']) });
export const addMarginSchema = z.object({ positionId: uuid, amount: decimalString });

/** Duration tickets are validated again server side against tier bounds. */
export const durationOpenSchema = z.object({
  pairId: uuid,
  tierId: uuid,
  direction: z.enum(['LONG', 'SHORT']),
  stake: decimalString,
  idempotencyKey: z.string().trim().min(8).max(64).optional(),
});

export const durationCloseSchema = z.object({ positionId: uuid });

export const stakeOpenSchema = z.object({
  productId: uuid,
  amount: decimalString,
  autoCompound: z.boolean().default(false),
});

export const stakeRedeemSchema = z.object({ stakeId: uuid });

export const depositAddressQuery = z.object({ coinId: uuid, networkId: uuid });

export const depositClaimSchema = z.object({
  coinId: uuid,
  networkId: uuid,
  txHash: z.string().trim().min(16).max(128),
  // Demo faucet amount. Real credits arrive from the chain scanners, which pass
  // the observed transfer value server-side.
  amount: decimalString.optional(),
});

export const withdrawSchema = z.object({
  coinId: uuid,
  networkId: uuid,
  amount: decimalString,
  address: z.string().trim().min(8).max(128),
  memo: z.string().trim().max(64).optional(),
  totp: z.string().length(6),
  emailConfirmToken: z.string().max(64).optional(),
  addressBookId: uuid.optional(),
});

export const favoritePairSchema = z.object({ pairId: uuid, favorite: z.boolean() });

/** KYC wizard. */
export const kycIdentitySchema = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  country: z.string().trim().length(2).toUpperCase(),
  addressLine1: z.string().trim().min(3).max(120),
  addressLine2: z.string().trim().max(120).optional(),
  city: z.string().trim().min(1).max(60),
  postalCode: z.string().trim().min(2).max(20),
  documentType: z.enum(['PASSPORT', 'NATIONAL_ID', 'DRIVERS_LICENSE']),
  documentNumber: z.string().trim().min(3).max(40),
});

/**
 * Document uploads are multipart, so only the kind travels as a field. The
 * content type is read from the file's own magic bytes rather than taken from
 * the client, and the size is the received length, so neither is declared
 * here: a claim from the client would be worthless for both.
 */
export const kycUploadSchema = z.object({
  kind: z.enum(['DOCUMENT_FRONT', 'DOCUMENT_BACK', 'SELFIE']),
});

export const kycSubmitSchema = z.object({ applicationId: uuid });

export const kycRejectSchema = z.object({
  applicationId: uuid,
  reasonCode: z.enum(['BLURRY', 'EXPIRED_DOCUMENT', 'NAME_MISMATCH', 'SELFIE_MISMATCH', 'DUPLICATE', 'OTHER']),
  note: reason,
});

export const coinSchema = z.object({
  symbol,
  name: z.string().trim().min(2).max(40),
  coingeckoId: z.string().trim().min(2).max(80),
  decimals: nonNegativeInt.max(18),
  logoUrl: z.string().url().max(300).optional(),
  depositEnabled: z.boolean().default(true),
  withdrawEnabled: z.boolean().default(true),
  maintenance: z.boolean().default(false),
  minDeposit: decimalString.default('0'),
  minWithdraw: decimalString.default('0'),
  withdrawFee: decimalString.default('0'),
  withdrawFeeBps: nonNegativeInt.max(2_000).default(0),
  maxWithdraw: decimalString.default('0'),
  enabled: z.boolean().default(true),
});

export const networkSchema = z.object({
  coinId: uuid,
  name: z.string().trim().min(2).max(40),
  chain: z.enum(['EVM', 'UTXO', 'TRON']),
  chainId: z.string().trim().max(24).optional(),
  contractAddress: z.string().trim().max(128).optional(),
  requiredConfirmations: positiveInt.max(1_000).default(12),
  enabled: z.boolean().default(true),
});

export const depositAddressSchema = z.object({
  coinId: uuid,
  networkId: uuid,
  address: z.string().trim().min(8).max(128),
  memo: z.string().trim().max(64).optional(),
  label: z.string().trim().max(40).optional(),
  userId: uuid.optional(),
  enabled: z.boolean().default(true),
});

export const pairSchema = z.object({
  baseCoinId: uuid,
  quoteCoinId: uuid,
  symbol: z.string().trim().toUpperCase().min(5).max(24),
  priceDecimals: nonNegativeInt.max(12).default(2),
  qtyDecimals: nonNegativeInt.max(12).default(6),
  minQty: decimalString.default('0.0001'),
  maxQty: decimalString.default('1000000'),
  maxLeverage: nonNegativeInt.max(125).default(20),
  makerBps: nonNegativeInt.max(200).optional(),
  takerBps: nonNegativeInt.max(200).optional(),
  spreadBps: nonNegativeInt.max(300).default(6),
  enabled: z.boolean().default(true),
  spotEnabled: z.boolean().default(true),
  perpEnabled: z.boolean().default(true),
  durationEnabled: z.boolean().default(true),
  maintenance: z.boolean().default(false),
});

export const adminWithdrawalDecisionSchema = z.object({
  withdrawalId: uuid,
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: reason.optional(),
  txHash: z.string().trim().max(128).optional(),
});

export const durationTierSchema = z.object({
  label: z.string().trim().min(1).max(24),
  durationSeconds: positiveInt.max(86_400),
  minStake: decimalString,
  maxStake: decimalString,
  payoutMultiplier: z.string().trim().regex(/^\d{1,4}(\.\d{1,6})?$/),
  entryFeeBps: nonNegativeInt.max(2_000).default(0),
  enabled: z.boolean().default(true),
  maxConcurrent: positiveInt.max(50).default(5),
  minKycTier: nonNegativeInt.max(3).default(0),
  minVipLevel: nonNegativeInt.max(10).default(0),
  position: nonNegativeInt.default(0),
});

export const durationGlobalsSchema = z.object({
  enabled: z.boolean(),
  allowedPairIds: z.array(uuid).max(200),
  directionLock: z.enum(['BOTH', 'LONG_ONLY', 'SHORT_ONLY']).default('BOTH'),
  earlyClose: z.boolean().default(false),
  settlementDecimals: positiveInt.max(18).default(8),
  bandBps: nonNegativeInt.max(5_000).default(80),
  finalBps: nonNegativeInt.max(5_000).default(35),
  wobbleBps: nonNegativeInt.max(500).default(6),
  crossMarginBps: nonNegativeInt.max(500).default(8),
  driftShare: z.coerce.number().min(0.4).max(0.6).default(0.5),
  stallShare: z.coerce.number().min(0.2).max(0.3).default(0.25),
});

export const durationOverrideSchema = z.object({
  positionId: uuid,
  action: z.enum(['FORCE_WIN', 'FORCE_LOSS', 'SETTLE_NOW', 'EXTEND', 'SHORTEN', 'SET_PRICE', 'SET_TEMPLATE']),
  value: z.string().trim().max(64).optional(),
});

export const priceInjectionSchema = z.object({
  pairId: uuid,
  price: decimalString,
  ttlSeconds: positiveInt.max(3_600).default(30),
  note: z.string().max(200).optional(),
});

export const stakeProductSchema = z.object({
  asset: symbol,
  label: z.string().trim().min(2).max(40),
  aprBps: nonNegativeInt.max(10_000),
  lockDays: nonNegativeInt.max(365),
  minStake: decimalString,
  maxStake: decimalString,
  capacity: decimalString,
  earlyPenaltyBps: nonNegativeInt.max(10_000).default(0),
  autoCompound: z.boolean().default(true),
  enabled: z.boolean().default(true),
  visible: z.boolean().default(true),
});


export type SpotOrderInput = z.infer<typeof spotOrderSchema>;
export type DurationOpenInput = z.infer<typeof durationOpenSchema>;
export type WithdrawInput = z.infer<typeof withdrawSchema>;
export type KycIdentityInput = z.infer<typeof kycIdentitySchema>;
export type DurationTierInput = z.infer<typeof durationTierSchema>;
export type CoinInput = z.infer<typeof coinSchema>;
export type PairInput = z.infer<typeof pairSchema>;
