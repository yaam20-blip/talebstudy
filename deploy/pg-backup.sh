#!/bin/sh
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
mkdir -p "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/talebstudy_${STAMP}.dump"

echo "[backup] starting PostgreSQL dump -> ${OUT_FILE}"
pg_dump \
  --host="${PGHOST:-db}" \
  --port="${PGPORT:-5432}" \
  --username="${PGUSER:-talebstudy}" \
  --dbname="${PGDATABASE:-talebstudy_prod}" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="${OUT_FILE}"

ls -lh "${OUT_FILE}"

# مزامنة اختيارية خارج الخادم (Off-site S3 / Cloudflare R2) عند ضبط S3_BACKUP_BUCKET
if [ -n "${S3_BACKUP_BUCKET:-}" ]; then
  if command -v rclone >/dev/null 2>&1; then
    echo "[backup] uploading ${OUT_FILE} to rclone remote ${S3_BACKUP_BUCKET}"
    rclone copyto "${OUT_FILE}" "${S3_BACKUP_BUCKET}/talebstudy_${STAMP}.dump"
  elif command -v aws >/dev/null 2>&1; then
    echo "[backup] uploading ${OUT_FILE} to s3://${S3_BACKUP_BUCKET}"
    AWS_ARGS=""
    if [ -n "${S3_BACKUP_ENDPOINT:-}" ]; then
      AWS_ARGS="--endpoint-url ${S3_BACKUP_ENDPOINT}"
    fi
    # shellcheck disable=SC2086
    aws $AWS_ARGS s3 cp "${OUT_FILE}" "s3://${S3_BACKUP_BUCKET}/talebstudy_${STAMP}.dump"
  else
    echo "[backup] WARN: S3_BACKUP_BUCKET is set but neither rclone nor aws CLI is installed in container"
  fi
fi

find "$BACKUP_DIR" -type f -name "talebstudy_*.dump" -mtime "+${RETENTION_DAYS}" -delete
echo "[backup] completed and pruned backups older than ${RETENTION_DAYS} days"
