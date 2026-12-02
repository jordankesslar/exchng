# syntax=docker/dockerfile:1.7
# ---------------------------------------------------------------------------
# One image, three entrypoints.
#
# api, ws and web all build from the same pnpm workspace and share the same
# generated Prisma client, so building them once and selecting the process with
# a command is both faster and smaller than three near-identical images. Pick
# the service with `command:` (see docker-compose.yml) or with Coolify's start
# command:
#
#   node apps/api/dist/main.js      # REST API              (PORT, default 4000)
#   node apps/ws/dist/index.js      # socket fan-out        (WS_PORT, default 4001)
#   node apps/web/server.js         # Next.js trader app    (PORT, default 3000)
#
# Build arg SERVICE only sets the default command; every stage is present in
# the final image regardless.
# ---------------------------------------------------------------------------

FROM node:20-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
# Prisma's engines need OpenSSL; argon2 is prebuilt for this platform.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app

# --- dependencies ----------------------------------------------------------
# Only the manifests are copied first, so a source-only change does not
# invalidate the install layer.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/ws/package.json apps/ws/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
# --ignore-scripts: the workspace packages declare `prepare` hooks that run
# `tsc` (contracts, core) or `prisma generate` (db), and none of their sources
# exist in this stage yet, so the hooks would fail. The build stage runs both
# explicitly once the source is present.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --ignore-scripts

# --- build -----------------------------------------------------------------
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/apps/ws/node_modules ./apps/ws/node_modules
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY . .

# argon2 is native. Its install hook was skipped above, so prove the prebuilt
# binding still loads — otherwise the first password check in production would
# be the thing that discovers it is missing.
RUN node -e "require('/app/apps/api/node_modules/argon2'); console.log('argon2 binding ok')"

# The Prisma client must exist before the API typechecks against it.
RUN pnpm --filter @exchange/db exec prisma generate

# Workspace packages first, then the services that import them. @exchange/db
# must be built too: the API's PrismaService extends the client re-exported
# from that package's dist, so without it every model property resolves to
# nothing and the API fails to typecheck.
RUN pnpm --filter @exchange/contracts build \
  && pnpm --filter @exchange/core build \
  && pnpm --filter @exchange/db build \
  && pnpm --filter @exchange/api build \
  && pnpm --filter @exchange/ws build

# The browser bundle inlines the API origin at build time, so it must be known
# here — passing it only as a runtime variable leaves the deployed page calling
# localhost. Set both to the public origins when building for a real host, e.g.
#   --build-arg API_URL=https://api.example.com --build-arg WS_URL=wss://ws.example.com
ARG API_URL=http://localhost:4000
ARG WS_URL=ws://localhost:4001
ENV API_URL=${API_URL}
ENV WS_URL=${WS_URL}

# Next.js is built in standalone mode so the runtime stage needs no node_modules.
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @exchange/web build

# --- runtime ---------------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Compiled server code and the dependencies it still resolves at runtime.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/ws/dist ./apps/ws/dist
COPY --from=build /app/apps/ws/node_modules ./apps/ws/node_modules
COPY --from=build /app/packages ./packages

# Next standalone output already contains its own trimmed node_modules.
COPY --from=build /app/apps/web/.next/standalone ./apps/web-standalone
COPY --from=build /app/apps/web/.next/static ./apps/web-standalone/apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web-standalone/apps/web/public

# Node runs unprivileged; the image writes nothing outside /tmp.
USER node

ARG SERVICE=api
ENV SERVICE=${SERVICE}
EXPOSE 3000 4000 4001

# `SERVICE` only picks the default process; compose overrides it per container.
#
# RUN_MIGRATIONS=true makes the api process push the Prisma schema before it
# starts. A hosted first deploy needs this: the schema cannot be applied by an
# exec into the previous container, because that container is itself crash
# looping until the tables exist. `db push` is idempotent, so later boots are a
# no-op. Leave it unset once the schema is settled, and never set it on more
# than one replica at a time.
CMD ["sh", "-c", "case \"$SERVICE\" in \
  api) if [ \"$RUN_MIGRATIONS\" = \"true\" ]; then \
         echo 'applying prisma schema'; \
         ( cd packages/db && ./node_modules/.bin/prisma db push --skip-generate ) || exit 1; \
       fi; \
       if [ \"$RUN_SEED\" = \"true\" ]; then \
         echo \"seeding (SEED_MODE=${SEED_MODE:-demo})\"; \
         ( cd packages/db && ./node_modules/.bin/tsx src/seed.ts ) || exit 1; \
       fi; \
       exec node --enable-source-maps apps/api/dist/main.js ;; \
  ws)  exec node --enable-source-maps apps/ws/dist/index.js ;; \
  web) exec node apps/web-standalone/apps/web/server.js ;; \
  *)   echo \"Unknown SERVICE '$SERVICE' (expected api, ws or web)\" >&2; exit 1 ;; \
  esac"]
