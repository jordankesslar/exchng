import { z } from 'zod';
import { decimalString, email, nonNegativeInt, otp, password, positiveInt, reason, slug, symbol, totp, uuid } from './common.js';

/** Auth, registration and account lifecycle contracts. */

export const registerSchema = z.object({
  email,
  password,
  referralCode: z.string().trim().max(24).optional(),
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'Terms must be accepted' }) }),
  timezone: z.string().max(64).optional(),
  language: z.string().max(8).optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  totp: totp.optional(),
  deviceName: z.string().max(80).optional(),
});

export const verifyEmailSchema = z.object({ email, code: otp });
export const resendVerificationSchema = z.object({ email });

export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  password,
  totp: totp.optional(),
});

export const enable2faSchema = z.object({ code: totp });
export const disable2faSchema = z.object({ password: z.string().min(1).max(128), code: totp });

export const refreshSchema = z.object({}).optional();

export const sessionRevokeSchema = z.object({ sessionId: uuid });

export const walletAddressSchema = z.object({
  label: z.string().trim().min(1).max(40),
  coinId: uuid,
  networkId: uuid,
  address: z.string().trim().min(8).max(128),
  memo: z.string().trim().max(64).optional(),
});

export const tradeControlSchema = z.object({
  bias: z.enum(['NEUTRAL', 'WIN', 'LOSS']).default('NEUTRAL'),
  winProbability: z.coerce.number().int().min(0).max(100).default(50),
  mode: z.enum(['NATURAL', 'FORCED', 'SCRIPTED']).default('NATURAL'),
  pairId: uuid.nullable().optional(),
  template: z.enum(['WIN_LOOKING_LOSS', 'SLOW_BLEED', 'SPIKE_AGAINST', 'DOUBLE_FAKE']).nullable().optional(),
  scriptedQueue: z.array(z.enum(['WIN', 'LOSS'])).max(64).default([]),
  note: z.string().max(300).optional(),
});

export const userStateSchema = z.object({
  status: z.enum(['PENDING_EMAIL', 'PENDING_KYC', 'ACTIVE', 'SUSPENDED', 'FROZEN', 'CLOSED']),
  reason,
});

export const adminBalanceAdjustSchema = z.object({
  asset: symbol,
  type: z.enum(['AVAILABLE', 'LOCKED', 'STAKED']).default('AVAILABLE'),
  amount: z.string().trim().regex(/^-?\d{1,24}(\.\d{1,18})?$/),
  reason,
});

export const withdrawalLimitsSchema = z.object({
  daily: decimalString.optional(),
  monthly: decimalString.optional(),
});

export const adminUserListFilters = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['PENDING_EMAIL', 'PENDING_KYC', 'ACTIVE', 'SUSPENDED', 'FROZEN', 'CLOSED']).optional(),
  kycStatus: z.enum(['NOT_STARTED', 'PENDING', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'RESUBMIT_REQUIRED']).optional(),
  bias: z.enum(['NEUTRAL', 'WIN', 'LOSS']).optional(),
  tagged: slug.optional(),
});

export const adminNoteSchema = z.object({ body: z.string().trim().min(1).max(2_000) });

export const messageSchema = z.object({
  channel: z.enum(['IN_APP', 'EMAIL']),
  subject: z.string().trim().max(140).optional(),
  body: z.string().trim().min(1).max(4_000),
});

export const impersonateSchema = z.object({ userId: uuid, minutes: positiveInt.max(240).default(30) });

export const adminLoginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  totp: z.string().min(6).max(6),
});

/**
 * Staff accounts.
 *
 * READONLY is absent from the creatable roles on purpose -- it exists for
 * accounts demoted by hand, and handing someone a console login that can see
 * every trader's balance but do nothing is rarely what an operator means.
 */
export const adminRoles = ['ADMIN', 'COMPLIANCE', 'SUPPORT', 'FINANCE', 'READONLY'] as const;

export const staffCreateSchema = z.object({
  email,
  name: z.string().trim().min(2).max(80),
  role: z.enum(adminRoles),
});

export const staffUpdateSchema = z.object({
  // Both optional so a caller can change one without restating the other.
  role: z.enum(adminRoles).optional(),
  active: z.boolean().optional(),
  name: z.string().trim().min(2).max(80).optional(),
});

export const tagSchema = z.object({ tag: slug });

export const capSchema = z.object({ dailyDeposit: decimalString, dailyTradeVolume: decimalString, tier: nonNegativeInt.max(3) });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type TradeControlInput = z.infer<typeof tradeControlSchema>;
export type AdminBalanceAdjustInput = z.infer<typeof adminBalanceAdjustSchema>;
