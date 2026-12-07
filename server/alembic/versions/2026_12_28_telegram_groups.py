"""Telegram groups and channels connected to an organization: where the Aicser bot answers with a chosen
assistant, and where alerts, briefings and workflow messages can be sent.

Revision ID: 2026_12_28_telegram_groups
Revises: 2026_12_27_agent_workflows
"""

from alembic import op

revision = "2026_12_28_telegram_groups"
down_revision = "2026_12_27_agent_workflows"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_groups (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            project_id UUID,
            chat_id VARCHAR(32) NOT NULL,
            kind VARCHAR(16) NOT NULL DEFAULT 'group',
            title VARCHAR(255),
            assistant_id UUID,
            internal BOOLEAN NOT NULL DEFAULT false,
            answer VARCHAR(12) NOT NULL DEFAULT 'mentions',
            status VARCHAR(12) NOT NULL DEFAULT 'on',
            linked_by UUID NOT NULL,
            conversation_id VARCHAR(64),
            last_message_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    # One organization per group: a group can't answer for two companies.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_telegram_groups_chat ON telegram_groups (chat_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_telegram_groups_org ON telegram_groups (organization_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS telegram_groups")
