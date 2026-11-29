"""Monthly assistant routines: the day of the month they run on.

Revision ID: 2026_12_14_schedule_month_day
Revises: 2026_12_13_company_setups
"""

from alembic import op

revision = "2026_12_14_schedule_month_day"
down_revision = "2026_12_13_company_setups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE agent_schedules ADD COLUMN IF NOT EXISTS month_day integer NOT NULL DEFAULT 1")


def downgrade() -> None:
    op.execute("ALTER TABLE agent_schedules DROP COLUMN IF EXISTS month_day")
