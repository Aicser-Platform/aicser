"""Incidents for everything the platform runs: investigation, diagnosis, proposed fix, attempts and lesson.

The catalog's incident inbox (catalog_incidents) becomes the one inbox for failures anywhere (pipelines, scheduled
notebooks and spreadsheets, agent schedules, quality tests, model drift, stale metrics, broken charts). Status gains
investigating / diagnosed / fixing / needs_person, so it widens. Skipped where the table does not exist (Community
Edition).

Revision ID: 2027_01_04_incident_lifecycle
Revises: 2027_01_03_schedule_conversation
"""

from alembic import op

revision = "2027_01_04_incident_lifecycle"
down_revision = "2027_01_03_schedule_conversation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    DO $$
    BEGIN
      IF to_regclass('public.catalog_incidents') IS NOT NULL THEN
        ALTER TABLE catalog_incidents ALTER COLUMN status TYPE varchar(16);
        ALTER TABLE catalog_incidents ADD COLUMN IF NOT EXISTS diagnosis jsonb;
        ALTER TABLE catalog_incidents ADD COLUMN IF NOT EXISTS proposal jsonb;
        ALTER TABLE catalog_incidents ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
        ALTER TABLE catalog_incidents ADD COLUMN IF NOT EXISTS run_id varchar(64);
        ALTER TABLE catalog_incidents ADD COLUMN IF NOT EXISTS lesson text;
        CREATE INDEX IF NOT EXISTS ix_catalog_incidents_cause ON catalog_incidents (organization_id, cause, cause_id);
      END IF;
    END $$;
    """)


def downgrade() -> None:
    op.execute("""
    DO $$
    BEGIN
      IF to_regclass('public.catalog_incidents') IS NOT NULL THEN
        DROP INDEX IF EXISTS ix_catalog_incidents_cause;
        ALTER TABLE catalog_incidents DROP COLUMN IF EXISTS lesson;
        ALTER TABLE catalog_incidents DROP COLUMN IF EXISTS run_id;
        ALTER TABLE catalog_incidents DROP COLUMN IF EXISTS attempts;
        ALTER TABLE catalog_incidents DROP COLUMN IF EXISTS proposal;
        ALTER TABLE catalog_incidents DROP COLUMN IF EXISTS diagnosis;
      END IF;
    END $$;
    """)
