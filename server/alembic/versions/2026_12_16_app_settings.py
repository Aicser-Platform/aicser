"""Apps get settings that aren't part of their shape (the books' closed-through date).

Revision ID: 2026_12_16_app_settings
Revises: 2026_12_15_company_four_stages
"""

from alembic import op

revision = "2026_12_16_app_settings"
down_revision = "2026_12_15_company_four_stages"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE app_definitions ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.drop_column("app_definitions", "settings")
