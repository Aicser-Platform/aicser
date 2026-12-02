"""Company stage goals: a certified metric and the target it has to reach for a stage.

Revision ID: 2026_12_20_company_goals
Revises: 2026_12_19_fx_rates
"""

from alembic import op

revision = "2026_12_20_company_goals"
down_revision = "2026_12_19_fx_rates"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE company_setups ADD COLUMN IF NOT EXISTS goals JSONB NOT NULL DEFAULT '[]'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE company_setups DROP COLUMN IF EXISTS goals")
