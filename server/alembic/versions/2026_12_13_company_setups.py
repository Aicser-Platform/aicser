"""The template a company was set up from, its stage, and what the setup made.

Revision ID: 2026_12_13_company_setups
Revises: 2026_12_12_company_structure
"""

from alembic import op

revision = "2026_12_13_company_setups"
down_revision = "2026_12_12_company_structure"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_setups (
            organization_id uuid PRIMARY KEY,
            template_id varchar(40) NOT NULL,
            stage varchar(16) NOT NULL,
            items jsonb NOT NULL DEFAULT '{}'::jsonb,
            history jsonb NOT NULL DEFAULT '[]'::jsonb,
            updated_at timestamptz NOT NULL DEFAULT now())
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_setups")
