"""Members can be suspended (kept, with their roles and work, but signed out and without access).

Revision ID: 2026_11_26_member_suspension
Revises: 2026_11_25_app_goals
"""

from alembic import op

revision = "2026_11_26_member_suspension"
down_revision = "2026_11_25_app_goals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE user_roles ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ")
    op.execute("ALTER TABLE user_roles ADD COLUMN IF NOT EXISTS suspended_by UUID")


def downgrade() -> None:
    op.execute("ALTER TABLE user_roles DROP COLUMN IF EXISTS suspended_by")
    op.execute("ALTER TABLE user_roles DROP COLUMN IF EXISTS suspended_at")
