"""Getting paid for app records: the organization's payment accounts (Stripe, its own QR or bank details) and each
payment request (a link a customer opens to pay an invoice, an order or a booking), matched back when money arrives.

Revision ID: 2027_01_16_app_payments
Revises: 2027_01_15_msg_inbox
"""

from alembic import op

revision = "2027_01_16_app_payments"
down_revision = "2027_01_15_msg_inbox"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS app_pay_accounts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            provider VARCHAR(20) NOT NULL,
            name VARCHAR(120) NOT NULL,
            credentials TEXT NULL,
            settings JSONB NOT NULL DEFAULT '{}'::jsonb,
            is_default BOOLEAN NOT NULL DEFAULT false,
            status VARCHAR(12) NOT NULL DEFAULT 'active',
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_app_pay_accounts_org ON app_pay_accounts (organization_id)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS app_pay_requests (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            account_id UUID NOT NULL REFERENCES app_pay_accounts(id) ON DELETE RESTRICT,
            app_id UUID NOT NULL,
            entity VARCHAR(64) NOT NULL,
            record_id UUID NOT NULL,
            amount NUMERIC(18, 4) NOT NULL,
            currency VARCHAR(3) NOT NULL,
            title VARCHAR(200) NULL,
            token VARCHAR(48) NOT NULL UNIQUE,
            status VARCHAR(12) NOT NULL DEFAULT 'open',
            provider_ref VARCHAR(200) NULL,
            provider_url TEXT NULL,
            paid_amount NUMERIC(18, 4) NULL,
            fee NUMERIC(18, 4) NULL,
            payer JSONB NULL,
            claim JSONB NULL,
            expires_at TIMESTAMPTZ NULL,
            paid_at TIMESTAMPTZ NULL,
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT ck_app_pay_requests_status CHECK (status IN ('open', 'claimed', 'paid', 'expired', 'failed', 'cancelled', 'refunded'))
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_app_pay_requests_record ON app_pay_requests (app_id, entity, record_id)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_app_pay_requests_ref ON app_pay_requests (account_id, provider_ref) "
               "WHERE provider_ref IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS app_pay_requests")
    op.execute("DROP TABLE IF EXISTS app_pay_accounts")
