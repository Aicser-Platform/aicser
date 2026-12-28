"""An invitation can say which page to open once accepted: the app or dashboard the inviter shared.

Revision ID: 2027_02_10_invitation_next
Revises: 2027_02_09_colleague_cover
"""

from alembic import op

revision = "2027_02_10_invitation_next"
down_revision = "2027_02_09_colleague_cover"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE organization_invitations ADD COLUMN IF NOT EXISTS next_path VARCHAR(512)")


def downgrade() -> None:
    op.execute("ALTER TABLE organization_invitations DROP COLUMN IF EXISTS next_path")
