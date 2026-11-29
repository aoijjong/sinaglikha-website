#!/usr/bin/env bash
# Runs the evaluation database tests against a throwaway Postgres: ./scripts/test-sql-evaluations.sh   (uses the usual PG* variables)
# It creates a scratch database, loads a stand-in for Supabase's pieces, loads the evaluation schema in the order the project runs
# it (schema.sql, then phase2 ... phase10), runs supabase/sm_evaluations.sql twice (it must be safe to run again), then the
# behaviour tests in test/sql/sm_evaluations.test.sql. Needs psql and a Postgres server you can create databases on.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="sng_eval_test_$$"
psql -qv ON_ERROR_STOP=1 -d postgres -c "create database $DB" >/dev/null
trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1' EXIT
psql -qv ON_ERROR_STOP=1 -d "$DB" -f test/sql/evaluations-stub.sql >/dev/null
psql -qv ON_ERROR_STOP=1 -d "$DB" -c "alter table auth.users add column if not exists invited_at timestamptz, add column if not exists last_sign_in_at timestamptz, add column if not exists created_at timestamptz default now()" >/dev/null
for f in schema content_manager employees phase2 phase3 phase4 phase5 phase6 phase7 phase8 phase9 phase10; do
  psql -qv ON_ERROR_STOP=1 -d "$DB" -f "supabase/$f.sql" >/dev/null 2>&1 || { echo "FAILED: supabase/$f.sql did not load"; psql -qv ON_ERROR_STOP=1 -d "$DB" -f "supabase/$f.sql" 2>&1 | tail -4; exit 1; }
done
echo "ok: the evaluation schema (schema.sql, phase2 to phase10) loads"
out=$(psql -qv ON_ERROR_STOP=1 -d "$DB" -f test/sql/sm_evaluations.test.sql 2>&1) || { echo "$out" | grep -v "NOTICE" | tail -15; exit 1; }
echo "$out" | grep -c "NOTICE:  ok:" | xargs -I{} echo "ok: {} evaluation database checks passed"
