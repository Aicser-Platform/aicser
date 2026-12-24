"""Schedules keep a rule (every N minutes, chosen days, times, last day of month, cron) next to the old fields.

Revision ID: 2027_01_05_schedule_rules
Revises: 2027_01_04_incident_lifecycle
"""

from alembic import op

revision = "2027_01_05_schedule_rules"
down_revision = "2027_01_04_incident_lifecycle"
branch_labels = None
depends_on = None

TABLES = ("agent_schedules", "notebook_schedules", "workbook_schedules")


def upgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE IF EXISTS {table} ADD COLUMN IF NOT EXISTS rule jsonb")


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE IF EXISTS {table} DROP COLUMN IF EXISTS rule")
