"""Partner companies' agents, trusted more firmly: the key their signed agent card was verified with (pinned on first
check), sign-in by OAuth client credentials when they ask for it, push notifications both ways (where they want
updates on a task they sent us, and a per-message token for their updates to us), and commitments that name the
record they're about and when the partner acknowledged them.

Revision ID: 2027_02_08_partner_trust
Revises: 2027_02_07_assistant_rules
"""

from alembic import op

revision = "2027_02_08_partner_trust"
down_revision = "2027_02_07_assistant_rules"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE agent_partners ADD COLUMN IF NOT EXISTS card_key JSONB")
    op.execute("ALTER TABLE agent_partners ADD COLUMN IF NOT EXISTS card_verdict VARCHAR(20)")
    op.execute("ALTER TABLE agent_partners ADD COLUMN IF NOT EXISTS oauth JSONB")
    op.execute("ALTER TABLE agent_exchange_messages ADD COLUMN IF NOT EXISTS push JSONB")
    op.execute("ALTER TABLE agent_exchange_messages ADD COLUMN IF NOT EXISTS push_token_hash VARCHAR(64)")
    op.execute("ALTER TABLE agent_commitments ADD COLUMN IF NOT EXISTS record JSONB")
    op.execute("ALTER TABLE agent_commitments ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ")


def downgrade() -> None:
    for table, column in (("agent_commitments", "acknowledged_at"), ("agent_commitments", "record"),
                          ("agent_exchange_messages", "push_token_hash"), ("agent_exchange_messages", "push"),
                          ("agent_partners", "oauth"), ("agent_partners", "card_verdict"), ("agent_partners", "card_key")):
        op.execute(f"ALTER TABLE {table} DROP COLUMN IF EXISTS {column}")
