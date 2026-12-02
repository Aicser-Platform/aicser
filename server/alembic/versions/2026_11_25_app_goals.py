"""Apps: goals — numbers a workflow should move, measured from its own records.

Revision ID: 2026_11_25_app_goals
Revises: 2026_11_24_one_org_owner
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_25_app_goals"
down_revision = "2026_11_24_one_org_owner"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    jsonb = postgresql.JSONB()
    op.create_table(
        "app_goals",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True, server_default=sa.text("true")),
        sa.Column("is_deleted", sa.Boolean(), nullable=True, server_default=sa.text("false")),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("app_id", uuid, sa.ForeignKey("app_definitions.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("organization_id", uuid, nullable=True, index=True),
        sa.Column("entity", sa.String(48), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("measure", jsonb, nullable=False),
        sa.Column("better", sa.String(8), nullable=False, server_default="up"),
        sa.Column("unit_value", sa.Numeric(14, 2), nullable=True),
        sa.Column("baseline", jsonb, nullable=True),
        sa.Column("review_on", sa.Date(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", uuid, nullable=True),
    )


def downgrade() -> None:
    op.drop_table("app_goals")
