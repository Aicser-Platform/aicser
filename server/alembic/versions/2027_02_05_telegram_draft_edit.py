"""Change a draft reply before sending it (ee/modules/telegram/drafts.py): the bot's question about a draft, and what the
person asked for.

Revision ID: 2027_02_05_telegram_draft_edit
Revises: 2027_02_04_telegram_recaps
"""

from alembic import op

revision = "2027_02_05_telegram_draft_edit"
down_revision = "2027_02_04_telegram_recaps"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # asked_id: the bot's message the person answers. asked: edit | how. how: encrypted, like the draft itself.
    op.execute("""
        ALTER TABLE telegram_drafts
            ADD COLUMN IF NOT EXISTS asked_id BIGINT NULL,
            ADD COLUMN IF NOT EXISTS asked VARCHAR(4) NULL,
            ADD COLUMN IF NOT EXISTS how TEXT NULL
        """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE telegram_drafts DROP COLUMN IF EXISTS asked_id, DROP COLUMN IF EXISTS asked,
            DROP COLUMN IF EXISTS how
        """)
