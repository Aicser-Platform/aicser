"""Screen recordings.

Revision ID: 2026_12_07_recordings
Revises: 2026_12_06_audit_seals
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_12_07_recordings"
down_revision = "2026_12_06_audit_seals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uid, jsonb = postgresql.UUID(as_uuid=True), postgresql.JSONB()
    now = sa.text("CURRENT_TIMESTAMP")
    empty_list, empty = sa.text("'[]'::jsonb"), sa.text("'{}'::jsonb")
    op.create_table(
        "recordings",
        sa.Column("id", uid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=now),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=now),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true()),
        sa.Column("is_deleted", sa.Boolean(), server_default=sa.false()),
        sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column("user_id", uid, nullable=False),
        sa.Column("organization_id", uid),
        sa.Column("project_id", uid),
        sa.Column("folder_id", uid, sa.ForeignKey("asset_folders.id", ondelete="SET NULL")),
        sa.Column("visibility", sa.String(16), nullable=False, server_default="private"),
        sa.Column("source", sa.String(16), nullable=False, server_default="person"),
        sa.Column("status", sa.String(16), nullable=False, server_default="recording"),
        sa.Column("mime", sa.String(80), nullable=False, server_default="video/webm"),
        sa.Column("size", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("parts", jsonb, nullable=False, server_default=empty_list),
        sa.Column("steps", jsonb, nullable=False, server_default=empty_list),
        sa.Column("images", jsonb, nullable=False, server_default=empty),
        sa.Column("poster", sa.String(40)),
        sa.Column("cuts", jsonb, nullable=False, server_default=empty_list),
        sa.Column("audio", jsonb, nullable=False, server_default=empty_list),
        sa.Column("transcript", jsonb, nullable=False, server_default=empty),
        sa.Column("ai", jsonb, nullable=False, server_default=empty),
        sa.Column("documents", jsonb, nullable=False, server_default=empty_list),
    )
    op.create_index("ix_recordings_scope", "recordings", ["organization_id", "project_id", "status"])
    for column in ("id", "user_id", "organization_id", "project_id", "folder_id"):
        op.create_index(f"ix_recordings_{column}", "recordings", [column])


def downgrade() -> None:
    op.drop_table("recordings")
