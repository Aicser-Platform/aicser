"""Inbox notices: a plain notice to a person (title, message, link), e.g. a budget nearly used up.

Revision ID: 2026_12_21_notice_type
Revises: 2026_12_20_company_goals
"""

from alembic import op

revision = "2026_12_21_notice_type"
down_revision = "2026_12_20_company_goals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE notification_type_enum ADD VALUE IF NOT EXISTS 'notice'")


def downgrade() -> None:
    pass  # an enum value can't be dropped safely; unused, it does no harm
