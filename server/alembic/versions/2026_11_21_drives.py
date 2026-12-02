"""Drives: connected storage, exports and inbox folders, runs."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_21_drives"
down_revision = "2026_11_21_apps_platform"
branch_labels = None
depends_on = None


def _base():
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True, server_default=sa.text("true")),
        sa.Column("is_deleted", sa.Boolean(), nullable=True, server_default=sa.text("false")),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    jsonb = postgresql.JSONB()
    op.create_table(
        "drive_accounts",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("organization_id", uuid, nullable=True),
        sa.Column("owner_id", uuid, nullable=False),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("oauth_connection_id", uuid, nullable=True),
        sa.Column("credentials", sa.Text(), nullable=True),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("shared", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("last_error", sa.Text(), nullable=True),
        *_base(),
    )
    op.create_index("ix_drive_accounts_org", "drive_accounts", ["organization_id"])
    op.create_index("ix_drive_accounts_owner", "drive_accounts", ["owner_id"])
    op.create_table(
        "drive_links",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("organization_id", uuid, nullable=True),
        sa.Column("project_id", uuid, nullable=True),
        sa.Column("owner_id", uuid, nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("account_id", uuid, sa.ForeignKey("drive_accounts.id", ondelete="SET NULL"), nullable=True),
        sa.Column("folder", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("source", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("schedule", sa.String(10), nullable=False, server_default="manual"),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cursor", sa.Text(), nullable=True),
        sa.Column("state", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("output", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_status", sa.String(20), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        *_base(),
    )
    op.create_index("ix_drive_links_owner", "drive_links", ["owner_id"])
    op.create_index("ix_drive_links_due", "drive_links", ["next_run_at"])
    op.create_table(
        "drive_runs",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("link_id", uuid, sa.ForeignKey("drive_links.id", ondelete="CASCADE"), nullable=False),
        sa.Column("trigger", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column("files", jsonb, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("bytes", sa.BigInteger(), nullable=False, server_default=sa.text("0")),
        sa.Column("rows", sa.Integer(), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        *_base(),
    )
    op.create_index("ix_drive_runs_link", "drive_runs", ["link_id", "created_at"])


def downgrade() -> None:
    op.drop_table("drive_runs")
    op.drop_table("drive_links")
    op.drop_table("drive_accounts")
