# Multi-stage lean production Dockerfile for TalebStudy API server
# Extracts only the 11 server runtime packages (no Expo/React Native bloat).
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
COPY scripts/extract-server-package.mjs ./scripts/extract-server-package.mjs
RUN node scripts/extract-server-package.mjs package.server.json \
  && mv package.server.json package.json \
  && rm -f pnpm-lock.yaml \
  && npm install --no-audit --no-fund --save-exact

COPY tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY drizzle ./drizzle
RUN npx esbuild index=server/_core/index.ts migrate=scripts/migrate-notifications.ts bootstrap-owner=scripts/bootstrap-platform-owner.ts --platform=node --packages=external --bundle --format=esm --outdir=dist \
  && npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle/postgres-migrations ./drizzle/postgres-migrations
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS_ON_START\" = \"true\" ]; then node dist/migrate.js || exit 1; fi; exec node dist/index.js"]
