"""Deleted folders can be restored: what a folder was (name, place, the assets filed in it, the subfolders lifted out
of it) is kept when it is deleted, for 30 days.

Revision ID: 2027_01_29_folder_bin
Revises: 2027_01_28_share_referrals
"""

from alembic import op

revision = "2027_01_29_folder_bin"
down_revision = "2027_01_28_share_referrals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS asset_folder_deletions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            folder_id UUID NOT NULL,
            name TEXT NOT NULL,
            organization_id UUID,
            project_id UUID,
            user_id UUID,
            deleted_by UUID,
            snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
            deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_asset_folder_deletions_scope "
               "ON asset_folder_deletions (organization_id, project_id, deleted_at)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS asset_folder_deletions")
