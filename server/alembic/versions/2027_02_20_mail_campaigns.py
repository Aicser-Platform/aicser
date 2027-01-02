"""Email campaigns to CRM groups (written, approved by an admin, sent within each mailbox's daily limit), who each one
reaches, and the addresses no mail goes to again (bounced, marked as spam, unsubscribed, or added by hand).

Revision ID: 2027_02_20_mail_campaigns
Revises: 2027_02_19_email_channel
"""

from alembic import op

revision = "2027_02_20_mail_campaigns"
down_revision = "2027_02_19_email_channel"
branch_labels = None
depends_on = None

_RLS = ("current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_campaigns (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            account_id UUID NOT NULL REFERENCES msg_accounts(id) ON DELETE CASCADE,
            name VARCHAR(160) NOT NULL,
            subject VARCHAR(300) NOT NULL,
            body TEXT NOT NULL,
            audience JSONB NOT NULL DEFAULT '{}'::jsonb,
            status VARCHAR(20) NOT NULL DEFAULT 'draft',
            counts JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by UUID NULL,
            submitted_at TIMESTAMPTZ NULL,
            approved_by UUID NULL,
            approved_at TIMESTAMPTZ NULL,
            attested BOOLEAN NOT NULL DEFAULT false,
            note VARCHAR(500) NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            finished_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_campaigns_org ON msg_campaigns (organization_id, created_at DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_campaigns_sending ON msg_campaigns (status) WHERE status = 'sending'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_campaign_people (
            id BIGSERIAL PRIMARY KEY,
            organization_id UUID NOT NULL,
            campaign_id UUID NOT NULL REFERENCES msg_campaigns(id) ON DELETE CASCADE,
            address VARCHAR(254) NOT NULL,
            name VARCHAR(160) NULL,
            record_key VARCHAR(120) NULL,
            record_id VARCHAR(64) NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'waiting',
            message_id BIGINT NULL,
            reason VARCHAR(300) NULL,
            UNIQUE (campaign_id, address)
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_campaign_people_next ON msg_campaign_people (campaign_id, id) WHERE status = 'waiting'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_suppressions (
            id BIGSERIAL PRIMARY KEY,
            organization_id UUID NOT NULL,
            address VARCHAR(254) NOT NULL,
            reason VARCHAR(20) NOT NULL,
            added_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (organization_id, address)
        )""")
    for table in ("msg_campaigns", "msg_campaign_people", "msg_suppressions"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS {table}_tenant ON {table}")
        op.execute(f"CREATE POLICY {table}_tenant ON {table} USING ({_RLS}) WITH CHECK ({_RLS})")


def downgrade() -> None:
    for table in ("msg_campaign_people", "msg_campaigns", "msg_suppressions"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
