# PokeWallet API mock for e2e runs. Node 22.18+ runs server.ts directly (type stripping).
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
WORKDIR /app
COPY fixtures.json server.ts ./
USER node
ENV PORT=4010
EXPOSE 4010
HEALTHCHECK --interval=5s --timeout=3s --retries=10 CMD wget -qO- http://127.0.0.1:4010/healthz >/dev/null || exit 1
CMD ["node", "server.ts"]
