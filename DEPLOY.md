# Deploying the exchange

Three processes come out of one image (`Dockerfile`), chosen by the start
command:

| Service | Command | Listens on |
| --- | --- | --- |
| API | `node apps/api/dist/main.js` | `PORT`, default 4000 |
| Socket gateway | `node apps/ws/dist/index.js` | `WS_PORT`, default 4001 |
| Trader app | `node apps/web-standalone/apps/web/server.js` | `PORT`, default 3000 |

Both Postgres and Redis are required. Mail goes to any SMTP host; the compose
file ships Mailpit so nothing leaves the machine in development.

---

## On this PC

```bash
cp .env.example .env            # then edit the secrets and ADMIN_EMAILS
docker compose up -d --build
docker compose --profile tools run --rm migrate   # schema + demo seed, once
```

Then open <http://localhost:3000>. Mail lands in Mailpit on
<http://localhost:8025>.

The dev stack already running outside Docker binds 3000, 4000, 5432 and 6379,
so stop it first or the containers will fail to bind.

---

## The one thing that breaks a remote deploy

The trader app reads the API origin through `NEXT_PUBLIC_*`, and **Next inlines
those at build time**. Setting them only as runtime variables leaves the
deployed page asking the visitor's own browser to call `localhost:4000`, which
fails with no obvious error.

So the public origins must be passed as **build arguments**:

```bash
docker build \
  --build-arg API_URL=https://api.your-domain.com \
  --build-arg WS_URL=wss://ws.your-domain.com \
  -t exchange-app:latest .
```

In Coolify these go under *Build → Build Arguments*, not *Environment
Variables*. Changing them later needs a rebuild, not a restart.

---

## Coolify

Coolify deploys from a git repository or a registry image. Right now **this
project is not a git repository** — there is no remote for Coolify to pull — so
one of these has to happen first:

1. `git init`, commit, and push to a remote Coolify can read; or
2. build the image here and push it to a registry Coolify can pull from.

Once there is a source, the shape is three resources sharing one build:

- **Postgres** and **Redis** — add them as Coolify services and copy their
  internal connection strings.
- **API** — start command `node apps/api/dist/main.js`, port 4000.
- **Socket gateway** — start command `node apps/ws/dist/index.js`, port 4001.
  It needs websocket upgrades enabled on its domain.
- **Trader app** — start command
  `node apps/web-standalone/apps/web/server.js`, port 3000, plus the two build
  arguments above.

Run the schema push once from Coolify's terminal on the API container:

```bash
cd packages/db && ./node_modules/.bin/prisma db push --skip-generate
```

Omit the seed in production — it creates demo traders with known passwords.

### Environment

Required, no defaults:

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `REDIS_URL` | Redis connection string |
| `JWT_ACCESS_SECRET` | 32+ random chars |
| `JWT_REFRESH_SECRET` | 32+ random chars, different from the above |
| `ENCRYPTION_KEY` | base64 of 32 random bytes; encrypts stored secrets |

Worth setting:

| Variable | Notes |
| --- | --- |
| `ADMIN_EMAILS` | Comma-separated. Accounts that may open `/admin` — see below |
| `APP_URL` | Public trader origin, used in email links |
| `PRICE_PROVIDER` | `coingecko` for live prices, `mock` to run offline |
| `COINGECKO_API_KEY` | Only for the paid tier; the free endpoint needs none |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` | Real mail relay |
| `ADMIN_IP_ALLOWLIST` | Comma-separated prefixes. Empty allows every IP |

The process refuses to boot when a required variable is missing, so
misconfiguration fails at deploy rather than at the first request.

---

## Staff access

`ADMIN_EMAILS` is the allowlist for the staff console. An account that signs in
on the trader app with one of those addresses can open `/admin` with no second
password, and the first time it does the `AdminUser` row is created as
`SUPERADMIN` with a random, unusable password hash — so the allowlist never
becomes a second way to log in with a password.

Leaving `ADMIN_EMAILS` empty switches this off completely; the console then
accepts only its own seeded credentials. That is the safe default, and it means
forgetting to set it locks staff out rather than letting anyone in.

Revoking access is either removing the address from `ADMIN_EMAILS` and
restarting, or setting `active = false` on the `AdminUser` row — an inactive row
is refused even while the address is still allowlisted.

### Before going live

- Set `ADMIN_EMAILS` to real operator addresses; drop the seeded
  `liam.patel1@example.com`.
- Change every seeded password, or skip the seed entirely.
- Set `ADMIN_IP_ALLOWLIST` if staff work from fixed addresses.
- Serve everything over TLS: the admin cookie is only marked `secure` when
  `NODE_ENV=production`.
