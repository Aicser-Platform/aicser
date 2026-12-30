"""People who added the Telegram bot to their own account (ee/modules/telegram/safety/private.py): what it may delete.

Revision ID: 2027_02_01_telegram_private
Revises: 2027_01_31_telegram_language
"""

from alembic import op

revision = "2027_02_01_telegram_private"
down_revision = "2027_01_31_telegram_language"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The person's Telegram id, not an organization's row: it is their own account. auto_delete: off | danger | apps
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_private_scan (
            owner_id BIGINT PRIMARY KEY,
            connection_id VARCHAR(128) NOT NULL,
            auto_delete VARCHAR(8) NOT NULL DEFAULT 'off',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS telegram_private_scan")
