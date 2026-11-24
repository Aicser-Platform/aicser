"""Apps people connect (Connections › Apps): their own sign-in, their tools in Ask and the Agent.

Revision ID: 2026_12_04_app_connections
Revises: 2026_12_03_agent_memory_policy
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_12_04_app_connections"
down_revision = "2026_12_03_agent_memory_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "app_connections" in sa.inspect(op.get_bind()).get_table_names():
        return  # (watched_folders came in the same revision)
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "app_connections",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("organization_id", uuid, nullable=False),
        sa.Column("user_id", uuid, nullable=True),
        sa.Column("app_id", sa.String(64), nullable=False),
        sa.Column("origin", sa.String(16), nullable=False),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("secret", sa.Text(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'connected'")),
        sa.Column("tools", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("organization_id", "user_id", "app_id", name="uq_app_connection"),
    )
    op.create_index("ix_app_connections_org", "app_connections", ["organization_id"])
    op.create_index("ix_app_connections_user", "app_connections", ["user_id"])
    # One organization-wide connection per app (NULL user_id isn't covered by the unique constraint)
    op.execute("CREATE UNIQUE INDEX uq_app_connection_org_wide ON app_connections (organization_id, app_id) "
               "WHERE user_id IS NULL")
    op.create_table(
        "watched_folders",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("organization_id", uuid, nullable=False),
        sa.Column("user_id", uuid, nullable=False),
        sa.Column("device_id", uuid, nullable=False),
        sa.Column("folder_key", sa.String(64), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False, server_default=sa.text("'folder'")),
        sa.Column("library_id", sa.String(), nullable=False),
        sa.Column("files", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "device_id", "folder_key", name="uq_watched_folder"),
    )
    op.create_index("ix_watched_folders_user", "watched_folders", ["user_id"])


def downgrade() -> None:
    op.drop_table("watched_folders")
    op.drop_table("app_connections")
