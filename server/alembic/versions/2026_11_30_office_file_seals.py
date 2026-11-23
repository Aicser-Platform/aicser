"""A seal (signature, stamp, or thumbprint) on one exact version of a document.

Revision ID: 2026_11_30_office_file_seals
Revises: 2026_11_29_agent_eval_cases
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_30_office_file_seals"
down_revision = "2026_11_29_agent_eval_cases"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "office_files",
        sa.Column("frozen", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "office_file_seals",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("file_id", uuid, sa.ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("mark", sa.String(10), nullable=False),
        sa.Column("mark_image", sa.Text(), nullable=False),
        sa.Column("signer_id", sa.String(64), nullable=False),
        sa.Column("signer_name", sa.String(200), nullable=False),
        sa.Column("statement", sa.String(400), nullable=False),
        sa.Column("payload", sa.Text(), nullable=False),
        sa.Column("seal", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("mark IN ('sign', 'stamp', 'thumb')", name="ck_office_file_seals_mark"),
    )
    op.create_index("ix_office_file_seals_file", "office_file_seals", ["file_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_office_file_seals_file", table_name="office_file_seals")
    op.drop_table("office_file_seals")
    op.drop_column("office_files", "frozen")
