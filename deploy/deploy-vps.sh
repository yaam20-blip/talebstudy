#!/usr/bin/env bash
# سكريبت النشر الإنتاجي الآمن وغير التدميري لمنصة TalebStudy على خادم Linux VPS
# - يتحقق من الأسرار وإعدادات .env.production قبل أي خطوة.
# - يأخذ نسخة احتياطية فورية لقاعدة PostgreSQL إن كانت تعمل مسبقًا.
# - يبني واجهة الويب الإنتاجية (Same-Origin مع HTTPS) ثم يحدّث حاويات Docker دون مساس بالبيانات.
set -euo pipefail

ENV_FILE="${1:-.env.production}"

if [ ! -f "$ENV_FILE" ]; then
  echo "[deploy] ERROR: missing ${ENV_FILE}. Copy .env.production.example to ${ENV_FILE} and fill secrets first."
  exit 1
fi

echo "[deploy] 1/6 Running production preflight checks..."
node scripts/verify-prod-readiness.mjs "$ENV_FILE"

# تحميل APP_DOMAIN وEXPO_PUBLIC_SENTRY_DSN لبناء حزمة الويب
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

echo "[deploy] 2/6 Taking pre-deploy non-destructive database backup (if running)..."
if docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml ps --status running backup >/dev/null 2>&1; then
  docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml exec -T backup /bin/sh /usr/local/bin/pg-backup.sh || true
fi

echo "[deploy] 3/6 Installing dependencies and building production web bundle for https://${APP_DOMAIN}..."
pnpm install --frozen-lockfile
EXPO_PUBLIC_DEMO_MODE=false \
EXPO_PUBLIC_API_BASE_URL="https://${APP_DOMAIN}" \
EXPO_PUBLIC_SENTRY_DSN="${EXPO_PUBLIC_SENTRY_DSN:-}" \
pnpm build:web

echo "[deploy] 4/6 Validating docker-compose.prod.yml..."
docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml config --quiet

echo "[deploy] 5/6 Building and starting production stack (zero volume reset)..."
docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml up -d --build

echo "[deploy] 6/6 Waiting for /api/ready and verifying live endpoints..."
for i in $(seq 1 30); do
  if curl -fsS "https://${APP_DOMAIN}/api/ready" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

curl -fsS "https://${APP_DOMAIN}/api/health" && echo ""
curl -fsS "https://${APP_DOMAIN}/api/ready" && echo ""
curl -fsSI "https://${APP_DOMAIN}/manifest.json" | head -n 8
curl -fsSI "https://${APP_DOMAIN}/sw.js" | head -n 8
docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml ps
echo "[deploy] SUCCESS: TalebStudy production stack is live on https://${APP_DOMAIN}"
