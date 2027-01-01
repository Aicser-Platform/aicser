"""Members' own calendars (Google or Microsoft): their busy times keep bookings off them, bookings given to them can be
added to their calendar, and a personal booking link books with them. One row per member and organization; the events
Aicser put in a calendar, so a moved or cancelled booking moves or leaves with it.

Revision ID: 2027_02_21_calendars
Revises: 2027_02_20_mail_campaigns
"""

from alembic import op

revision = "2027_02_21_calendars"
down_revision = "2027_02_20_mail_campaigns"
branch_labels = None
depends_on = None

_RLS = ("current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS cal_links (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            user_id UUID NOT NULL,
            person_email VARCHAR(254) NULL,
            kind VARCHAR(20) NULL,
            address VARCHAR(254) NULL,
            oauth_connection_id VARCHAR(64) NULL,
            pending_kind VARCHAR(20) NULL,
            pending_connection_id VARCHAR(64) NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'off',
            settings JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (organization_id, user_id)
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_cal_links_person ON cal_links (organization_id, lower(person_email))")
    op.execute("CREATE INDEX IF NOT EXISTS ix_cal_links_address ON cal_links (organization_id, lower(address))")
    op.execute("CREATE INDEX IF NOT EXISTS ix_cal_links_pending ON cal_links (pending_connection_id) WHERE pending_connection_id IS NOT NULL")
    op.execute("""
        CREATE TABLE IF NOT EXISTS cal_events (
            id BIGSERIAL PRIMARY KEY,
            organization_id UUID NOT NULL,
            link_id UUID NOT NULL REFERENCES cal_links(id) ON DELETE CASCADE,
            app_id UUID NOT NULL,
            entity VARCHAR(64) NOT NULL,
            record_id VARCHAR(64) NOT NULL,
            event_id VARCHAR(255) NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (app_id, entity, record_id)
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_cal_events_link ON cal_events (link_id)")
    for table in ("cal_links", "cal_events"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS {table}_tenant ON {table}")
        op.execute(f"CREATE POLICY {table}_tenant ON {table} USING ({_RLS}) WITH CHECK ({_RLS})")


def downgrade() -> None:
    for table in ("cal_events", "cal_links"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
