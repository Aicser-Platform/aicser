"""Docs and Slides: saved points kept before changes made outside the open editor (agent, MCP, CLI)."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_19_office_file_versions"
down_revision = "2026_11_13_office_file_shares"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "office_file_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("file_id", postgresql.UUID(as_uuid=True),
                  sa.ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", postgresql.JSONB(), nullable=False),
        sa.Column("meta", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("changed_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("source", sa.String(20), nullable=False, server_default="agent"),
        sa.Column("summary", sa.String(500), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_office_file_versions_file", "office_file_versions", ["file_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_office_file_versions_file", table_name="office_file_versions")
    op.drop_table("office_file_versions")
