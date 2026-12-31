"""AI talks: the organization's assistants talking with each other in a chat thread, toward a goal a person set.

Revision ID: 2027_02_15_ai_talks
Revises: 2027_02_14_telegram_english
"""

from alembic import op

revision = "2027_02_15_ai_talks"
down_revision = "2027_02_14_telegram_english"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS ai_talks (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            channel_id UUID NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
            root_message_id UUID,
            started_by UUID NOT NULL,
            agent_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            goal TEXT NOT NULL,
            state VARCHAR(12) NOT NULL DEFAULT 'running',
            turns INTEGER NOT NULL DEFAULT 0,
            max_turns INTEGER NOT NULL DEFAULT 6,
            next_index INTEGER NOT NULL DEFAULT 0,
            current_run_id UUID,
            ended_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ai_talks_channel ON ai_talks (channel_id, created_at DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_ai_talks_org_state ON ai_talks (organization_id, state)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_ai_talks_root ON ai_talks (root_message_id) WHERE root_message_id IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS ai_talks")
