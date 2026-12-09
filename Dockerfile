# Multi-stage lean production Dockerfile for TalebStudy API server
# Extracts only the 11 server runtime packages (no Expo/React Native bloat).
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json ./
RUN node -e ' \
  const pkg = JSON.parse(require("fs").readFileSync("package.json", "utf8")); \
  const runtime = ["@trpc/server","axios","cookie","dotenv","express","express-rate-limit","helmet","jose","pg","superjson","zod"]; \
  const serverDeps = Object.fromEntries(runtime.map((k) => [k, pkg.dependencies[k]])); \
  const buildPkg = { name: pkg.name, version: pkg.version, private: true, type: "module", dependencies: serverDeps, devDependencies: { esbuild: pkg.devDependencies.esbuild } }; \
  require("fs").writeFileSync("package.server.json", JSON.stringify(buildPkg, null, 2)); \
' && mv package.server.json package.json \
  && npm install --no-audit --no-fund

COPY tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY drizzle ./drizzle
RUN npx esbuild index=server/_core/index.ts migrate=scripts/migrate-notifications.ts --platform=node --packages=external --bundle --format=esm --outdir=dist \
  && npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle/postgres-migrations ./drizzle/postgres-migrations

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS_ON_START\" = \"true\" ]; then node dist/migrate.js || exit 1; fi; exec node dist/index.js"]
