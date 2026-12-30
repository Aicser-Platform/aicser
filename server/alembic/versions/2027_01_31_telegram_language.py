"""The language of the Telegram safety scan's messages (ee/modules/telegram/safety/words.py), per organization.

Revision ID: 2027_01_31_telegram_language
Revises: 2027_01_30_telegram_safety
"""

from alembic import op

revision = "2027_01_31_telegram_language"
down_revision = "2027_01_30_telegram_safety"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE telegram_safety ADD COLUMN IF NOT EXISTS language VARCHAR(2) NOT NULL DEFAULT 'km'"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE telegram_safety DROP COLUMN IF EXISTS language")
