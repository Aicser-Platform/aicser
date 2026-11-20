"""Apps: storage target, access, automations, publish state and saved views."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_21_apps_platform"
down_revision = "2026_11_20_apps"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("app_definitions", sa.Column("published", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.add_column("app_definitions", sa.Column("storage", postgresql.JSONB(), nullable=False,
                                               server_default=sa.text('\'{"kind": "platform"}\'::jsonb')))
    op.add_column("app_definitions", sa.Column("access", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")))
    op.add_column("app_definitions", sa.Column("automations", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.add_column("app_definitions", sa.Column("automation_cursor", sa.BigInteger(), nullable=False, server_default=sa.text("0")))
    op.execute("UPDATE app_definitions SET published = true WHERE data_source_id IS NOT NULL")
    op.create_table(
        "app_views",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("app_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("app_definitions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("entity", sa.String(48), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False, server_default="grid"),
        sa.Column("config", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("shared", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True, server_default=sa.text("true")),
        sa.Column("is_deleted", sa.Boolean(), nullable=True, server_default=sa.text("false")),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_app_views_app", "app_views", ["app_id", "entity"])


def downgrade() -> None:
    op.drop_index("ix_app_views_app", table_name="app_views")
    op.drop_table("app_views")
    for col in ("automation_cursor", "automations", "access", "storage", "published"):
        op.drop_column("app_definitions", col)
