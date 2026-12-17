"""The company's weekly reviews.

Revision ID: 2027_01_11_company_reviews
Revises: 2027_01_10_notebook_files
"""

from alembic import op

revision = "2027_01_11_company_reviews"
down_revision = "2027_01_10_notebook_files"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_reviews (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            week DATE NOT NULL,
            decisions JSONB NOT NULL DEFAULT '[]'::jsonb,
            note TEXT,
            scorecard JSONB,
            closed_by UUID,
            closed_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_company_reviews_week UNIQUE (organization_id, week)
        )
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_reviews")
