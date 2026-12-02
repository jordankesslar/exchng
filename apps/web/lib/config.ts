export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4001';

// Seeded demo trader from packages/db/src/seed.ts — funded and KYC-approved.
export const DEMO_LOGIN = {
  email: 'liam.patel1@example.com',
  password: 'Trader12345!',
};
