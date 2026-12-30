"""Draft replies for a person's own Telegram chats (ee/modules/telegram/drafts.py).

Revision ID: 2027_02_02_telegram_drafts
Revises: 2027_02_01_telegram_private
"""

from alembic import op

revision = "2027_02_02_telegram_drafts"
down_revision = "2027_02_01_telegram_private"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Everything a person or their contact wrote is encrypted: notes, names, messages, drafts.
    op.execute(
        "ALTER TABLE telegram_private_scan ADD COLUMN IF NOT EXISTS notes TEXT NULL"
    )
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_draft_chats (
            owner_id BIGINT NOT NULL,
            chat_id BIGINT NOT NULL,
            name TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (owner_id, chat_id)
        )""")
    # Kept seven days, only for the chats above.
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_draft_messages (
            owner_id BIGINT NOT NULL,
            chat_id BIGINT NOT NULL,
            message_id BIGINT NOT NULL,
            mine BOOLEAN NOT NULL,
            body TEXT NOT NULL,
            sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (owner_id, chat_id, message_id)
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_draft_messages_sent ON telegram_draft_messages (sent_at)"
    )
    # status: ready | sending | sent | old
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_drafts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            owner_id BIGINT NOT NULL,
            chat_id BIGINT NOT NULL,
            message_id BIGINT NOT NULL,
            body TEXT NOT NULL,
            status VARCHAR(8) NOT NULL DEFAULT 'ready',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_drafts_chat ON telegram_drafts (owner_id, chat_id)"
    )


def downgrade() -> None:
    for table in ("telegram_drafts", "telegram_draft_messages", "telegram_draft_chats"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
    op.execute("ALTER TABLE telegram_private_scan DROP COLUMN IF EXISTS notes")
