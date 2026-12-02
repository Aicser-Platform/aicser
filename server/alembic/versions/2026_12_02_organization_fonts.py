"""The organization's own font files (Settings › Branding), offered in every font picker.

Revision ID: 2026_12_02_organization_fonts
Revises: 2026_12_01_signing_requests
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_12_02_organization_fonts"
down_revision = "2026_12_01_signing_requests"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "organization_fonts",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("organization_id", uuid, nullable=False),
        sa.Column("family", sa.String(64), nullable=False),
        sa.Column("weight", sa.Integer(), nullable=False, server_default="400"),
        sa.Column("style", sa.String(10), nullable=False, server_default="normal"),
        sa.Column("format", sa.String(8), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_by", uuid, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.current_timestamp(), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=True),
        sa.Column("is_deleted", sa.Boolean(), server_default=sa.text("false"), nullable=True),
    )
    op.create_index("ix_organization_fonts_organization_id", "organization_fonts", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_organization_fonts_organization_id", table_name="organization_fonts")
    op.drop_table("organization_fonts")
