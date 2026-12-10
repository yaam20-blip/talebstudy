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
find "$BACKUP_DIR" -type f -name "talebstudy_*.dump" -mtime "+${RETENTION_DAYS}" -delete
echo "[backup] completed and pruned backups older than ${RETENTION_DAYS} days"
