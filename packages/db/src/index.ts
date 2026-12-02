import { PrismaClient } from '@prisma/client';

/**
 * Single Prisma client per process.
 *
 * The hot path uses a PgBouncer transaction-pool URL; migrations and advisory
 * locks use the direct URL. `DECIMAL(38,18)` columns surface as `Decimal` and
 * are converted at the service edge, never compared as floats.
 */
declare global {
  // eslint-disable-next-line no-var
  var __exchangePrisma: PrismaClient | undefined;
}

export const prisma: PrismaClient =
  global.__exchangePrisma ??
  new PrismaClient({
    log: process.env.PRISMA_LOG === '1' ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') global.__exchangePrisma = prisma;

export * from '@prisma/client';
