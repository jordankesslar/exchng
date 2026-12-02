import { z } from 'zod';

/** Shared primitives for every boundary. No untyped input reaches a service. */

export const email = z.string().trim().toLowerCase().email().max(254);

export const password = z
  .string()
  .min(10, 'At least 10 characters')
  .max(128, 'At most 128 characters')
  .regex(/[a-z]/, 'Needs a lowercase letter')
  .regex(/[A-Z]/, 'Needs an uppercase letter')
  .regex(/[0-9]/, 'Needs a digit');

export const uuid = z.string().uuid();

export const slug = z
  .string()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9-]+$/, 'Lowercase letters, digits and dashes only');

export const symbol = z.string().trim().toUpperCase().min(2).max(12).regex(/^[A-Z0-9]+$/);

/** A decimal input string; validated again with decimal.js server side. */
export const decimalString = z
  .string()
  .trim()
  .regex(/^\d{1,24}(\.\d{1,18})?$/, 'Positive decimal with up to 18 places');

export const signedDecimalString = z
  .string()
  .trim()
  .regex(/^-?\d{1,24}(\.\d{1,18})?$/, 'Decimal with up to 18 places');

export const positiveInt = z.coerce.number().int().positive();
export const nonNegativeInt = z.coerce.number().int().nonnegative();
export const bps = z.coerce.number().int().min(0).max(10_000);
export const percent = z.coerce.number().min(0).max(100);

export const otp = z.string().regex(/^\d{6}$/, 'Six digits');
export const totp = z.string().regex(/^\d{6}$/, 'Six digits');

export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const sort = z.object({
  sortBy: z.string().max(40).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});

export const isoDate = z.string().datetime({ offset: true });

export const reason = z.string().trim().min(3).max(500);

export const LANGUAGE = z.enum(['en', 'es', 'pt', 'tr', 'vi', 'id']);

export const timezone = z.string().min(1).max(64);

export type Pagination = z.infer<typeof pagination>;
export type PageMeta = { page: number; pageSize: number; total: number; totalPages: number };

/** Standard envelope for paginated responses. */
export function page<T>(items: T[], meta: PageMeta) {
  return { items, meta };
}
