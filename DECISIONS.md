# DECISIONS

Technical choices made while building this platform, with the trade-off each
one accepts. Requirements in `task.md` are treated as fixed; everything below is
how they were satisfied.

## Runtime and transport

- **`ws` instead of uWebSocket.js for `apps/ws`.** The channel contract,
  subscription caps, heartbeat eviction, backpressure handling and Redis fan-out
  are identical; only the transport library differs. It removes a native build
  step on Windows and keeps CI simple. Swapping it is a single-file change.
- **In-process engines by default.** `ENGINE_INLINE_DURATION` and
  `ENGINE_INLINE_PRICES` let the API own the 250ms duration loop and the price
  poller so `docker compose up` produces a live venue with no extra workers. The
  flags flip them off when the dedicated workers run.
- **CommonJS build for the API.** Nest's DI reads decorator metadata at runtime;
  esbuild/tsx does not emit it, which made every provider inject `undefined`.
  Compiling with `tsc` and running `dist/main.js` is the supported path.

## Money

- **`DECIMAL(38,18)` plus `decimal.js`, never floats.** All arithmetic goes
  through `@exchange/core`. Quantisation always rounds down on customer credits
  and settlement so the house can never overpay by a sub-unit.
- **Balances are a projection.** Nothing writes `Account.balance` except
  `LedgerService.post`, inside a transaction, keyed on an idempotency string.
  Retries and crash replays therefore cannot double-post, and reconciliation
  proves the system nets to zero per asset.

## Duration contracts

- **Outcome is decided at open, not at expiry.** The rig resolves when the
  position is created and the chosen `outcome`, `seed`, `template`, `bandBps`
  and `finalBps` are written to the row, so the path is replayable from the
  database alone. A position opened before a bias change keeps the outcome it
  was sold under, which is also what an audit expects.
- **One authoritative win/loss test.** `isWinningSettlement(direction, entry,
  settlement)` lives in core. Settlement, early close and admin force all call
  it. A LONG wins above entry, a SHORT below. This replaced an inline comparison
  that ignored direction and inverted every SHORT and every forced `SETTLE_NOW`.
- **Synthetic ticks stay per-position.** Path ticks publish on
  `duration:{positionId}` and the owner's personal channels only, so two users
  on opposite rigs can never corrupt each other's view.

## Prices

- **A reference price is stored on the coin.** The mock provider and the
  fallback path seed from `Coin.referencePrice`, so a market never displays at
  `1.0000` when the feed is cold or the demo provider is active. Pair prices are
  derived as `base / quote` in quote units.
- **One poller, cache-only readers.** Every read endpoint and every WS ticker
  frame comes from Redis. User growth therefore adds zero upstream calls, which
  is what keeps the CoinGecko free tier viable.

## Demo affordances

- **The deposit faucet is disabled in production.** `POST /wallet/deposits/claim`
  lets a demo trader fund an account without a chain scanner, and the amount is
  client-supplied, so it is hard-blocked for `NODE_ENV=production` where real
  credits come only from observed on-chain transfers.
- **Admin routes are excluded from the user guard.** Admin controllers carry
  their own bearer scheme (`JWT_ACCESS_SECRET:admin`) and are authorised by
  `AdminGuard`. The global `JwtAuthGuard` skips controllers whose class name
  starts with `Admin`, otherwise every staff request failed with `BAD_TOKEN`.
