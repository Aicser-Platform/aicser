"""Customers a shop has blocked from its chat.

Revision ID: 2027_01_13_shop_blocks
Revises: 2027_01_12_shop_desk
"""

from alembic import op

revision = "2027_01_13_shop_blocks"
down_revision = "2027_01_12_shop_desk"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE shop_customer_chats ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ NULL")


def downgrade() -> None:
    op.execute("ALTER TABLE shop_customer_chats DROP COLUMN IF EXISTS blocked_at")
