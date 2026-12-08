#!/usr/bin/env bash
# Runs ON the VPS (invoked over SSH by .github/workflows/db-backup.yml).
#
# Takes a pg_dump of the public schema, ENCRYPTS it with the public certificate
# on this server, rotates old automated dumps, and prints the path of the
# encrypted file it just wrote so the caller can scp it off the VPS.
#
# Why encrypted: the dump holds admin accounts, saved sign-in secrets and
# customer contact details. Only the PUBLIC half of the key lives on this
# server (and in GitHub); the private half lives on Matthew's PC, so a stolen
# backup file cannot be read. No unencrypted dump is ever written by this script.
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
CERT="${BACKUP_CERT:-/root/backup-keys/street-backup.crt}"

if [ ! -s "$CERT" ]; then
  echo "Backup encryption certificate not found at $CERT -- refusing to write an unencrypted backup." >&2
  exit 1
fi

# Find the real database container: it must actually have pg_dump. (Matching on the
# name alone once picked the staging PostgREST container and every backup failed.)
CONTAINER="${POSTGRES_CONTAINER:-}"
if [ -z "$CONTAINER" ]; then
  for candidate in $(docker ps --format '{{.Names}}' | grep -i -E '^supabase-db|postgres' | grep -v -i -E 'postgrest|staging|supavisor'); do
    if docker exec "$candidate" sh -c 'command -v pg_dump >/dev/null 2>&1'; then
      CONTAINER="$candidate"
      break
    fi
  done
fi
if [ -z "$CONTAINER" ]; then
  echo "Could not find a running Postgres container that has pg_dump (see: docker ps)." >&2
  echo "Set POSTGRES_CONTAINER to the right container name and re-run." >&2
  exit 1
fi
if ! docker exec "$CONTAINER" sh -c 'command -v pg_dump >/dev/null 2>&1'; then
  echo "Container $CONTAINER does not have pg_dump." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="$BACKUP_DIR/street-auto-$TIMESTAMP.dump.enc"
TMP="$FILE.partial"
trap 'rm -f "$TMP"' EXIT

# pg_dump -> encrypt, streamed: nothing unencrypted ever touches the disk.
docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc -n public \
  | openssl cms -encrypt -aes256 -binary -stream -outform DER -out "$TMP" "$CERT"

# Sanity-check the result isn't empty/truncated before trusting it.
SIZE=$(stat -c%s "$TMP" 2>/dev/null || stat -f%z "$TMP")
if [ "$SIZE" -lt 4096 ]; then
  echo "Encrypted dump is suspiciously small ($SIZE bytes) -- treating this as a failed backup." >&2
  exit 1
fi
# It must be an encrypted CMS file, not a readable dump.
if head -c 5 "$TMP" | grep -q PGDMP; then
  echo "Output looks like a plain Postgres dump -- refusing to keep it." >&2
  exit 1
fi
mv "$TMP" "$FILE"
trap - EXIT

# Rotate: keep only the $KEEP most recent automated dumps (encrypted ones, and the
# old unencrypted ones from before encryption was added).
ls -1t "$BACKUP_DIR"/street-auto-*.dump.enc 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
ls -1t "$BACKUP_DIR"/street-auto-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f

echo "$FILE"
