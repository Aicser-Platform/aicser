"""Saved views of a dashboard: a person's parameters, filters and page under a name, theirs or shared with everyone who
can open the dashboard. Rows are visible through their dashboard (whose own policy applies), like its pages.

Revision ID: 2027_02_02_dashboard_views
Revises: 2027_02_01_org_ai_evals
"""

from alembic import op

revision = "2027_02_02_dashboard_views"
down_revision = "2027_02_01_org_ai_evals"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR dashboard_id IN (SELECT id FROM dashboards)"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS dashboard_views (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            dashboard_id UUID NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name VARCHAR(120) NOT NULL,
            state JSONB NOT NULL DEFAULT '{}'::jsonb,
            shared BOOLEAN NOT NULL DEFAULT false,
            is_default BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_dashboard_views_dashboard ON dashboard_views (dashboard_id, user_id)")
    op.execute("ALTER TABLE dashboard_views ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE dashboard_views FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON dashboard_views")
    op.execute(f"CREATE POLICY aicser_tenant ON dashboard_views FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS dashboard_views")
