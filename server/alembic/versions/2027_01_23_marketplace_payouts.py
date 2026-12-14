"""Marketplace split-settlement payout ledger: tracks gross order amount, platform commission, and
vendor net payout with escrow hold status.

Revision ID: 2027_01_23_marketplace_payouts
Revises: 2027_01_22_kb_search_scale
"""

from alembic import op

revision = "2027_01_23_marketplace_payouts"
down_revision = "2027_01_22_kb_search_scale"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS marketplace_payouts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            app_id UUID NOT NULL,
            order_id TEXT NOT NULL UNIQUE,
            order_number TEXT NOT NULL,
            currency TEXT NOT NULL DEFAULT 'USD',
            gross_amount NUMERIC(14, 2) NOT NULL,
            commission_pct NUMERIC(5, 2) NOT NULL,
            platform_fee NUMERIC(14, 2) NOT NULL,
            vendor_net NUMERIC(14, 2) NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            settled_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_marketplace_payouts_org_status ON marketplace_payouts (organization_id, status, created_at)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS marketplace_payouts")
