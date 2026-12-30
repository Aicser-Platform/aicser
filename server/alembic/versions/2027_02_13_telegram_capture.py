"""Telegram contact capture: people who join a linked group or channel, or ask to, become leads in a CRM app.

Revision ID: 2027_02_13_telegram_capture
Revises: 2027_02_12_merge_tg_drive
"""

from alembic import op

revision = "2027_02_13_telegram_capture"
down_revision = "2027_02_12_merge_tg_drive"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The CRM app new members are added to as leads; NULL: nobody is added (the default).
    op.execute("ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS capture_app_id UUID")


def downgrade() -> None:
    op.execute("ALTER TABLE telegram_groups DROP COLUMN IF EXISTS capture_app_id")
