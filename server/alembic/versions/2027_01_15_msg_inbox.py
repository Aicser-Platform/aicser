"""Incoming WhatsApp, Messenger, Instagram and Telegram webhooks are kept before they are handled, so a restart in
between loses nothing (messaging/inbox.py).

Revision ID: 2027_01_15_msg_inbox
Revises: 2027_01_14_messaging
"""

from alembic import op

revision = "2027_01_15_msg_inbox"
down_revision = "2027_01_14_messaging"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_inbox (
            id BIGSERIAL PRIMARY KEY,
            source VARCHAR(20) NOT NULL,
            account_id UUID NULL,
            payload JSONB NOT NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            error TEXT NULL,
            received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            claimed_at TIMESTAMPTZ NULL,
            done_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_inbox_pending ON msg_inbox (id) WHERE status IN ('pending', 'processing')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_inbox_done ON msg_inbox (done_at) WHERE status IN ('done', 'failed')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS msg_inbox")
