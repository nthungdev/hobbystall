# syntax=docker/dockerfile:1
# Build context: webapp/  (docker build -f apps/web/Dockerfile .)
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS base
ENV CI=true PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Newer corepack carries the signing keys for current pnpm releases.
RUN npm install -g corepack@0.37.0 && corepack enable
WORKDIR /repo

FROM base AS fetch
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack install && pnpm fetch

FROM fetch AS build
ARG APP_NAME=HobbyStall
ARG SOURCE_URL=
ENV APP_NAME=${APP_NAME} SOURCE_URL=${SOURCE_URL}
COPY . .
RUN pnpm install --offline --frozen-lockfile --filter "@hobbystall/web..." \
 && pnpm --filter "@hobbystall/web..." run build

FROM nginxinc/nginx-unprivileged:1.31-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e AS runtime
# The image's entrypoint envsubsts /etc/nginx/templates/*.template into conf.d (defined variables only).
ENV API_UPSTREAM=http://api:3000 HSTS="" EDGE_SECRET=""
COPY apps/web/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --chmod=755 apps/web/nginx/15-defaults.envsh /docker-entrypoint.d/
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
