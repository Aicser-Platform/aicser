"""Domains: an organization proves it owns a domain once (a TXT record), then uses it for its pages (a free subdomain
or its own host pointed at us) and for its mail (sending records from the mail service, optionally receiving).

* ``org_domains``: one domain an organization added; ``verified_at`` once the TXT record is seen. ``mail`` holds the
  mail service's domain id, its records and their state; ``checks`` the last DNS look.
* ``site_hosts``: a host name (``shop.example.com`` or ``name.<sites domain>``) that serves one of the organization's
  public pages (a shop, a page, a form, a booking page). A custom host is live once its CNAME points at us.

Revision ID: 2027_02_18_domains
Revises: 2027_02_17_team_seat_mix
"""

from alembic import op

revision = "2027_02_18_domains"
down_revision = "2027_02_17_team_seat_mix"
branch_labels = None
depends_on = None

_RLS = ("current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS org_domains (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            domain VARCHAR(253) NOT NULL,
            verify_token VARCHAR(64) NOT NULL,
            verified_at TIMESTAMPTZ NULL,
            mail JSONB NOT NULL DEFAULT '{}'::jsonb,
            checks JSONB NOT NULL DEFAULT '{}'::jsonb,
            checked_at TIMESTAMPTZ NULL,
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_org_domains_org ON org_domains (organization_id, domain) WHERE deleted_at IS NULL")
    # Proven once, a domain belongs to one organization.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_org_domains_owned ON org_domains (domain) "
               "WHERE deleted_at IS NULL AND verified_at IS NOT NULL")
    op.execute("""
        CREATE TABLE IF NOT EXISTS site_hosts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            host VARCHAR(253) NOT NULL,
            domain_id UUID NULL REFERENCES org_domains(id) ON DELETE CASCADE,
            target_kind VARCHAR(16) NOT NULL,
            target_ref VARCHAR(160) NOT NULL,
            live_at TIMESTAMPTZ NULL,
            checks JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_site_hosts_host ON site_hosts (host) WHERE deleted_at IS NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_site_hosts_org ON site_hosts (organization_id) WHERE deleted_at IS NULL")
    for table in ("org_domains", "site_hosts"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS {table}_tenant ON {table}")
        op.execute(f"CREATE POLICY {table}_tenant ON {table} USING ({_RLS}) WITH CHECK ({_RLS})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS site_hosts")
    op.execute("DROP TABLE IF EXISTS org_domains")
