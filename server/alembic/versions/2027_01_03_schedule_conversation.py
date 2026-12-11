"""Scheduled tasks report into the Ask conversation they were set up from.

Revision ID: 2027_01_03_schedule_conversation
Revises: 2027_01_02_board_kind
"""

from alembic import op

revision = "2027_01_03_schedule_conversation"
down_revision = "2027_01_02_board_kind"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE agent_schedules ADD COLUMN IF NOT EXISTS conversation_id varchar(64)")


def downgrade() -> None:
    op.execute("ALTER TABLE agent_schedules DROP COLUMN IF EXISTS conversation_id")
