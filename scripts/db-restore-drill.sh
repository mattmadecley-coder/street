#!/usr/bin/env bash
# Runs ON the VPS (invoked over SSH by .github/workflows/db-restore-drill.yml).
#
# Proves the most recent backup is actually restorable -- not just that a
# file exists. Restores it into a disposable, throwaway Postgres container
# (never the live database), checks a handful of core tables came back with
# rows, then tears the container down either way. Exits nonzero on any
# failure, including "couldn't tell" (e.g. container never came up).
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/root/backups}"
DRILL_CONTAINER="street-restore-drill"
DB_USER="${POSTGRES_USER:-postgres}"
DB_NAME="${POSTGRES_DB:-postgres}"
CHECK_TABLES="${CHECK_TABLES:-products brands site_events}"

cleanup() { docker rm -f "$DRILL_CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

LIVE_CONTAINER="${POSTGRES_CONTAINER:-}"
if [ -z "$LIVE_CONTAINER" ]; then
  LIVE_CONTAINER=$(docker ps --format '{{.Names}}' | grep -i -m1 'postgres\|supabase-db' || true)
fi
if [ -z "$LIVE_CONTAINER" ]; then
  echo "Could not find the live Postgres container automatically. Set POSTGRES_CONTAINER." >&2
  exit 1
fi

DUMP_FILE=$(ls -1t "$BACKUP_DIR"/*.dump 2>/dev/null | head -1 || true)
if [ -z "$DUMP_FILE" ]; then
  echo "No .dump file found in $BACKUP_DIR -- nothing to drill against." >&2
  exit 1
fi

# Confirmed by hand: a dump still being written by db-backup.sh at the same
# moment can be picked up here mid-write, producing a truncated file that
# restores as silently empty/garbled instead of failing loudly. Wait for
# the file's size to stop changing before trusting it -- cheap, and this
# only runs once a week.
SIZE_A=$(stat -c%s "$DUMP_FILE" 2>/dev/null || stat -f%z "$DUMP_FILE")
sleep 5
SIZE_B=$(stat -c%s "$DUMP_FILE" 2>/dev/null || stat -f%z "$DUMP_FILE")
if [ "$SIZE_A" != "$SIZE_B" ]; then
  echo "$DUMP_FILE is still being written (size changed from $SIZE_A to $SIZE_B bytes) -- waiting for it to settle." >&2
  sleep 30
  SIZE_C=$(stat -c%s "$DUMP_FILE" 2>/dev/null || stat -f%z "$DUMP_FILE")
  if [ "$SIZE_B" != "$SIZE_C" ]; then
    echo "$DUMP_FILE is still growing after 35s -- something else is writing it concurrently. Not drilling against a moving target." >&2
    exit 1
  fi
fi

echo "Drilling against: $DUMP_FILE"

# The live container runs the full supabase/postgres image, which needs a
# lot more than POSTGRES_PASSWORD to bootstrap on its own (it expects
# JWT_SECRET, pre-existing supabase_admin/anon/authenticated roles, etc.) --
# confirmed by hand: it exits during its own init scripts without them.
# Our dump only covers the `public` schema anyway, so a plain postgres
# image of the same major version is both sufficient and far simpler; any
# GRANT/ALTER statements in the dump that reference Supabase-only roles
# (anon, authenticated, supabase_admin) fail individually and are expected
# -- pg_restore continues past them, and they carry no table data.
LIVE_IMAGE=$(docker inspect "$LIVE_CONTAINER" --format '{{.Config.Image}}')
PG_MAJOR=$(echo "$LIVE_IMAGE" | sed -E 's#.*:##' | grep -oE '^[0-9]+' || true)
PG_IMAGE="${DRILL_PG_IMAGE:-postgres:${PG_MAJOR:-15}}"
echo "Live container image: $LIVE_IMAGE -- drilling with plain $PG_IMAGE instead"

cleanup # in case a previous run left one behind
docker run -d --name "$DRILL_CONTAINER" \
  -e POSTGRES_PASSWORD=drill -e POSTGRES_USER="$DB_USER" -e POSTGRES_DB="$DB_NAME" \
  "$PG_IMAGE" >/dev/null

echo "Waiting for the drill database to accept connections..."
READY=0
for _ in $(seq 1 30); do
  if docker exec "$DRILL_CONTAINER" pg_isready -U "$DB_USER" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done
if [ "$READY" -ne 1 ]; then
  echo "Drill database never came up -- failing the drill." >&2
  exit 1
fi

docker cp "$DUMP_FILE" "$DRILL_CONTAINER":/tmp/restore.dump
# A handful of harmless "already exists" / ownership warnings from
# pg_restore are normal (roles/extensions that pre-exist in the fresh
# image); don't treat pg_restore's own exit code as pass/fail on its own --
# the row-count checks below are the real test.
docker exec "$DRILL_CONTAINER" pg_restore --no-owner --role="$DB_USER" -U "$DB_USER" -d "$DB_NAME" /tmp/restore.dump || true

echo "--- Row counts after restore (top 20 public tables) ---"
docker exec "$DRILL_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -c "
  select schemaname || '.' || relname, n_live_tup
  from pg_stat_user_tables
  where schemaname = 'public'
  order by n_live_tup desc
  limit 20;
" || true

echo "--- Sanity checks ---"
FAIL=0
for T in $CHECK_TABLES; do
  COUNT=$(docker exec "$DRILL_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -c "select count(*) from \"$T\";" 2>/dev/null | tr -d '[:space:]')
  if [ -z "$COUNT" ] || [ "$COUNT" = "0" ]; then
    echo "FAIL: $T has ${COUNT:-no} rows after restore"
    FAIL=1
  else
    echo "OK: $T has $COUNT rows"
  fi
done

exit $FAIL
