"""What agents sent outside, once a day per recipient and subject, across every task and agent.

Revision ID: 2026_12_11_agent_said_once
Revises: 2026_12_10_agent_trust
"""

from alembic import op

revision = "2026_12_11_agent_said_once"
down_revision = "2026_12_10_agent_trust"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_said_once (
            organization_id uuid NOT NULL, key varchar(64) NOT NULL, run_id uuid NOT NULL, tool varchar(120) NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (organization_id, key))
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS agent_said_once")
