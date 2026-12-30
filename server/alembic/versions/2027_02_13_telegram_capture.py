"""Telegram contact capture: people who join a linked group or channel, ask to, or write to a connected Business
account become leads in a CRM app.

Revision ID: 2027_02_13_telegram_capture
Revises: 2027_02_12_merge_tg_drive
"""

from alembic import op

revision = "2027_02_13_telegram_capture"
down_revision = "2027_02_12_merge_tg_drive"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def upgrade() -> None:
    # The CRM app new members are added to as leads; NULL: nobody is added (the default).
    op.execute("ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS capture_app_id UUID")
    # What people who join become: lead (customers) or contact (partners). A team group never captures (internal).
    op.execute("ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS capture_as VARCHAR(8) NOT NULL DEFAULT 'lead'")
    # Customers who write to a connected Telegram Business account become leads in this CRM app; NULL: off.
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_settings (
            organization_id UUID PRIMARY KEY,
            business_capture_app_id UUID,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("ALTER TABLE telegram_settings ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE telegram_settings FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON telegram_settings")
    op.execute(f"CREATE POLICY aicser_tenant ON telegram_settings FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS telegram_settings")
    op.execute("ALTER TABLE telegram_groups DROP COLUMN IF EXISTS capture_as")
    op.execute("ALTER TABLE telegram_groups DROP COLUMN IF EXISTS capture_app_id")
