#!/usr/bin/env bash
# Applies the migration to a throwaway PostgreSQL database with Supabase stand-ins
# (supabase/tests/stubs.sql) and runs supabase/tests/scenario.sql.
# Usage: DATABASE_URL=postgres://user:pass@host:port/postgres scripts/test-db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?set DATABASE_URL to an empty test database}"

psql() { PGOPTIONS="-c client_min_messages=warning" command psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X "$@"; }

psql -c 'drop schema if exists public cascade; create schema public;' \
     -c 'drop schema if exists auth, storage, vault, net, extensions cascade;' >/dev/null
psql -f supabase/tests/stubs.sql >/dev/null
# pg_net is not available on a plain server: stubs.sql provides net.http_post instead.
for f in supabase/migrations/*.sql; do
  sed '/create extension if not exists pg_net/d' "$f" | psql >/dev/null
done
psql -f supabase/tests/scenario.sql
