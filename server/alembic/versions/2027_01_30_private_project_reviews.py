"""Private projects stay private: when an organization allows it, an owner or security admin may open one to read for a
few hours, with a reason. Each review is kept here (who, which project, why, until when, who ended it). Both this
table and the folder bin (2027_01_29) sit behind the tenant row-level rule.

Revision ID: 2027_01_30_private_reviews
Revises: 2027_01_29_folder_bin
"""

from alembic import op

revision = "2027_01_30_private_reviews"
down_revision = "2027_01_29_folder_bin"
branch_labels = None
depends_on = None

REVIEWS = ("current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))")
FOLDER_BIN = (REVIEWS + " OR (organization_id IS NULL AND user_id IN (SELECT unnest(aicser_rls_user_ids())))")


def _protect(table: str, rule: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(f"DROP POLICY IF EXISTS aicser_tenant ON {table}")
    op.execute(f"CREATE POLICY aicser_tenant ON {table} FOR ALL USING ({rule}) WITH CHECK ({rule})")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS private_project_reviews (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            user_id UUID NOT NULL,
            reason TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            expires_at TIMESTAMPTZ NOT NULL,
            ended_at TIMESTAMPTZ,
            ended_by UUID
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_private_project_reviews_open "
               "ON private_project_reviews (user_id, project_id) WHERE ended_at IS NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_private_project_reviews_org "
               "ON private_project_reviews (organization_id, created_at)")
    _protect("private_project_reviews", REVIEWS)
    _protect("asset_folder_deletions", FOLDER_BIN)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON asset_folder_deletions")
    op.execute("ALTER TABLE asset_folder_deletions NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE asset_folder_deletions DISABLE ROW LEVEL SECURITY")
    op.execute("DROP TABLE IF EXISTS private_project_reviews")
