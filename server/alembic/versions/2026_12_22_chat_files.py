"""Files attached to team messages (channels, direct messages): kept in the platform's file store, opened only by the
conversation's members.

Revision ID: 2026_12_22_chat_files
Revises: 2026_12_21_notice_type
"""

from alembic import op

revision = "2026_12_22_chat_files"
down_revision = "2026_12_21_notice_type"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS chat_files (
            id UUID PRIMARY KEY,
            channel_id UUID NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            name VARCHAR(200) NOT NULL,
            content_type VARCHAR(100) NOT NULL,
            size BIGINT NOT NULL,
            uploaded_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_chat_files_channel ON chat_files (channel_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS chat_files")
