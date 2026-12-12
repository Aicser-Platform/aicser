"""Aicser's fee on payments businesses collect through it: off unless an operator turns it on (pricing/payment_fees.py).
Each paid request keeps the fee it carries, in its currency and in USD, with the terms that set it.

Revision ID: 2027_01_17_payment_fees
Revises: 2027_01_16_app_payments
"""

from alembic import op

revision = "2027_01_17_payment_fees"
down_revision = "2027_01_16_app_payments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE app_pay_requests ADD COLUMN IF NOT EXISTS platform_fee NUMERIC(18, 4) NULL")
    op.execute("ALTER TABLE app_pay_requests ADD COLUMN IF NOT EXISTS platform_fee_usd NUMERIC(18, 4) NULL")
    op.execute("ALTER TABLE app_pay_requests ADD COLUMN IF NOT EXISTS platform_fee_terms JSONB NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_app_pay_requests_fees ON app_pay_requests (organization_id, paid_at) "
               "WHERE platform_fee IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_app_pay_requests_fees")
    for col in ("platform_fee_terms", "platform_fee_usd", "platform_fee"):
        op.execute(f"ALTER TABLE app_pay_requests DROP COLUMN IF EXISTS {col}")
