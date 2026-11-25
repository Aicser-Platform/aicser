"""What the organization's agent has earned: trust by its record.

Revision ID: 2026_12_10_agent_trust
Revises: 2026_12_09_signature_fields
"""

from alembic import op

revision = "2026_12_10_agent_trust"
down_revision = "2026_12_09_signature_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE IF EXISTS agent_org_policies ADD COLUMN IF NOT EXISTS trust jsonb NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE IF EXISTS agent_org_policies DROP COLUMN IF EXISTS trust")
