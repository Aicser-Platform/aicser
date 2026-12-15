"""Durable commerce outbox for cross-app sync retries and dead-letter replay (Shop -> Operations, Accounting, CRM).

Revision ID: 2027_01_24_commerce_outbox
Revises: 2027_01_23_marketplace_payouts
"""

from alembic import op

revision = "2027_01_24_commerce_outbox"
down_revision = "2027_01_23_marketplace_payouts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS commerce_outbox (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            shop_app_id UUID NOT NULL,
            target_suite TEXT NOT NULL,
            event_kind TEXT NOT NULL,
            order_id TEXT NOT NULL,
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            last_error TEXT NULL,
            attempts INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'failed',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            resolved_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_commerce_outbox_org_status ON commerce_outbox (organization_id, status, created_at)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS commerce_outbox")
