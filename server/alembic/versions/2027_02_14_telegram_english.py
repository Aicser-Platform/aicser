"""Telegram group messages are in English unless the organization chooses Khmer.

The column started with DEFAULT 'km', and the settings form saved that default with any other change, so nobody's 'km'
can be told apart from a choice: all become English, and an organization that wants Khmer picks it again.

Revision ID: 2027_02_14_telegram_english
Revises: 2027_02_13_telegram_capture
"""

from alembic import op

revision = "2027_02_14_telegram_english"
down_revision = "2027_02_13_telegram_capture"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE IF EXISTS telegram_safety ALTER COLUMN language SET DEFAULT 'en'")
    op.execute("UPDATE telegram_safety SET language = 'en' WHERE language = 'km'")


def downgrade() -> None:
    op.execute("ALTER TABLE IF EXISTS telegram_safety ALTER COLUMN language SET DEFAULT 'km'")
