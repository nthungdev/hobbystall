# syntax=docker/dockerfile:1
# Build context: webapp/  (docker build -f apps/api/Dockerfile .)
# Targets: `runtime` (default, API only) and `standalone` (API also serves the SPA via STATIC_DIR).
# `standalone` takes --build-arg APP_NAME and SOURCE_URL, which the web app shows.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS node

FROM node AS base
ENV CI=true PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Newer corepack carries the signing keys for current pnpm releases.
RUN npm install -g corepack@0.37.0 && corepack enable
WORKDIR /repo

# Download every locked package once; this layer only changes with the lockfile. `deploy` stays online:
# its supply-chain check reads registry metadata that `fetch` does not cache.
FROM base AS fetch
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack install && pnpm fetch

FROM fetch AS build
COPY . .
RUN pnpm install --offline --frozen-lockfile --filter "@hobbystall/api..." \
 && pnpm --filter "@hobbystall/api..." run build \
 && pnpm --filter @hobbystall/api deploy --prod /out

FROM fetch AS build-web
ARG APP_NAME=HobbyStall
ARG SOURCE_URL=
ENV APP_NAME=${APP_NAME} SOURCE_URL=${SOURCE_URL}
COPY . .
RUN pnpm install --offline --frozen-lockfile --filter "@hobbystall/web..." \
 && pnpm --filter "@hobbystall/web..." run build

FROM node AS runtime-base
ENV NODE_ENV=production PORT=3000
WORKDIR /app
# Root-owned and read-only for the `node` user that runs the server.
COPY --from=build /out ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/api/healthz" >/dev/null || exit 1
CMD ["node", "dist/index.js"]

FROM runtime-base AS standalone
COPY --from=build-web /repo/apps/web/dist ./public
ARG APP_NAME=HobbyStall
ENV STATIC_DIR=/app/public APP_NAME=${APP_NAME}

FROM runtime-base AS runtime
