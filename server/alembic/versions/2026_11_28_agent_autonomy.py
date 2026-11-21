"""How far Aicser may act on its own per area of work (src/core/autonomy.py), on the organization's agent rules.

Revision ID: 2026_11_28_agent_autonomy
Revises: 2026_11_28_shop_channels
"""

from alembic import op

revision = "2026_11_28_agent_autonomy"
down_revision = "2026_11_28_shop_channels"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE agent_org_policies ADD COLUMN IF NOT EXISTS autonomy JSONB NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE agent_org_policies DROP COLUMN IF EXISTS autonomy")
