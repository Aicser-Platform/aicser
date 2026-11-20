"""Folders for apps, data prep recipes and alert rules (same tree as every other asset)."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_21_asset_folders_more"
down_revision = "2026_11_21_drives"
branch_labels = None
depends_on = None

TABLES = ("app_definitions", "prep_recipes", "alert_rules")


def _present(table: str) -> bool:
    insp = sa.inspect(op.get_bind())
    return insp.has_table(table) and "folder_id" not in {c["name"] for c in insp.get_columns(table)}


def upgrade() -> None:
    for table in TABLES:
        if not _present(table):
            continue
        op.add_column(table, sa.Column("folder_id", postgresql.UUID(as_uuid=True), nullable=True))
        op.create_foreign_key(f"fk_{table}_folder", table, "asset_folders", ["folder_id"], ["id"], ondelete="SET NULL")
        op.create_index(f"ix_{table}_folder_id", table, ["folder_id"])


def downgrade() -> None:
    insp = sa.inspect(op.get_bind())
    for table in TABLES:
        if insp.has_table(table) and "folder_id" in {c["name"] for c in insp.get_columns(table)}:
            op.drop_index(f"ix_{table}_folder_id", table_name=table)
            op.drop_constraint(f"fk_{table}_folder", table, type_="foreignkey")
            op.drop_column(table, "folder_id")
