"""Partner programme: what Aicser has paid each partner. Commissions are computed from payment history; only the
payouts staff record are kept here, behind the tenant row-level rule (a partner sees its own).

Revision ID: 2027_01_31_partner_payouts
Revises: 2027_01_30_private_reviews
"""

from alembic import op

revision = "2027_01_31_partner_payouts"
down_revision = "2027_01_30_private_reviews"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS partner_payouts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
            currency VARCHAR(3) NOT NULL DEFAULT 'USD',
            period_start DATE,
            period_end DATE,
            paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            reference TEXT,
            recorded_by UUID,
            recorded_by_name TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_partner_payouts_org ON partner_payouts (organization_id, paid_at DESC)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_payouts_reference ON partner_payouts (organization_id, reference) "
               "WHERE reference IS NOT NULL")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ix_org_partner_code ON organizations ((settings->'partner'->>'code')) "
               "WHERE settings ? 'partner'")
    op.execute("CREATE INDEX IF NOT EXISTS ix_org_referred_by ON organizations ((settings->'referred_by'->>'partner_org_id')) "
               "WHERE settings ? 'referred_by'")
    op.execute("ALTER TABLE partner_payouts ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE partner_payouts FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON partner_payouts")
    op.execute(f"CREATE POLICY aicser_tenant ON partner_payouts FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_org_referred_by")
    op.execute("DROP INDEX IF EXISTS ix_org_partner_code")
    op.execute("DROP TABLE IF EXISTS partner_payouts")
