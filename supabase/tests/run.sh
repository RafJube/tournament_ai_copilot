#!/usr/bin/env bash
# Runs migrations + seed + RLS tests on a throwaway local PostgreSQL cluster (no Supabase needed).
# Usage: supabase/tests/run.sh   (requires PostgreSQL 15+ binaries in PATH or PG_BIN)
set -euo pipefail
export LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8
cd "$(dirname "$0")/.."
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb || echo /opt/homebrew/opt/postgresql@16/bin/initdb)")}"
DIR="$(mktemp -d)"; PORT="${PGTEST_PORT:-55432}"
cleanup() { "$PG_BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT
"$PG_BIN/initdb" -D "$DIR/data" -A trust -U postgres >/dev/null
"$PG_BIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=''" -w start >/dev/null
PSQL=("$PG_BIN/psql" -h "$DIR" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -c "create database app" 
PSQL+=(-d app)
"${PSQL[@]}" -f tests/stub_supabase.sql
for f in migrations/*.sql; do echo "migration: $f"; "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f seed_accounts.sql
"${PSQL[@]}" -f seed_disciplines.sql
"${PSQL[@]}" -f seed_tournament.sql
# the tournament seed must be re-runnable (it replaces the demo tournament)
"${PSQL[@]}" -f seed_tournament.sql
"${PSQL[@]}" -f tests/rls.test.sql
# demo tournaments seed (own stage: the RLS tests above assert exact counts). The owner account must exist first.
OWNER_EMAIL="$(sed -n "s/.*c_owner_email constant text := '\([^']*\)'.*/\1/p" seed_demo_tournaments.sql)"
[ -n "$OWNER_EMAIL" ] || { echo "owner e-mail not found in seed_demo_tournaments.sql"; exit 1; }
"${PSQL[@]}" -c "insert into auth.users (id, email, raw_user_meta_data) select '00000000-0000-0000-0000-00000000a0b1', '$OWNER_EMAIL', '{}' where not exists (select 1 from auth.users where lower(email) = lower('$OWNER_EMAIL'))"
"${PSQL[@]}" -f seed_demo_tournaments.sql
"${PSQL[@]}" -f seed_demo_tournaments.sql   # re-runnable
"${PSQL[@]}" -f tests/seed_demo.test.sql
echo "ALL SQL TESTS PASSED"
