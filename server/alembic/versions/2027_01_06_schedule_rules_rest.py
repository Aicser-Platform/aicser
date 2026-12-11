"""Folder syncs and customer segments keep a schedule rule too (models and AI decisions keep theirs in JSON).

Revision ID: 2027_01_06_schedule_rules_rest
Revises: 2027_01_05_schedule_rules
"""

from alembic import op

revision = "2027_01_06_schedule_rules_rest"
down_revision = "2027_01_05_schedule_rules"
branch_labels = None
depends_on = None

TABLES = ("drive_links", "segmentations")


def upgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE IF EXISTS {table} ADD COLUMN IF NOT EXISTS rule jsonb")


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE IF EXISTS {table} DROP COLUMN IF EXISTS rule")
