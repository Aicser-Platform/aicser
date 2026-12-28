"""An employee-built assistant's depth: the exact tools it may use in Actions (none listed: every tool its abilities
allow), one line on when to ask it (for the people and tasks that pick an assistant), and the person it hands over to
when it can't answer. Part of the assistant's draft, so publishing and approval cover them like every other setting.

Revision ID: 2027_02_06_assistant_tools
Revises: 2027_02_05_colleague_requests
"""

from alembic import op

revision = "2027_02_06_assistant_tools"
down_revision = "2027_02_05_colleague_requests"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE embed_assistants ADD COLUMN IF NOT EXISTS tools JSONB NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE embed_assistants ADD COLUMN IF NOT EXISTS about TEXT")
    op.execute("ALTER TABLE embed_assistants ADD COLUMN IF NOT EXISTS handover_user_id UUID")


def downgrade() -> None:
    for column in ("handover_user_id", "about", "tools"):
        op.execute(f"ALTER TABLE embed_assistants DROP COLUMN IF EXISTS {column}")
