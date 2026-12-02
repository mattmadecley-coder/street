#!/usr/bin/env bash
# Runs ON the VPS (invoked over SSH by .github/workflows/db-backup.yml).
#
# Takes a pg_dump of the public schema, rotates old automated dumps so disk
# doesn't fill up, and prints the path of the file it just wrote so the
# caller can scp it off the VPS.
#
# This is additive to the existing manual practice (docs/ADMIN.md): dumps
# taken by hand before a migration still land in the same directory as
# street-public-*/pre-prod-* and are left alone by the rotation below --
# only files this script itself wrote (street-auto-*) are ever deleted.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/root/backups}"
KEEP="${BACKUP_KEEP:-14}"
DB_USER="${POSTGRES_USER:-postgres}"
DB_NAME="${POSTGRES_DB:-postgres}"

CONTAINER="${POSTGRES_CONTAINER:-}"
if [ -z "$CONTAINER" ]; then
  CONTAINER=$(docker ps --format '{{.Names}}' | grep -i -m1 'postgres\|supabase-db' || true)
fi
if [ -z "$CONTAINER" ]; then
  echo "Could not find the Postgres container automatically (looked for a name containing 'postgres' or 'supabase-db')." >&2
  echo "Set POSTGRES_CONTAINER to the right container name (see: docker ps) and re-run." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="$BACKUP_DIR/street-auto-$TIMESTAMP.dump"

docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc -n public > "$FILE"

# Sanity-check the dump isn't empty/truncated before trusting it.
SIZE=$(stat -c%s "$FILE" 2>/dev/null || stat -f%z "$FILE")
if [ "$SIZE" -lt 1024 ]; then
  echo "Dump file is suspiciously small ($SIZE bytes) -- treating this as a failed backup." >&2
  rm -f "$FILE"
  exit 1
fi

# Rotate: keep only the $KEEP most recent automated dumps.
ls -1t "$BACKUP_DIR"/street-auto-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f

echo "$FILE"
