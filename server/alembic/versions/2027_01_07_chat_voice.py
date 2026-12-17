"""Voice messages in Ask and Agent chats: the recording behind a question.

Revision ID: 2027_01_07_chat_voice
Revises: 2027_01_06_schedule_rules_rest
"""

from alembic import op

revision = "2027_01_07_chat_voice"
down_revision = "2027_01_06_schedule_rules_rest"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # No foreign key: the conversation table belongs to the enterprise edition and may not exist.
    op.execute("""
        CREATE TABLE IF NOT EXISTS chat_voice (
            id UUID PRIMARY KEY,
            conversation_id UUID NOT NULL,
            user_id UUID NOT NULL,
            path TEXT NOT NULL,
            content_type VARCHAR(100) NOT NULL,
            size BIGINT NOT NULL,
            seconds REAL NOT NULL,
            wave JSONB NOT NULL DEFAULT '[]'::jsonb,
            used BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_chat_voice_conversation ON chat_voice (conversation_id, created_at)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS chat_voice")
