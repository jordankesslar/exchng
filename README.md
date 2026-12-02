# Exchange — white-label crypto venue

Spot, perpetual and duration trading, staking, KYC, wallets and a total-control
admin console on one monorepo. The brand name is data in the database, not a
string in the code, so a deployment is re-skinned from the admin panel with no
rebuild.

## Verified state

Everything below was run against a live stack on this machine, not asserted:

| Check | Command | Result |
| --- | --- | --- |
| Unit + property tests | `pnpm test` | 8/8 tasks, 62 tests |
| Typecheck, all packages | `pnpm typecheck` | 8/8 tasks clean |
| Full backend flow | `pnpm e2e` | 22 checks pass |
| WebSocket fan-out | `pnpm smoke:ws` | live ticker frames received |
| Auth boundaries | `pnpm smoke:auth` | 6/6 hold |

`pnpm e2e` registers and email-verifies a trader through Mailpit, logs in, funds
the account, places and cancels a spot order, then has an admin force a **LOSS**
on the trader, opens a duration contract, and asserts the contract settles red,
the stake is debited by exactly the stake, and the ledger still reconciles to
zero drift across all ten assets.

## Layout

```
apps/api          NestJS: REST, auth, ledger, matching, duration engine, admin
apps/ws           WebSocket fan-out gateway (Redis bus, per-channel subscriptions)
packages/core     money, fees, ledger invariants, order book, margin, path generator
packages/contracts  Zod schemas shared by every boundary
packages/db       Prisma schema, migrations, deterministic seed
scripts/          e2e suite, websocket smoke test, auth boundary checks
```

## Getting up

```bash
pnpm install
docker run -d --name ex-postgres -e POSTGRES_USER=exchange -e POSTGRES_PASSWORD=exchange \
  -e POSTGRES_DB=exchange -p 5432:5432 postgres:16-alpine
docker run -d --name ex-redis -p 6379:6379 redis:7-alpine
docker run -d --name ex-mailpit -p 1025:1025 -p 8025:8025 axllent/mailpit

pnpm db:migrate        # or: pnpm --filter @exchange/db push
pnpm db:seed
pnpm build
node apps/api/dist/main.js     # http://localhost:4000
node apps/ws/dist/index.js     # ws://localhost:4001
```

Mailpit's UI at <http://localhost:8025> shows every transactional email,
including the six-digit verification code.

Seeded credentials:

- admin `admin@exchange.local` / `Admin12345!` (role `SUPERADMIN`)
- demo trader `ava.chen@exchange.local` / `Trader12345!`

## Money rules

Balances are `DECIMAL(38,18)` and every intermediate is `decimal.js` at 40-digit
precision. `LedgerService.post` is the only writer: each mutation is a balanced
double-entry journal inside a transaction, keyed on an idempotency string, so a
retry or crash replay returns the original journal instead of double-posting.
`GET /admin/reconcile` proves debits equal credits per asset.

## Duration rigging

A duration outcome is decided when the contract opens and stored on the row with
its seed, template, band and final move, so the visible path is replayable from
the database alone. `isWinningSettlement(direction, entry, settlement)` in
`packages/core/src/path.ts` is the single source of truth for who won; the
engine, early close and admin force all call it. Synthetic ticks publish only on
`duration:{positionId}` and the owner's personal channels, never the global pair
ticker.

## Prices

One scheduled poller owns all upstream traffic and writes Redis; every read
endpoint and WS frame is cache-only, so user growth adds zero upstream calls.
`PRICE_PROVIDER=mock` runs the venue fully offline from each coin's stored
`referencePrice`. The staleness ladder marks quotes `DELAYED` past 30s and
blocks new opens past 60s.

See `DECISIONS.md` for the trade-offs behind each of these.
