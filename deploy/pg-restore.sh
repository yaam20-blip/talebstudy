#!/bin/sh
set -eu

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <path-to-backup.dump>"
  exit 1
fi

DUMP_FILE="$1"
if [ ! -f "$DUMP_FILE" ]; then
  echo "[restore] file not found: $DUMP_FILE"
  exit 1
fi

echo "[restore] restoring ${DUMP_FILE} into ${PGDATABASE:-talebstudy_prod}"
pg_restore \
  --host="${PGHOST:-db}" \
  --port="${PGPORT:-5432}" \
  --username="${PGUSER:-talebstudy}" \
  --dbname="${PGDATABASE:-talebstudy_prod}" \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  "${DUMP_FILE}"

echo "[restore] completed successfully"
