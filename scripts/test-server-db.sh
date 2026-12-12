#!/usr/bin/env bash
# Run the server's tests against a real, throwaway Postgres (pgvector) and Redis.
#
# Starts two containers on ports nobody else uses (55432, 56379), brings the database to the migrations' head, runs
# pytest, and removes the containers afterwards. It never touches the stack's own database: tests that wipe tables
# would otherwise wipe real data.
#
#   scripts/test-server-db.sh                      # every server test
#   scripts/test-server-db.sh tests/ee/modules/messaging -x
set -euo pipefail
cd "$(dirname "$0")/../server"

PG=aicser-test-pg-$$
RD=aicser-test-redis-$$
cleanup() { docker rm -f "$PG" "$RD" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --rm --name "$PG" -p 127.0.0.1:55432:5432 -e POSTGRES_USER=aicser -e POSTGRES_PASSWORD=aicser \
  -e POSTGRES_DB=aicser_test pgvector/pgvector:pg16 >/dev/null
docker run -d --rm --name "$RD" -p 127.0.0.1:56379:6379 redis:7-alpine >/dev/null
# Over TCP: during first-time setup Postgres answers only on its socket, then restarts.
for _ in $(seq 90); do docker exec "$PG" pg_isready -h 127.0.0.1 -U aicser -d aicser_test >/dev/null 2>&1 && break; sleep 1; done

export AISER_EDITION=enterprise TESTING=1
export DATABASE_URL=postgresql+asyncpg://aicser:aicser@127.0.0.1:55432/aicser_test
export POSTGRES_SERVER=127.0.0.1 POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=55432 POSTGRES_USER=aicser POSTGRES_PASSWORD=aicser POSTGRES_DB=aicser_test
export REDIS_URL=redis://127.0.0.1:56379/0 REDIS_HOST=127.0.0.1 REDIS_PORT=56379
export SECRET_KEY="$(openssl rand -hex 32)" JWT_SECRET_KEY="$(openssl rand -hex 32)" JWT_SECRET="$(openssl rand -hex 32)"
export ENCRYPTION_KEY="$(.venv/bin/python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')"

docker exec "$PG" psql -U aicser -d aicser_test -qc "CREATE EXTENSION IF NOT EXISTS vector" >/dev/null
.venv/bin/alembic upgrade heads >/dev/null
# TEST_AS_APP_ROLE=1: run the tests as the server's own role (no superuser, row-level security on), as in production.
if [ "${TEST_AS_APP_ROLE:-}" = 1 ]; then
  export AISER_DB_APP_PASSWORD="$(openssl rand -hex 16)"
  db_env="$(.venv/bin/python scripts/db_roles.py setup)"
  eval "$db_env"
fi
.venv/bin/python -m pytest -q -p no:cacheprovider --import-mode=importlib -W ignore --ignore=tests/integration "${@:-tests}"
