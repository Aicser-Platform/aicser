#!/usr/bin/env bash
# Restore test (SOC 2 A1.3 / CC9.1): restore a backup into a throwaway PostgreSQL and check it holds what it should.
# Appends one line per run to the restore log, the evidence an auditor samples.
#
#   deploy/scripts/restore-test.sh path/to/backup.sql.gz [restore-tests.log]
#
# Needs Docker. Nothing touches the running database: the restore goes into a temporary container that is removed.
set -euo pipefail

BACKUP="${1:?usage: restore-test.sh BACKUP.sql.gz [LOG]}"
LOG="${2:-$(dirname "$0")/../restore-tests.log}"
NAME="aicser-restore-test-$$"
IMAGE="${RESTORE_TEST_IMAGE:-pgvector/pgvector:pg16}"
START=$(date +%s)

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

gunzip -t "$BACKUP"
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=restore -e POSTGRES_DB=restore "$IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U postgres -d restore >/dev/null 2>&1 && break; sleep 2; done

# Roles named in the dump may not exist here; the data is what is being tested.
gunzip -c "$BACKUP" | docker exec -i "$NAME" psql -q -U postgres -d restore -v ON_ERROR_STOP=0 >/dev/null 2>&1 || true

count() { docker exec "$NAME" psql -tA -U postgres -d restore -c "SELECT count(*) FROM $1" 2>/dev/null || echo "missing"; }
ORGS=$(count organizations); USERS=$(count users); AUDIT=$(count audit_logs); REV=$(docker exec "$NAME" psql -tA -U postgres -d restore -c "SELECT string_agg(version_num, ',') FROM alembic_version" 2>/dev/null || echo "missing")
SECS=$(( $(date +%s) - START ))

RESULT="ok"
for v in "$ORGS" "$USERS" "$AUDIT"; do
  if [ "$v" = "missing" ] || [ "$v" = "0" ]; then RESULT="failed"; fi
done

LINE="$(date -u +%Y-%m-%dT%H:%M:%SZ) result=$RESULT backup=$(basename "$BACKUP") organizations=$ORGS users=$USERS audit_events=$AUDIT migration=$REV seconds=$SECS"
echo "$LINE" | tee -a "$LOG"
[ "$RESULT" = "ok" ]
