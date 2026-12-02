"""Comments on documents (anchored threads and replies)."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_21_office_comments"
down_revision = "2026_11_21_asset_folders_more"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "office_file_comments",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("file_id", uuid, sa.ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False),
        sa.Column("parent_id", uuid, sa.ForeignKey("office_file_comments.id", ondelete="CASCADE"), nullable=True),
        sa.Column("author_id", uuid, nullable=False),
        sa.Column("body", sa.String(4000), nullable=False),
        sa.Column("quote", sa.String(500), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_by", uuid, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True, server_default=sa.text("true")),
        sa.Column("is_deleted", sa.Boolean(), nullable=True, server_default=sa.text("false")),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_office_file_comments_file_id", "office_file_comments", ["file_id"])
    op.create_index("ix_office_file_comments_parent_id", "office_file_comments", ["parent_id"])


def downgrade() -> None:
    op.drop_index("ix_office_file_comments_parent_id", table_name="office_file_comments")
    op.drop_index("ix_office_file_comments_file_id", table_name="office_file_comments")
    op.drop_table("office_file_comments")
