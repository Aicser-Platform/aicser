"""Each data source's own refresh: when it runs, the moving date window its widgets read, and how the last run went.
Rows are visible through their data source (whose own policy applies).

Revision ID: 2027_02_03_data_source_refresh
Revises: 2027_02_02_dashboard_views
"""

from alembic import op

revision = "2027_02_03_data_source_refresh"
down_revision = "2027_02_02_dashboard_views"
branch_labels = None
depends_on = None

RULE = ("current_setting('app.rls', true) = 'system' "
        "OR data_source_id::text IN (SELECT id::text FROM data_sources)")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS data_source_refresh (
            data_source_id VARCHAR PRIMARY KEY REFERENCES data_sources(id) ON DELETE CASCADE,
            organization_id UUID NULL,
            rule JSONB NULL,
            window_days INTEGER NULL,
            notify BOOLEAN NOT NULL DEFAULT true,
            enabled BOOLEAN NOT NULL DEFAULT true,
            next_run_at TIMESTAMPTZ NULL,
            last_run_at TIMESTAMPTZ NULL,
            last_success_at TIMESTAMPTZ NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'idle',
            failures INTEGER NOT NULL DEFAULT 0,
            last_result JSONB NULL,
            updated_by UUID NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_data_source_refresh_due ON data_source_refresh (next_run_at) "
               "WHERE enabled AND rule IS NOT NULL")
    op.execute("ALTER TABLE data_source_refresh ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE data_source_refresh FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON data_source_refresh")
    op.execute(f"CREATE POLICY aicser_tenant ON data_source_refresh FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS data_source_refresh")
