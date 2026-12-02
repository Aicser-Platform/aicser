"""Keep each AI call's cost (USD, at the provider's list price for the logged tokens) on llm_audit_log, so
spend can be shown per workflow in money.

Revision ID: 2026_11_27_llm_call_cost
Revises: 2026_11_26_member_suspension
"""

from alembic import op

revision = "2026_11_27_llm_call_cost"
down_revision = "2026_11_26_member_suspension"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE llm_audit_log ADD COLUMN IF NOT EXISTS cost_usd NUMERIC(14, 6)")


def downgrade() -> None:
    op.execute("ALTER TABLE llm_audit_log DROP COLUMN IF EXISTS cost_usd")
